import { NextResponse } from "next/server";
import { z } from "zod";

import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { resolveUserId } from "@/lib/serverAuth";
import { sanitizeError } from "@/lib/sanitizeError";
import { getFreshness } from "@/lib/freshness";
import { getCmsBundle } from "@/lib/cmsCache";
import { createRateLimiter } from "@/lib/rateLimit";
import { clientIp } from "@/lib/clientIp";
import {
  canConfirmPropertyFreshness, expectsPublicFreshness, getFreshnessBinding,
} from "@/lib/propertyFreshnessWrite";
import {applyPropertyFreshness} from "@/lib/propertyFreshnessEdit";

const checkVerifyFreshnessRate = createRateLimiter({
  limit: 10,
  windowMs: 60_000,
  maxKeys: 5000,
});

// ─────────────────────────────────────────────────────────────────────────
// RE-VERIFICATION GATE  (NEW_IDEAS.md §21)
//
//   GET  /api/dashboard/verify-freshness
//        -> the caller's portfolio with a freshness tier on each listing
//
//   POST /api/dashboard/verify-freshness { propertyIds: [...] }
//        -> "No changes — confirm freshness". Stamps last_verified_date = now
//           on Supabase AND Airtable's Last_Verified_Date.
//
// This closes a loop that has been open in production: the daily cron has
// been telling owners "Re-confirm its details to keep it trustworthy" while
// no re-confirm path existed anywhere in the app.
//
// WHAT CONFIRMING MEANS: the owner is asserting the listing is still
// accurate. It is a claim they are making, not a button that improves a
// score — so it's owner-only, per-listing, and never bulk-applied to
// anything they don't own. The wording in the UI has to match that.
//
// AIRTABLE: writes ONLY Last_Verified_Date. Never Slug (formula field,
// AGENTS.md §2). A published listing whose Airtable write fails still gets
// its Supabase timestamp, and the response reports the partial outcome
// rather than pretending everything worked.
// ─────────────────────────────────────────────────────────────────────────

const schema = z.object({
  propertyIds: z.array(z.string().uuid()).min(1).max(50),
});

const PRIVATE_HEADERS = {"Cache-Control": "private, no-store"};
function fail(message, status = 400) {
  return NextResponse.json({ success: false, message }, { status, headers: PRIVATE_HEADERS });
}

// ── GET: portfolio freshness ─────────────────────────────────────────────
export async function GET(req) {
  try {
    if (!supabaseAdmin) return fail("Server error: missing service role configuration", 500);

    const userId = await resolveUserId(req);
    if (!userId) return fail("Sign in to continue.", 401);

    const { data: properties, error } = await supabaseAdmin
      .from("properties")
      .select("*")
      .eq("owner_id", userId)
      .is("archived_at", null)
      .neq("pipeline_status", "archived");

    if (error) throw error;

    let bundle = null;
    try {
      bundle = await getCmsBundle();
    } catch {
      // Degrades gracefully if public CMS cache is unavailable
    }

    const items = (properties || []).filter(canConfirmPropertyFreshness).map((p) => {
      const freshness = getFreshness(p.last_verified_date);
      const binding = getFreshnessBinding(p);
      const publicProp =
        binding && Array.isArray(bundle?.properties)
          ? bundle.properties.find((pub) => pub.id === binding.recordId && pub.slug === binding.slug)
          : null;

      const publicLastVerifiedDate = publicProp?.last_verified_date || null;
      const isPublicSyncPending = expectsPublicFreshness(p) &&
        (!publicProp || (p.last_verified_date &&
          Date.parse(publicLastVerifiedDate) !== Date.parse(p.last_verified_date)));
      const publicFreshness = publicLastVerifiedDate ? getFreshness(publicLastVerifiedDate) : null;

      return {
        id: p.id,
        slug: p.slug,
        canonicalSlug: p.canonical_slug,
        title: p.title,
        location: p.location,
        lastVerifiedDate: p.last_verified_date,
        publicLastVerifiedDate,
        cmsSyncPending: Boolean(isPublicSyncPending),
        reviewRequired: Boolean(p.publication_sync_state || p.publication_sync_attempt_id),
        pipelineStatus: p.pipeline_status,
        freshness: {
          id: freshness.id,
          label: freshness.label,
          badge: freshness.badge,
          color: freshness.color,
          days: freshness.days,
          ownerNote: freshness.ownerNote,
        },
        ...(publicFreshness
          ? { publicFreshness: { id: publicFreshness.id, label: publicFreshness.label } }
          : {}),
      };
    });

    return NextResponse.json(
      {
        success: true,
        items,
        needsAttentionCount: items.filter((i) => i.freshness.id !== "fresh").length,
      },
      { status: 200, headers: PRIVATE_HEADERS },
    );
  } catch (error) {
    console.error("[api/dashboard/verify-freshness] GET failed:", error);
    return fail(sanitizeError(error, "Couldn't load your portfolio freshness."), 500);
  }
}

// ── POST: confirm freshness ──────────────────────────────────────────────
export async function POST(req) {
  try {
    const rate = checkVerifyFreshnessRate(clientIp(req));
    if (!rate.allowed) {
      return NextResponse.json(
        { success: false, message: "Too many freshness updates. Please wait a minute." },
        { status: 429, headers: { ...PRIVATE_HEADERS, "Retry-After": String(rate.retryAfterSeconds) } }
      );
    }
    if (!supabaseAdmin) return fail("Server error: missing service role configuration", 500);

    const userId = await resolveUserId(req);
    if (!userId) return fail("Sign in to continue.", 401);

    const rawBody = await req.json().catch(() => null);
    const parsed = schema.safeParse(rawBody);
    if (!parsed.success) return fail("Invalid payload");

    // Scope to what the caller actually owns. Never trust the id list — a
    // client could otherwise stamp "verified" on someone else's listing.
    const { data: owned, error: ownError } = await supabaseAdmin
      .from("properties")
      .select("*")
      .eq("owner_id", userId)
      .in("id", parsed.data.propertyIds);

    if (ownError) throw ownError;
    const requestedCount = new Set(parsed.data.propertyIds).size;
    if (owned?.length !== requestedCount) return fail("Select only listings you own.", 403);

    const iso = new Date().toISOString();
    const verifiedIds = [], failures = [], failedSync = [], warnings = [];
    let publicCachePending = false, reservationPending = false;
    for (const property of owned) {
      const result = await applyPropertyFreshness({admin: supabaseAdmin, initial: property, actorId: userId, isoDate: iso});
      const receipt = result.body;
      if (receipt.warning) warnings.push({id: property.id, message: receipt.warning});
      if (receipt.success) verifiedIds.push(property.id);
      else {
        failures.push({id: property.id, message: receipt.error, status: result.status,
          ...(receipt.retryable === false ? {retryable: false} : {})});
        if (expectsPublicFreshness(property)) failedSync.push(property.canonical_slug || property.title || property.id);
      }
      publicCachePending ||= receipt.publicCachePending === true;
      reservationPending ||= receipt.reservationPending === true;
    }
    const verifiedCount = verifiedIds.length;
    return NextResponse.json(
      {
        success: verifiedCount > 0,
        verifiedCount,
        verifiedIds,
        ...(warnings.length ? {warnings} : {}),
        unconfirmedCount: requestedCount - verifiedCount,
        ...(failures.length ? {failures, message: failures.length === 1 ? failures[0].message : "Some listings could not be confirmed. Refresh your portfolio to review them."} : {}),
        ...(verifiedCount ? {verifiedAt: iso} : {}),
        ...(failedSync.length ? { cmsSyncPending: failedSync } : {}),
        publicCachePending,
        ...(reservationPending ? {reservationPending: true, retryable: false} : {}),
      },
      { status: verifiedCount ? 200 : failures[0]?.status || 409, headers: PRIVATE_HEADERS },
    );
  } catch (error) {
    console.error("[api/dashboard/verify-freshness] POST failed:", error);
    return fail(sanitizeError(error, "Couldn't confirm freshness."), 500);
  }
}
