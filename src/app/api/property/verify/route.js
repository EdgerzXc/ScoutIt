// ═══════════════════════════════════════════════════════════════
// PROPERTY RE-VERIFICATION & FRESHNESS API (ACQ-01 & FRESH-01)
// ═══════════════════════════════════════════════════════════════

import { NextResponse } from "next/server";
import { resolveUserId } from "@/lib/serverAuth";
import { requireAdmin } from "@/lib/adminGuard";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getFreshness } from "@/lib/freshness";
import { findProperty } from "@/lib/propertyLookup";
import { writeAuditLog } from "@/lib/auditTrail";
import { sanitizeError } from "@/lib/sanitizeError";
import { canConfirmPropertyFreshness, expectsPublicFreshness } from "@/lib/propertyFreshnessWrite";
import { applyPropertyFreshness } from "@/lib/propertyFreshnessEdit";

const PRIVATE_HEADERS = {"Cache-Control": "private, no-store"};
const QUEUE_FIELDS = "id, slug, canonical_slug, title, location, last_verified_date, lifecycle_state, pipeline_status, permanently_removed_at, moderation_status, publication_sync_state, publication_sync_attempt_id";

export async function GET(request) {
  const gate = await requireAdmin(request, {label: "PROPERTY VERIFY QUEUE", minTier: 1, requireAal2: true});
  if (gate.error) return NextResponse.json({error: gate.error}, {status: gate.status, headers: PRIVATE_HEADERS});
  if (!supabaseAdmin) return NextResponse.json({error: "Database service unavailable"}, {status: 503, headers: PRIVATE_HEADERS});
  try {
    const [oldest, held] = await Promise.all([
      supabaseAdmin.from("properties").select(QUEUE_FIELDS).order("last_verified_date", {ascending: true, nullsFirst: true}).limit(100),
      supabaseAdmin.from("properties").select(QUEUE_FIELDS).or("publication_sync_state.not.is.null,publication_sync_attempt_id.not.is.null").limit(100),
    ]);
    if (oldest.error || held.error) throw new Error("Verification queue read failed");
    const cutoff = Date.now() - 30 * 86400000;
    const rows = [...new Map([...(held.data || []), ...(oldest.data || [])].map(row => [row.id, row])).values()]
      .filter(row => canConfirmPropertyFreshness(row))
      .map(row => ({id: row.id, slug: row.slug, canonical_slug: row.canonical_slug, title: row.title, location: row.location,
        last_verified_date: row.last_verified_date, reviewRequired: Boolean(row.publication_sync_state || row.publication_sync_attempt_id)}))
      .filter(row => row.reviewRequired || !row.last_verified_date || !Number.isFinite(Date.parse(row.last_verified_date)) || Date.parse(row.last_verified_date) <= cutoff);
    return NextResponse.json({rows}, {headers: PRIVATE_HEADERS});
  } catch {
    return NextResponse.json({error: "Could not load the verification queue. Refresh and try again."}, {status: 503, headers: PRIVATE_HEADERS});
  }
}

/**
 * POST /api/property/verify
 * Attests and updates a property's verification timestamp (Last_Verified_Date).
 */
export async function POST(request) {
  try {
    const userId = await resolveUserId(request);
    if (!userId) {
      return NextResponse.json(
        { error: "Unauthorized: Sign in to verify listing" },
        { status: 401, headers: PRIVATE_HEADERS }
      );
    }

    const body = await request.json().catch(() => null);
    const propertyId = body?.propertyId;

    if (!propertyId || typeof propertyId !== "string") {
      return NextResponse.json(
        { error: "Missing or invalid propertyId" },
        { status: 400, headers: PRIVATE_HEADERS }
      );
    }

    if (!supabaseAdmin) {
      return NextResponse.json(
        { error: "Database service unavailable" },
        { status: 503, headers: PRIVATE_HEADERS }
      );
    }

    const { property: prop, error: propErr } = await findProperty(supabaseAdmin, propertyId, "*");

    if (propErr) {
      console.error("[PROPERTY VERIFY API] Lookup failed:", propErr);
      return NextResponse.json(
        { error: sanitizeError(propErr, "Could not look up that property.") },
        { status: 500, headers: PRIVATE_HEADERS }
      );
    }
    if (!prop) {
      return NextResponse.json(
        { error: "Property not found" },
        { status: 404, headers: PRIVATE_HEADERS }
      );
    }

    // Fail closed: exact owner authority requires a non-null owner_id.
    // Non-owner calls must pass the verified staff/admin gate (`admin_users`).
    const isOwner = prop.owner_id === userId;
    if (!isOwner) {
      const gate = await requireAdmin(request, { label: "PROPERTY VERIFY", minTier: 1, requireAal2: true });
      if (gate.error) {
        return NextResponse.json(
          { error: gate.error },
          { status: gate.status, headers: PRIVATE_HEADERS },
        );
      }
    }

    const nowIso = new Date().toISOString();
    const result = await applyPropertyFreshness({admin: supabaseAdmin, initial: prop, actorId: userId,
      isoDate: nowIso, ownerOnly: isOwner,
      authorize: isOwner ? undefined : async () => {
        const gate = await requireAdmin(request, {label: "PROPERTY VERIFY", minTier: 1, requireAal2: true});
        return gate.error ? {error: gate.error, status: gate.status} : null;
      },
    });
    const receipt = result.body;
    if (!receipt.success) {
      return NextResponse.json({...receipt,
        ...(expectsPublicFreshness(prop) && receipt.reservationPending ? {cmsSyncFailed: true} : {})},
      {status: result.status, headers: PRIVATE_HEADERS});
    }
    const saved = receipt.property;

    // 3. Compute new freshness status
    const freshness = getFreshness(nowIso);

    // Log verification audit event. Best-effort like the claim path: the
    // verification stands, but a missing row must be findable in the logs.
    // `supabase_audit_logs` does not exist (the table is `audit_logs`), and the
    // payload used `actor_id`/`details`, neither of which is a column. The
    // `.catch(() => null)` meant nobody ever saw it. See lib/auditTrail.js.
    const audit = await writeAuditLog(supabaseAdmin, {
      action: "PROPERTY_VERIFIED",
      tableName: "properties",
      recordId: prop.id,
      userId,
      metadata: {
        verification_type: isOwner ? "owner_attestation" : "staff_attestation",
        verified_at: nowIso,
      },
    });
    if (!audit.ok) {
      console.error("[PROPERTY VERIFY] Audit event not recorded for property", prop.id, audit.error);
    }

    return NextResponse.json({
      success: true,
      propertyId: prop.id,
      slug: saved.slug,
      lastVerifiedDate: nowIso,
      freshness,
      message: "Property freshness re-verified successfully.",
      publicCmsUpdated: receipt.publicUpdated,
      publicCachePending: receipt.publicCachePending === true,
      ...(receipt.warning ? {warning: receipt.warning} : {}),
      ...(receipt.reservationPending ? {reservationPending: true, retryable: false} : {}),
    }, {headers: PRIVATE_HEADERS});
  } catch (err) {
    console.error("[PROPERTY VERIFY API] POST failed:", err);
    return NextResponse.json(
      { error: sanitizeError(err, "Could not verify property.") },
      { status: 500, headers: PRIVATE_HEADERS }
    );
  }
}
