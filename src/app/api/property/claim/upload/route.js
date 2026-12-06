import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { resolveUserId } from "@/lib/serverAuth";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { verifyFileFamily } from "@/lib/fileTypeCheck";
import { sanitizeError } from "@/lib/sanitizeError";
import { findProperty } from "@/lib/propertyLookup";
import { isClaimable } from "@/lib/listerRelationship";
import { createRateLimiter } from "@/lib/rateLimit";
import { clientIp } from "@/lib/clientIp";
import {
  CLAIM_DOCUMENT_BUCKET, CLAIM_DOCUMENT_MAX_BYTES, CLAIM_DOCUMENT_MIMES, CLAIM_DOCUMENT_TYPES, isPublicClaimListing,
} from "@/lib/claimDocumentPath.mjs";

async function ensurePrivateClaimBucket(storage) {
  const bucket = await storage.getBucket(CLAIM_DOCUMENT_BUCKET);
  return !bucket.error && bucket.data?.public === false;
}

export const checkClaimUploadRate = createRateLimiter({limit: 20, windowMs: 60_000, maxKeys: 10_000});
const respond = (body, options = {}) => NextResponse.json(body, {...options, headers: {...options.headers, "Cache-Control": "private, no-store"}});

export async function POST(request) {
  try {
    const userId = await resolveUserId(request);
    if (!userId) {
      return respond(
        { error: "Unauthorized: Sign in to upload claim documents" },
        { status: 401 }
      );
    }

    const rate = checkClaimUploadRate(clientIp(request) + ":" + userId);
    if (!rate.allowed) return respond({error: "Too many upload attempts. Please wait a moment before trying again."}, {status: 429, headers: {"Retry-After": String(rate.retryAfterSeconds)}});
    if (!supabaseAdmin) {
      return respond(
        { error: "Database service unavailable" },
        { status: 503 }
      );
    }

    const formData = await request.formData().catch(() => null);
    if (!formData) return respond({ error: "Invalid upload form." }, { status: 400 });
    const file = formData.get("file");
    const documentType = String(formData.get("documentType") || "supporting_document").trim();
    const propertyId = String(formData.get("propertyId") || "").trim();

    if (!file || typeof file.arrayBuffer !== "function") {
      return respond({ error: "No file provided for upload" }, { status: 400 });
    }

    if (file.size > CLAIM_DOCUMENT_MAX_BYTES) {
      return respond(
        { error: "Choose a document up to 4 MB. Compress the scan or photo and try again." },
        { status: 413 }
      );
    }

    const rawName = String(file.name || "document").split(/[\/\\]/).pop() || "document";
    const originalFilename = rawName.replace(/\.\.+/g, "_").replace(/[^a-zA-Z0-9._-]/g, "_").slice(-180);
    const ext = originalFilename.split(".").pop().toLowerCase();
    if (!Object.hasOwn(CLAIM_DOCUMENT_MIMES, ext)) {
      return respond(
        { error: "Choose a PDF, JPG, PNG, or WebP file." },
        { status: 415 }
      );
    }
    if (!CLAIM_DOCUMENT_TYPES.has(documentType) || !propertyId || propertyId.length > 200) {
      return respond({ error: "Choose a claim document type and a valid listing." }, { status: 400 });
    }

    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);
    if (!buffer.length || buffer.length !== file.size || buffer.length > CLAIM_DOCUMENT_MAX_BYTES) {
      return respond({error: "The file is empty or its size could not be confirmed."}, {status: 400});
    }

    // Verify magic bytes (protects against malicious disguises)
    const check = verifyFileFamily(new Uint8Array(bytes.slice(0, 64)), ["image", "application/pdf"]);
    if (!check.ok || check.realMime !== CLAIM_DOCUMENT_MIMES[ext]) {
      return respond({ error: "The file contents do not match the selected format." }, { status: 415 });
    }

    const { property, error } = await findProperty(supabaseAdmin, propertyId, [
      "id", "owner_id", "lister_relationship", "verified",
      "pipeline_status", "lifecycle_state", "moderation_status", "archived_at", "withdrawn_at", "permanently_removed_at",
    ]);
    if (error) throw error;
    if (!isPublicClaimListing(property)) return respond({ error: "Listing not found." }, { status: 404 });
    if (property.owner_id === userId || !isClaimable({
      lister_relationship: property.lister_relationship, owner_verified: property.verified === true,
    })) {
      return respond({ error: "This listing is unavailable for a claim." }, { status: 409 });
    }
    const storagePath = `${userId}/${property.id}/${randomUUID()}_${originalFilename}`;
    if (!(await ensurePrivateClaimBucket(supabaseAdmin.storage))) {
      return respond({ error: "Private claim uploads are temporarily unavailable." }, { status: 503 });
    }

    const { error: uploadErr } = await supabaseAdmin.storage
      .from(CLAIM_DOCUMENT_BUCKET)
      .upload(storagePath, buffer, {
        contentType: check.realMime,
        upsert: false,
      });

    if (uploadErr) {
      console.error("[CLAIM UPLOAD] Storage upload error:", uploadErr);
      return respond(
        { error: sanitizeError(uploadErr, "Could not upload document to secure storage.") },
        { status: 500 }
      );
    }

    return respond({
      success: true,
      storagePath,
      originalFilename,
      documentType,
      mimeType: check.realMime,
      fileSizeBytes: file.size,
    });
  } catch (err) {
    console.error("[CLAIM UPLOAD] Unhandled error:", err);
    return respond(
      { error: sanitizeError(err, "Failed to upload document.") },
      { status: 500 }
    );
  }
}
