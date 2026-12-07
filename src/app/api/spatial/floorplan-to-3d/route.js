import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { resolveUserId, resolveServerTier } from "@/lib/serverAuth";
import { createRateLimiter } from "@/lib/rateLimit";
import { clientIp } from "@/lib/clientIp";
import { stripAllTags } from "@/lib/sanitize";
import { findProperty } from "@/lib/propertyLookup";
import { SPATIAL_STYLE_PRESETS, resolveSpatialEntitlement } from "@/lib/spatialStudio";
import {
  FLOORPLAN_ALLOWED_MIMES,
  FLOORPLAN_MAX_FILE_BYTES,
  validateAndNormalizeFloorplan,
} from "@/lib/spatial/floorplanSchema";
import {
  generateFloorplan3DFromFile,
  getFloorplanProviderStatus,
} from "@/lib/spatial/floorplanProviders";

export const dynamic = "force-dynamic";

export const checkFloorplan3dRate = createRateLimiter({
  limit: 10,
  windowMs: 60_000,
  maxKeys: 10_000,
});

function getMonthStartTimestamp() {
  const d = new Date();
  d.setDate(1);
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

function stripDataUrlPrefix(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  const idx = trimmed.indexOf(";base64,");
  if (trimmed.startsWith("data:") && idx !== -1) {
    return trimmed.slice(idx + 8);
  }
  return trimmed;
}

export async function GET() {
  return NextResponse.json(
    { ok: true, provider: getFloorplanProviderStatus() },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(request) {
  let spentConnects = 0;
  let refundUserId = null;
  let refundPropertyKey = "draft";

  const refundOnFailure = async (reason) => {
    if (!spentConnects || !refundUserId || !supabaseAdmin || typeof supabaseAdmin.rpc !== "function") {
      return;
    }
    try {
      await supabaseAdmin.rpc("refund_connects_system_error", {
        p_user_id: refundUserId,
        p_amount: spentConnects,
        p_reason: reason,
        p_staff_id: "system_auto_refund",
        p_ref_id: refundPropertyKey,
      });
    } catch (err) {
      console.error("[FLOORPLAN 3D] Failed to refund Connects:", err);
    }
  };

  try {
    const userId = await resolveUserId(request);
    if (!userId) {
      return NextResponse.json(
        { success: false, error: "Authentication required", code: "unauthenticated" },
        { status: 401 }
      );
    }
    refundUserId = userId;

    const rate = checkFloorplan3dRate(`${clientIp(request)}:${userId}`);
    if (!rate.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many 3D floor plan requests. Please try again shortly.", code: "rate_limited" },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
      );
    }

    const contentType = String(request.headers.get("content-type") || "").toLowerCase();
    let payload = {};

    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      const uploaded = form.get("file");
      const propertyId = form.get("propertyId") ? String(form.get("propertyId")) : null;
      const stylePreset = form.get("stylePreset") ? String(form.get("stylePreset")) : "minimalist_organic";
      const notes = form.get("notes") ? String(form.get("notes")) : "";
      const saveToProperty = String(form.get("saveToProperty") || "false") === "true";
      const preferredProvider = form.get("preferredProvider") ? String(form.get("preferredProvider")) : null;

      if (!uploaded || typeof uploaded === "string" || typeof uploaded.arrayBuffer !== "function") {
        return NextResponse.json(
          { success: false, error: "Floor plan file is required", code: "missing_file" },
          { status: 400 }
        );
      }

      const buf = Buffer.from(await uploaded.arrayBuffer());
      if (buf.byteLength === 0) {
        return NextResponse.json(
          { success: false, error: "Uploaded file is empty", code: "missing_file" },
          { status: 400 }
        );
      }
      if (buf.byteLength > FLOORPLAN_MAX_FILE_BYTES) {
        return NextResponse.json(
          { success: false, error: "Floor plan file exceeds the 8 MB limit", code: "file_too_large" },
          { status: 413 }
        );
      }

      payload = {
        action: "generate",
        propertyId,
        stylePreset,
        notes,
        saveToProperty,
        preferredProvider,
        fileName: uploaded.name || "floorplan",
        mimeType: uploaded.type || "",
        fileBase64: buf.toString("base64"),
      };
    } else {
      payload = await request.json().catch(() => ({}));
    }

    const action = payload?.action === "save" ? "save" : "generate";

    if (action === "save") {
      const propertyId = payload?.propertyId ? String(payload.propertyId) : "";
      if (!propertyId) {
        return NextResponse.json(
          { success: false, error: "propertyId is required to save 3D floor plan", code: "missing_property" },
          { status: 400 }
        );
      }
      if (!supabaseAdmin) {
        return NextResponse.json(
          { success: false, error: "Database service unavailable", code: "server_error" },
          { status: 503 }
        );
      }

      const { property, error: propErr } = await findProperty(supabaseAdmin, propertyId, ["id", "owner_id", "details"]);
      if (propErr) {
        return NextResponse.json({ success: false, error: "Failed to verify property", code: "server_error" }, { status: 500 });
      }
      if (!property) {
        return NextResponse.json({ success: false, error: "Property not found", code: "not_found" }, { status: 404 });
      }
      if (!property.owner_id || property.owner_id !== userId) {
        return NextResponse.json(
          { success: false, error: "Only the property owner can save Vault 3D floor plans", code: "forbidden" },
          { status: 403 }
        );
      }

      const normalized = validateAndNormalizeFloorplan(payload?.plan, {
        stylePreset: payload?.plan?.stylePreset || payload?.stylePreset || "minimalist_organic",
        providerId: payload?.plan?.providerId || "gemini_free",
        modelId: payload?.plan?.modelId || null,
        sourceFileName: payload?.plan?.sourceFileName || null,
      });
      if (!normalized.ok) {
        return NextResponse.json({ success: false, error: normalized.error, code: "invalid_plan" }, { status: 400 });
      }

      const nextDetails = {
        ...(property.details && typeof property.details === "object" ? property.details : {}),
        spatial_floorplan_3d: normalized.plan,
      };
      const { error: updateErr } = await supabaseAdmin
        .from("properties")
        .update({ details: nextDetails })
        .eq("id", property.id);

      if (updateErr) {
        return NextResponse.json({ success: false, error: "Could not save 3D floor plan to property", code: "server_error" }, { status: 500 });
      }

      return NextResponse.json({ success: true, saved: true, plan: normalized.plan }, { status: 200 });
    }

    const mimeType = String(payload?.mimeType || "").trim().toLowerCase();
    if (!FLOORPLAN_ALLOWED_MIMES.includes(mimeType)) {
      return NextResponse.json(
        {
          success: false,
          error: "Unsupported file format. Upload a PNG, JPEG, WebP, or PDF floor plan.",
          code: "unsupported_file_type",
        },
        { status: 400 }
      );
    }

    const cleanBase64 = stripDataUrlPrefix(payload?.fileBase64);
    if (!cleanBase64) {
      return NextResponse.json(
        { success: false, error: "Floor plan file data is required", code: "missing_file" },
        { status: 400 }
      );
    }
    const approxBytes = Buffer.from(cleanBase64, "base64").byteLength;
    if (approxBytes === 0 || approxBytes > FLOORPLAN_MAX_FILE_BYTES) {
      return NextResponse.json(
        { success: false, error: "Floor plan file must be under 8 MB", code: "file_too_large" },
        { status: approxBytes === 0 ? 400 : 413 }
      );
    }

    const stylePreset = String(payload?.stylePreset || "minimalist_organic").trim();
    if (!SPATIAL_STYLE_PRESETS[stylePreset]) {
      return NextResponse.json(
        { success: false, error: "Invalid style preset selected", code: "invalid_style_preset" },
        { status: 400 }
      );
    }

    const safeNotes = typeof payload?.notes === "string" ? stripAllTags(payload.notes.slice(0, 600)) : "";
    const propertyId = payload?.propertyId ? String(payload.propertyId).trim() : null;
    let verifiedProperty = null;

    if (propertyId && supabaseAdmin) {
      const { property, error: propErr } = await findProperty(supabaseAdmin, propertyId, ["id", "owner_id", "details"]);
      if (propErr) {
        return NextResponse.json(
          { success: false, error: "Failed to verify property ownership", code: "server_error" },
          { status: 500 }
        );
      }
      if (!property) {
        return NextResponse.json({ success: false, error: "Property not found", code: "not_found" }, { status: 404 });
      }
      if (!property.owner_id || property.owner_id !== userId) {
        return NextResponse.json(
          { success: false, error: "Only the property owner can generate 3D floor plans for this listing", code: "forbidden" },
          { status: 403 }
        );
      }
      verifiedProperty = property;
      refundPropertyKey = String(property.id || propertyId);
    }

    const { tier, freeMode } = await resolveServerTier(request);
    let monthlyGenerationsUsed = 0;
    let currentConnects = 0;

    if (supabaseAdmin) {
      try {
        const monthStart = getMonthStartTimestamp();
        const { count } = await supabaseAdmin
          .from("property_spatial_requests")
          .select("id", { count: "exact", head: true })
          .eq("requester_id", userId)
          .gte("created_at", monthStart);
        if (typeof count === "number") monthlyGenerationsUsed = count;
      } catch {
        // Non-blocking if spatial queue table is not queried/available
      }

      try {
        const { data: wallet } = await supabaseAdmin
          .from("user_connect_wallets")
          .select("granted_balance, purchased_balance, reward_balance")
          .eq("user_id", userId)
          .maybeSingle();
        if (wallet) {
          currentConnects =
            (wallet.granted_balance || 0) + (wallet.purchased_balance || 0) + (wallet.reward_balance || 0);
        }
      } catch {
        // Non-blocking
      }
    }

    const effectiveTier = freeMode ? "universe" : tier;
    const entitlement = resolveSpatialEntitlement({
      tier: effectiveTier,
      monthlyGenerationsUsed,
      currentConnects,
    });

    if (!entitlement.canProceed) {
      return NextResponse.json(
        {
          success: false,
          error: entitlement.reason,
          code: "insufficient_entitlement",
          requiresConnects: entitlement.connectCostRequired,
          remainingAllowance: entitlement.remainingAllowance,
        },
        { status: 402 }
      );
    }

    if (entitlement.connectCostRequired > 0 && supabaseAdmin && typeof supabaseAdmin.rpc === "function") {
      const { data: spendData, error: spendError } = await supabaseAdmin.rpc("spend_connects_atomic", {
        p_user_id: userId,
        p_role: "owner",
        p_amount: entitlement.connectCostRequired,
        p_tier: effectiveTier,
        p_source: "spatial_floorplan_3d",
        p_reason: `Instant 3D floor plan conversion (${refundPropertyKey})`,
        p_reference_id: refundPropertyKey,
      });

      const spendDeclined = !spendError && Array.isArray(spendData) && spendData[0]?.success === false;
      if (spendError || spendDeclined) {
        return NextResponse.json(
          {
            success: false,
            error: "Insufficient Connects balance or wallet error.",
            code: "insufficient_connects",
            requiresConnects: entitlement.connectCostRequired,
          },
          { status: 402 }
        );
      }
      spentConnects = entitlement.connectCostRequired;
    }

    let generated;
    try {
      generated = await generateFloorplan3DFromFile({
        base64Data: cleanBase64,
        mimeType,
        stylePreset,
        notes: safeNotes,
        sourceFileName: payload?.fileName || "floorplan",
        preferredProvider: payload?.preferredProvider || null,
      });
    } catch (genErr) {
      await refundOnFailure(genErr?.message || "Floor plan 3D extraction failed");
      const status = genErr?.status || 502;
      return NextResponse.json(
        {
          success: false,
          error: genErr?.message || "Could not extract 3D floor plan right now.",
          code: genErr?.code || "extraction_failed",
        },
        { status }
      );
    }

    if (!generated?.ok || !generated.plan) {
      await refundOnFailure(generated?.error || "Floor plan normalization failed");
      return NextResponse.json(
        {
          success: false,
          error: generated?.error || "Could not convert floor plan to 3D geometry.",
          code: "invalid_extraction",
        },
        { status: 422 }
      );
    }

    let saved = false;
    if (payload?.saveToProperty && verifiedProperty && supabaseAdmin) {
      try {
        const nextDetails = {
          ...(verifiedProperty.details && typeof verifiedProperty.details === "object" ? verifiedProperty.details : {}),
          spatial_floorplan_3d: generated.plan,
        };
        const { error: updateErr } = await supabaseAdmin
          .from("properties")
          .update({ details: nextDetails })
          .eq("id", verifiedProperty.id);
        if (!updateErr) saved = true;
      } catch {
        saved = false;
      }
    }

    return NextResponse.json(
      {
        success: true,
        plan: generated.plan,
        provider: generated.provider,
        saved,
        billing: {
          coveredByTier: entitlement.coveredByTier,
          connectsSpent: spentConnects,
          freeMode,
          tier: effectiveTier,
        },
      },
      { status: 200 }
    );
  } catch (err) {
    await refundOnFailure("Unexpected floor plan 3D server error");
    console.error("[spatial floorplan-to-3d POST]", err);
    return NextResponse.json(
      { success: false, error: "Internal server error", code: "server_error" },
      { status: 500 }
    );
  }
}
