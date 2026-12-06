import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { resolveUserId } from "@/lib/serverAuth";
import { unpublishBoundProperty } from "@/lib/airtable";
import {
  buildWithdrawUpdate, getPublicationBinding, hasPublicationHistory, isPermanentlyRemoved, isStaffSuspended,
  matchPublicationSnapshot, normalizeLifecycleState, PROPERTY_LIFECYCLE_STATES,
} from "@/lib/propertyLifecycle";
import { sanitizeError } from "@/lib/sanitizeError";
import { z } from "zod";
import { invalidateCmsBundle } from "@/lib/cmsCache";
import { createRateLimiter } from "@/lib/rateLimit";
import { clientIp } from "@/lib/clientIp";
import { reservePublicationAccount } from "@/lib/publicationAccount.mjs";
import { recordSystemEvent } from "@/lib/systemEvents";
import { EVENTS } from "@/lib/systemEventPolicy.mjs";

export const checkArchiveRate = createRateLimiter({
  limit: 30,
  windowMs: 60_000,
  maxKeys: 10_000,
});

const schema = z.object({
  propertyIds: z.array(z.string()).min(1).max(100).optional(),
  submissionId: z.string().optional(),
}).refine((value) => value.propertyIds?.length || value.submissionId, { message: "At least one property is required" });

const WITHDRAWAL_FIELDS = ["owner_id", "title", "slug", "canonical_slug", "canonical_slug_locked_at", "published_at",
  "pipeline_status", "moderation_status", "lifecycle_state", "archived_at", "withdrawn_at", "permanently_removed_at",
  "quietly_open_to_offers", "publication_external_record_id", "publication_sync_state", "publication_sync_attempt_id"];

async function purgePublicCatalogue() {
  try {
    const purge = await invalidateCmsBundle({ withdrawal: true });
    return purge.sharedCachePurged === false;
  } catch (cacheError) {
    console.error("[ARCHIVE] Catalogue cache purge failed after withdrawal:", cacheError?.message);
    return true;
  }
}

export async function POST(request) {
  try {
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Invalid property selection" }, { status: 400 });

    const userId = await resolveUserId(request);
    if (!userId) return NextResponse.json({ error: "Unauthorized: Invalid session or missing token" }, { status: 401 });

    const rate = checkArchiveRate(clientIp(request) + ":" + userId);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: "Too many archive requests. Please try again shortly." },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } }
      );
    }
    if (!supabaseAdmin) return NextResponse.json({ error: "Server error: missing service role configuration" }, { status: 500 });

    const propertyIds = [...new Set(parsed.data.propertyIds || [parsed.data.submissionId])];
    const { data: owned, error: ownedError } = await supabaseAdmin
      .from("properties")
      .select("*")
      .in("id", propertyIds)
      .eq("owner_id", userId);
    if (ownedError) return NextResponse.json({ error: "Failed to verify property ownership" }, { status: 500 });
    if (!owned?.length) return NextResponse.json({ error: "None of the selected properties belong to you" }, { status: 403 });
    if (owned.length !== propertyIds.length) {
      return NextResponse.json({ error: "Every selected property must exist and belong to you" }, { status: 403 });
    }

    const permanentlyRemoved = owned.filter(isPermanentlyRemoved);
    if (permanentlyRemoved.length) {
      return NextResponse.json({ error: "Permanently removed listings cannot be withdrawn or reactivated", propertyIds: permanentlyRemoved.map((p) => p.id) }, { status: 409 });
    }

    if (owned.some((property) => isStaffSuspended(property) || property.publication_sync_state)) {
      return NextResponse.json({ error: "A selected listing needs staff review before it can be withdrawn" }, { status: 409 });
    }

    const withdrawals = owned.map((property) => ({ property, binding: getPublicationBinding(property) }));
    const missingBindings = withdrawals.filter(({ property, binding }) => hasPublicationHistory(property) && !binding);
    if (missingBindings.length) {
      return NextResponse.json({
        error: "ScoutIt must verify the public record for each selected listing before withdrawal.",
        code: "publication_binding_required",
        propertyIds: missingBindings.map(({ property }) => property.id),
      }, { status: 409 });
    }
    const apiKey = process.env.AIRTABLE_API_KEY;
    const baseId = process.env.AIRTABLE_BASE_ID;
    if (withdrawals.some(({ binding }) => binding) && (!apiKey || !baseId)) {
      return NextResponse.json({ error: "Withdrawal is unavailable while the Airtable CMS is unavailable" }, { status: 503 });
    }

    const now = new Date().toISOString();
    const committed = [];
    let publicCachePending = false;
    let reservationPending = false;
    let failure = null;
    for (const { property, binding } of withdrawals) {
      const account = await reservePublicationAccount(supabaseAdmin, {ownerId: userId, propertyId: property.id});
      if (!account.ok) { failure = account; break; }
      let started = false;
      try {
        const { data: current, error: readError } = await supabaseAdmin.from("properties").select("*")
          .eq("id", property.id).eq("owner_id", userId).maybeSingle();
        if (readError || !current || WITHDRAWAL_FIELDS.some(key => (current[key] ?? null) !== (property[key] ?? null))) {
          failure = {status: 409, error: "The listing changed. Refresh before withdrawing it."};
          break;
        }
        if (binding) {
          await account.lease.update("start", {stage: "owner_withdraw_public", ...binding});
          started = true;
          await unpublishBoundProperty(apiKey, baseId, binding);
          await account.lease.update("checkpoint", {stage: "owner_withdraw_private"});
        }
        const updatePayload = buildWithdrawUpdate({ now });
        if (normalizeLifecycleState(property) === PROPERTY_LIFECYCLE_STATES.OFF_MARKET) {
          delete updatePayload.quietly_open_to_offers;
          delete updatePayload.withdrawn_at;
        }
        const query = supabaseAdmin.from("properties").update(updatePayload).eq("id", property.id).eq("owner_id", userId);
        const { data: updated, error: updateError } = await matchPublicationSnapshot(query, current).select("id");
        if (updateError || updated?.length !== 1) {
          if (updateError) console.error("[WITHDRAW API] Supabase lifecycle update failed:", updateError);
          failure = { status: updateError ? 500 : 409, error: "The listing's withdrawal needs reconciliation. Contact ScoutIt for review.", retryable: !started, reconciliationRequired: started };
          break;
        }
        committed.push(property);
      } catch (error) {
        console.error("[WITHDRAW API] Reserved withdrawal unconfirmed:", error?.code || error?.name);
        failure = {status: 502, error: "Withdrawal could not be confirmed. Contact ScoutIt for review before another attempt.", retryable: !started, reconciliationRequired: started};
      } finally {
        const cachePending = started ? await purgePublicCatalogue() : false;
        publicCachePending ||= cachePending;
        const hold = started && (Boolean(failure) || cachePending);
        reservationPending ||= hold;
        try { await account.lease.update(hold ? "hold" : "release"); }
        catch {
          reservationPending = true;
          if (started) await account.lease.update("hold").catch(() => {});
          await recordSystemEvent({event: EVENTS.AIRTABLE_SYNC_FAILED, source: "owner_withdrawal", severity: "error",
            subjectTable: "owner_publication_attempts", subjectId: account.lease.id,
            summary: "Owner withdrawal account reservation needs review", detail: {propertyId: property.id}}).catch(() => {});
        }
      }
      if (failure) break;
      if (reservationPending) {
        if (committed.length < withdrawals.length) failure = {status: 503, error: "Completed withdrawals need account review before the remaining selections can continue.", retryable: false, reconciliationRequired: true};
        break;
      }
    }

    const events = committed.map((property) => ({
      property_id: property.id,
      operation_key: `withdraw:${property.id}:${normalizeLifecycleState(property) === PROPERTY_LIFECYCLE_STATES.OFF_MARKET ? (property.withdrawn_at || property.canonical_slug_locked_at || property.published_at || property.created_at || "legacy") : now}`,
      from_state: normalizeLifecycleState(property),
      to_state: PROPERTY_LIFECYCLE_STATES.OFF_MARKET,
      actor_id: userId,
      reason: "Owner withdrew listing from ordinary market discovery",
      metadata: { idempotent: normalizeLifecycleState(property) === PROPERTY_LIFECYCLE_STATES.OFF_MARKET },
    }));
    const { error: auditError } = events.length
      ? await supabaseAdmin.from("property_lifecycle_events").upsert(events, { onConflict: "operation_key", ignoreDuplicates: true })
      : { error: null };
    const withdrawnIds = committed.map((property) => property.id);
    if (auditError) console.error("[WITHDRAW API] Audit insert failed:", auditError);
    if (auditError) {
      return NextResponse.json(
        { error: "Withdrawal audit evidence needs reconciliation", retryable: true, withdrawnIds, publicCachePending, reservationPending },
        { status: 500 }
      );
    }

    if (failure) return NextResponse.json({ error: failure.error, code: failure.code,
      retryable: failure.retryable ?? true, reconciliationRequired: Boolean(failure.reconciliationRequired),
      withdrawnIds, publicCachePending, reservationPending }, { status: failure.status });

    return NextResponse.json({ success: true, state: PROPERTY_LIFECYCLE_STATES.OFF_MARKET, withdrawnCount: withdrawnIds.length, withdrawnIds, publicCachePending, reservationPending });
  } catch (error) {
    console.error("[WITHDRAW API] Error:", error);
    return NextResponse.json({ error: sanitizeError(error) }, { status: 500 });
  }
}
