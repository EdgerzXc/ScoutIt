import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { resolveUserId } from "@/lib/serverAuth";
import { notifyUser } from "@/lib/notifications";
import { verifyFileFamily } from "@/lib/fileTypeCheck";
import { sanitizeError } from "@/lib/sanitizeError";
import { createRateLimiter } from "@/lib/rateLimit";
import { clientIp } from "@/lib/clientIp";
import { calculateQueuePosition } from "@/lib/queuePosition";
import { resolveUserPerks } from "@/lib/BadgeEngine";
import { PRIVATE_QUEUE_BUCKET, propertyPdfUploadPath, isPrivateQueueStorageReady } from "@/lib/propertyQueueStorage";

const MAX_PDF_BYTES = 25 * 1024 * 1024; // 25MB limit
const MAX_PENDING_PER_USER = 5;

const intakeLimiter = createRateLimiter({
  limit: 10,
  windowMs: 60_000, // 10 uploads per minute per user/IP
});

function privateJson(data, init = {}) {
  return NextResponse.json(data, { ...init, headers: { ...init.headers, "Cache-Control": "private, no-store" } });
}

export async function POST(request) {
  try {
    const userId = await resolveUserId(request);
    if (!userId) {
      return privateJson({ error: "Unauthorized: Please sign in." }, { status: 401 });
    }

    if (!supabaseAdmin) {
      return privateJson(
        { error: "PDF processing is temporarily unavailable." },
        { status: 503 }
      );
    }

    // 1. Rate limiting check (10 uploads / min)
    const rateKey = `${userId}:${clientIp(request)}`;
    const rateCheck = intakeLimiter(rateKey);
    if (!rateCheck.allowed) {
      return privateJson(
        {
          error: "Too many document uploads. Please wait before queueing another document.",
          retryAfterSeconds: rateCheck.retryAfterSeconds,
        },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSeconds) } }
      );
    }

    if (!await isPrivateQueueStorageReady(supabaseAdmin)) {
      return privateJson({ error: "Private PDF intake is temporarily unavailable. Your document was not uploaded." }, { status: 503 });
    }

    // 2. Per-user active pending queue cap
    const { count: pendingCount, error: pendingErr } = await supabaseAdmin
      .from("properties")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", userId)
      .eq("pipeline_status", "ai_drafting");

    if (pendingErr || typeof pendingCount !== "number") {
      return privateJson({ error: "Could not check the queue limit. Try again." }, { status: 503 });
    }
    if (pendingCount >= MAX_PENDING_PER_USER) {
      return privateJson(
        {
          error: `Queue limit reached: You have ${pendingCount} documents currently in the parsing queue. Please wait for them to finish before uploading more.`,
          pendingCount,
        },
        { status: 429 }
      );
    }

    let buffer = null;
    let originalFilename = "property.pdf";

    const contentType = request.headers.get("content-type") || "";

    if (contentType.includes("application/json")) {
      const jsonBody = await request.json().catch(() => ({}));
      if (jsonBody?.fileBase64) {
        buffer = new Uint8Array(Buffer.from(jsonBody.fileBase64, "base64"));
        originalFilename = jsonBody.filename || "property.pdf";
      }
    } else {
      try {
        const formData = await request.formData();
        const file = formData.get("file");
        if (file && typeof file.arrayBuffer === "function") {
          originalFilename = file.name || "property.pdf";
          buffer = new Uint8Array(await file.arrayBuffer());
        }
      } catch (formErr) {
        console.warn("[queue-intake] formData parsing fallback:", formErr.message);
      }
    }

    if (!buffer || buffer.length === 0) {
      return privateJson({ error: "No document uploaded." }, { status: 400 });
    }

    if (buffer.length > MAX_PDF_BYTES) {
      return privateJson(
        { error: "File exceeds 25MB limit. Please upload a smaller document." },
        { status: 413 }
      );
    }

    // Magic bytes verification
    const check = verifyFileFamily(buffer, ["application/pdf"]);
    if (!check.ok) {
      return privateJson(
        { error: "Invalid document format. Only valid PDF files are supported." },
        { status: 415 }
      );
    }

    // 3. Deduplication check via SHA-256 hash
    const fileHash = createHash("sha256").update(buffer).digest("hex");
    let dupQuery = supabaseAdmin
      .from("properties")
      .select("id, title, created_at, details")
      .eq("owner_id", userId)
      .eq("pipeline_status", "ai_drafting");
    if (typeof dupQuery.contains === "function") {
      dupQuery = dupQuery.contains("details", { pdf_hash: fileHash });
    }
    const { data: existingDraft, error: dupCheckErr } = await dupQuery.maybeSingle();

    if (!dupCheckErr && existingDraft && (!existingDraft.details?.pdf_hash || existingDraft.details.pdf_hash === fileHash)) {
      const queueNumber = await calculateQueuePosition(supabaseAdmin, existingDraft.id);
      return privateJson({
        success: true,
        propertyId: existingDraft.id,
        queueNumber,
        title: existingDraft.title,
        queuedAt: existingDraft.details?.queued_at || existingDraft.created_at,
        deduplicated: true,
      });
    }

    const safeName = originalFilename.replace(/[^a-zA-Z0-9.\-_]/g, "_").slice(0, 100) || "property.pdf";
    const { data: uploadId, error: reservationError } = await supabaseAdmin.rpc("reserve_property_pdf_upload", {
      p_owner_id: userId, p_filename: safeName, p_size_bytes: buffer.length,
    });
    if (reservationError) {
      return privateJson({ error: "Could not reserve a place in the PDF queue. Try again." }, { status: 503 });
    }
    if (!uploadId) {
      return privateJson({ error: "Your PDF queue is full. Wait for a draft to finish before uploading another file." }, { status: 429 });
    }
    const storagePath = propertyPdfUploadPath(userId, uploadId);

    const { error: uploadError } = await supabaseAdmin.storage
      .from(PRIVATE_QUEUE_BUCKET)
      .upload(storagePath, buffer, {
        contentType: "application/pdf",
        upsert: false,
      });

    if (uploadError) {
      console.error("[queue-intake] Storage upload failed:", uploadError);
      return privateJson(
        { error: sanitizeError(uploadError, "Failed to upload document to processing queue.") },
        { status: 500 }
      );
    }

    const cleanTitle = originalFilename
      .replace(/\.pdf$/i, "")
      .replace(/[_\-]+/g, " ")
      .trim();
    const displayTitle = `Drafting: ${cleanTitle}`;

    // Check if owner holds queue_priority privilege from Pioneer charters
    let hasQueuePriority = false;
    try {
      const { data: userBadges } = await supabaseAdmin
        .from("user_badges")
        .select("badge_id")
        .eq("user_id", userId);
      if (Array.isArray(userBadges) && userBadges.length > 0) {
        const perks = resolveUserPerks(userBadges);
        if (perks.queue_priority) {
          hasQueuePriority = true;
        }
      }
    } catch (perkErr) {
      console.warn("[queue-intake] perk lookup error:", perkErr?.message);
    }

    // Both upload paths use the same owner-serialized admission and finalization.
    const nowIso = new Date().toISOString();
    const { data: finalized, error: finalizeError } = await supabaseAdmin.rpc("finalize_property_pdf_upload", {
      p_upload_id: uploadId, p_owner_id: userId, p_pdf_hash: fileHash, p_priority: hasQueuePriority,
    });
    if (finalizeError || !finalized?.propertyId) {
      // An uncertain response may follow a committed insert. Expiry cleanup checks adoption before deletion.
      return privateJson(
        { error: "Could not confirm the PDF draft. Try again." },
        { status: finalized?.state === "full" ? 429 : 503 }
      );
    }
    const inserted = { id: finalized.propertyId, title: displayTitle };

    // 6. Deterministic monotonic queue position (created_at ASC, id ASC)
    const queueNumber = await calculateQueuePosition(supabaseAdmin, inserted.id);

    // Dispatch in-app notification confirming queue position
    if (finalized.created) await notifyUser(supabaseAdmin, {
      userId,
      title: "Property Queued for Parsing",
      desc: `'${originalFilename}' is in the parsing queue. You are #${queueNumber} in line.`,
      propertyId: inserted.id,
      notificationType: "property_drafting",
    }).catch(() => {});

    return privateJson({
      success: true,
      propertyId: inserted.id,
      queueNumber,
      title: inserted.title,
      queuedAt: nowIso,
    });
  } catch (err) {
    console.error("[queue-intake] Unexpected error:", err);
    return privateJson(
      { error: sanitizeError(err, "Internal queue error.") },
      { status: 500 }
    );
  }
}
