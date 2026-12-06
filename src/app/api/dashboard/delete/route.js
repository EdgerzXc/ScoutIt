import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { resolveUserId } from "@/lib/serverAuth";
import { unpublishBoundProperty } from "@/lib/airtable";
import {
  buildPermanentRemovalUpdate, exactTitleMatches, getPublicationBinding, hasPublicationHistory, isPermanentlyRemoved,
  isStaffSuspended, matchPublicationSnapshot, normalizeLifecycleState, PROPERTY_LIFECYCLE_STATES,
} from "@/lib/propertyLifecycle";
import { collectPropertyRemovalBlockers } from "@/lib/propertyRemoval";
import { getBearerToken, hasRecentPasswordAuthentication } from "@/lib/propertyReauthentication";
import { sanitizeError } from "@/lib/sanitizeError";
import { invalidateCmsBundle } from "@/lib/cmsCache";
import { createRateLimiter } from "@/lib/rateLimit";
import { clientIp } from "@/lib/clientIp";
import { reservePublicationAccount } from "@/lib/publicationAccount.mjs";
import { recordSystemEvent } from "@/lib/systemEvents";
import { EVENTS } from "@/lib/systemEventPolicy.mjs";

export const checkDeleteRate = createRateLimiter({
  limit: 10,
  windowMs: 60_000,
  maxKeys: 10_000,
});

const REMOVAL_FIELDS = ["owner_id", "title", "slug", "canonical_slug", "canonical_slug_locked_at", "published_at",
  "pipeline_status", "moderation_status", "lifecycle_state", "archived_at", "withdrawn_at", "permanently_removed_at",
  "quietly_open_to_offers", "publication_external_record_id", "publication_sync_state", "publication_sync_attempt_id"];
const REMOVAL_TIMES = new Set(["canonical_slug_locked_at", "published_at", "archived_at", "withdrawn_at", "permanently_removed_at"]);
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.(\d+))?(?:Z|[+-]\d{2}:\d{2})$/i;

function sameRemovalField(field, actual, expected) {
  const left = actual ?? null, right = expected ?? null;
  if (left === right) return true;
  if (!REMOVAL_TIMES.has(field) || typeof left !== "string" || typeof right !== "string") return false;
  const leftParts = TIMESTAMP.exec(left), rightParts = TIMESTAMP.exec(right);
  if (!leftParts || !rightParts) return false;
  const leftTime = Date.parse(left), rightTime = Date.parse(right);
  return Number.isFinite(leftTime) && leftTime === rightTime &&
    (leftParts[1] || "").replace(/0+$/, "") === (rightParts[1] || "").replace(/0+$/, "");
}

async function readRows(table, configure) {
  try {
    let query = supabaseAdmin.from(table).select("*");
    query = configure(query);
    const result = await query;
    // A missing optional table must not turn a retained-removal request into a
    // destructive guess. Treat it as an unknown dependency and block.
    if (result.error) return { rows: [], error: result.error };
    return { rows: result.data || [], error: null };
  } catch (error) {
    return { rows: [], error };
  }
}

async function recordRemovalAudit({ property, actorId, fromState, reason, timestamp, metadata = {} }) {
  return supabaseAdmin.from("property_lifecycle_events").upsert({
    operation_key: `remove:${property.id}:${timestamp || property.permanently_removed_at || "legacy"}`,
    property_id: property.id,
    from_state: fromState,
    to_state: PROPERTY_LIFECYCLE_STATES.PERMANENTLY_REMOVED,
    actor_id: actorId,
    reason: reason || "Owner requested retained market removal",
    metadata: {
      dependencies_checked: true,
      row_retained: true,
      airtable_record_retained: true,
      references_retained: true,
      spatial_assets_retained: true,
      ...metadata,
    },
  }, { onConflict: "operation_key", ignoreDuplicates: true });
}

// Removal is already committed by the time this runs. Return an unconfirmed
// public refresh to the owner without inviting a retry of a destructive write.
async function purgePublicCatalogue() {
  try {
    const purge = await invalidateCmsBundle({ withdrawal: true });
    return purge.sharedCachePurged === false;
  } catch (cacheError) {
    console.error("[REMOVE API] Catalogue cache purge failed after removal:", cacheError?.message);
    return true;
  }
}

async function confirmPublicTakedown(property, beforePublicChange) {
  if (!hasPublicationHistory(property)) return { publicChangeAttempted: false };
  const binding = getPublicationBinding(property);
  if (!binding) {
    return { response: {body: {
      error: "ScoutIt must verify this listing's public record before removal.", code: "publication_binding_required",
    }, status: 409} };
  }
  const apiKey = process.env.AIRTABLE_API_KEY;
  const baseId = process.env.AIRTABLE_BASE_ID;
  if (!apiKey || !baseId) {
    return { response: {body: { error: "Removal is unavailable while the Airtable CMS is unavailable", retryable: true }, status: 503} };
  }
  try {
    await beforePublicChange(binding);
    await unpublishBoundProperty(apiKey, baseId, binding);
    return { publicChangeAttempted: true };
  } catch (error) {
    console.error("[REMOVE API] Airtable unpublish failed:", error);
    const publicCachePending = await purgePublicCatalogue();
    return { response: {body: {
      error: "Airtable did not confirm removal.", publicCachePending,
    }, status: 502} };
  }
}

export async function POST(request) {
  let accountLease = null;
  let started = false;
  let externalAttempted = false;
  let privateCommitConfirmed = false;
  let settled = false;
  async function respond(body, status = 200) {
    if (privateCommitConfirmed) body = {...body, retained: true};
    if (accountLease && !settled) {
      const hold = started && (externalAttempted && (status >= 400 || body.publicCachePending) || !privateCommitConfirmed && status >= 400);
      let reservationPending = hold;
      try { await accountLease.update(hold ? "hold" : "release"); }
      catch {
        reservationPending = true;
        if (started) await accountLease.update("hold").catch(() => {});
        await recordSystemEvent({event: EVENTS.AIRTABLE_SYNC_FAILED, severity: "error", source: "owner_retained_removal",
          subjectTable: "owner_publication_attempts", subjectId: accountLease.id,
          summary: "Retained removal account reservation needs review", detail: {status}}).catch(() => {});
      }
      settled = true;
      body = {...body, reservationPending};
      if (reservationPending) { body.reconciliationRequired = true; body.retryable = false; }
      if (status >= 400 && body.retained !== true) body.retryable = !reservationPending;
    }
    return NextResponse.json(body, {status, headers: {"Cache-Control": "private, no-store"}});
  }
  async function beforePublicChange(binding) {
    await accountLease.update("start", {stage: "owner_remove_public", ...binding});
    started = true;
    externalAttempted = true;
  }
  try {
    const body = await request.json().catch(() => null);
    const { submissionId, confirmationTitle, confirmPermanentRemoval, reason } = body || {};
    if (typeof submissionId !== "string" || !submissionId) return NextResponse.json({ error: "Missing submissionId" }, { status: 400 });
    if (reason != null && (typeof reason !== "string" || reason.length > 500)) {
      return NextResponse.json({ error: "Enter a removal reason of up to 500 characters." }, { status: 400 });
    }
    if (String(submissionId).startsWith("rec")) {
      return NextResponse.json({ error: "Direct Airtable deletion is staff-only and not available through the owner action" }, { status: 403 });
    }
    if (confirmPermanentRemoval !== true) {
      return NextResponse.json({ error: "Explicit retained-removal confirmation is required" }, { status: 400 });
    }

    const userId = await resolveUserId(request);
    if (!userId) return NextResponse.json({ error: "Unauthorized: Invalid session or missing token" }, { status: 401 });

    const rate = checkDeleteRate(clientIp(request) + ":" + userId);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: "Too many delete requests. Please try again shortly." },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
      );
    }
    const token = getBearerToken(request);
    if (!hasRecentPasswordAuthentication(token)) {
      return NextResponse.json(
        { error: "Enter your account password again before permanently removing this listing", reauthenticationRequired: true },
        { status: 428, headers: { "Cache-Control": "no-store" } }
      );
    }
    if (!supabaseAdmin) return NextResponse.json({ error: "Server error: missing service role configuration" }, { status: 500 });

    let { data: property, error: fetchError } = await supabaseAdmin
      .from("properties")
      .select("*")
      .eq("id", submissionId)
      .single();
    if (fetchError || !property || property.id !== submissionId) return NextResponse.json({ error: "Property not found" }, { status: 404 });

    if (property.owner_id !== userId) return NextResponse.json({ error: "Unauthorized: You do not own this property" }, { status: 403 });
    if (!exactTitleMatches(confirmationTitle, property.title)) return NextResponse.json({ error: "Type the exact property title to continue" }, { status: 400 });
    if (isStaffSuspended(property) || property.publication_sync_state) {
      return NextResponse.json({ error: "This listing needs staff review before it can be removed" }, { status: 409 });
    }
    if (hasPublicationHistory(property) && !getPublicationBinding(property)) {
      return respond({error: "ScoutIt must verify this listing's public record before removal.", code: "publication_binding_required"}, 409);
    }
    const account = await reservePublicationAccount(supabaseAdmin, {ownerId: userId, propertyId: submissionId});
    if (!account.ok) return respond({error: account.error, code: account.code}, account.status);
    accountLease = account.lease;
    const fresh = await supabaseAdmin.from("properties").select("*").eq("id", submissionId).eq("owner_id", userId).single();
    if (fresh.error || !fresh.data || fresh.data.id !== submissionId || REMOVAL_FIELDS.some(key => (fresh.data[key] ?? null) !== (property[key] ?? null))) {
      return respond({error: "The listing changed. Refresh and confirm its title again."}, 409);
    }
    property = fresh.data;
    const state = normalizeLifecycleState(property);
    if (isPermanentlyRemoved(property)) {
      privateCommitConfirmed = true;
      const { response, publicChangeAttempted } = await confirmPublicTakedown(property, beforePublicChange);
      if (response) return respond(response.body, response.status);
      if (publicChangeAttempted) await accountLease.update("checkpoint", {stage: "owner_remove_audit"});
      const publicCachePending = publicChangeAttempted ? await purgePublicCatalogue() : false;
      const { error: auditError } = await recordRemovalAudit({ property, actorId: userId, fromState: state, reason, metadata: { idempotent_repair: true, dependencies_checked: false } });
      if (auditError) {
        return respond({
          error: "Listing removed. The lifecycle audit needs reconciliation.", retained: true, publicCachePending,
        }, 500);
      }

      return respond({ success: true, state: PROPERTY_LIFECYCLE_STATES.PERMANENTLY_REMOVED, retained: true, reservedSlug: property.canonical_slug || null, idempotent: true, publicCachePending });
    }

    const [deals, appointments, units, disputes] = await Promise.all([
      readRows("deals", (query) => query.eq("property_id", submissionId)),
      readRows("viewing_appointments", (query) => query.eq("property_id", submissionId)),
      readRows("property_units", (query) => query.eq("property_id", submissionId)),
      readRows("disputes", (query) => query.eq("property_id", submissionId)),
    ]);
    const missingDependency = [deals, appointments, units, disputes].find((result) => result.error);
    if (missingDependency) return respond({ error: "Removal preflight could not verify dependent records", retryable: true }, 503);

    const blockers = collectPropertyRemovalBlockers({
      deals: deals.rows,
      appointments: appointments.rows,
      units: units.rows,
      disputes: disputes.rows,
    });
    if (blockers.length) {
      return respond({ error: "Listing cannot be permanently removed while active obligations remain", blockers }, 409);
    }

    const { response, publicChangeAttempted } = await confirmPublicTakedown(property, beforePublicChange);
    if (response) return respond(response.body, response.status);
    await accountLease.update(started ? "checkpoint" : "start", {stage: "owner_remove_private"});
    started = true;

    const removalUpdate = buildPermanentRemovalUpdate({ actorId: userId, reason });
    const query = supabaseAdmin
      .from("properties")
      .update(removalUpdate)
      .eq("id", submissionId)
      .eq("owner_id", userId);
    let removalQuery = matchPublicationSnapshot(query, property);
    for (const field of ["title", "moderation_status", "archived_at", "published_at", "canonical_slug_locked_at"]) {
      if (!Object.hasOwn(property, field)) continue;
      removalQuery = property[field] == null ? removalQuery.is(field, null) : removalQuery.eq(field, property[field]);
    }
    const { data: updated, error: updateError } = await removalQuery.select("id");
    const commitAcknowledged = !updateError && updated?.length === 1 && updated[0].id === submissionId;
    privateCommitConfirmed = commitAcknowledged;
    if (!privateCommitConfirmed) {
      const confirmation = await supabaseAdmin.from("properties").select("*").eq("id", submissionId).eq("owner_id", userId).single();
      const expected = {...property, ...removalUpdate};
      privateCommitConfirmed = !confirmation.error && confirmation.data?.id === submissionId &&
        [...new Set([...REMOVAL_FIELDS, ...Object.keys(removalUpdate)])]
          .every(field => sameRemovalField(field, confirmation.data[field], expected[field]));
    }
    const publicCachePending = publicChangeAttempted ? await purgePublicCatalogue() : false;
    if (!privateCommitConfirmed) {
      return respond({ error: "Retained removal needs lifecycle reconciliation", publicCachePending }, updateError ? 500 : 409);
    }

    const { error: auditError } = await recordRemovalAudit({
      property, actorId: userId, fromState: state, reason, timestamp: removalUpdate.permanently_removed_at,
      metadata: {commit_receipt_recovered: !commitAcknowledged},
    });
    if (auditError) console.error("[REMOVE API] Audit insert failed:", auditError);
    if (auditError) {
      return respond({
        error: "Listing removed. The lifecycle audit needs reconciliation.", retained: true, publicCachePending,
      }, 500);
    }

    return respond({ success: true, state: PROPERTY_LIFECYCLE_STATES.PERMANENTLY_REMOVED, retained: true, reservedSlug: property.canonical_slug || null, publicCachePending });
  } catch (error) {
    console.error("[REMOVE API] Error:", error);
    const publicCachePending = externalAttempted ? await purgePublicCatalogue() : false;
    return respond({ error: sanitizeError(error), publicCachePending, ...(privateCommitConfirmed ? {retained: true} : {}) }, 500);
  }
}
