import { randomUUID } from "node:crypto";

const PROTECTED = new Set(["staff_suspended", "suspended", "permanently_removed"]);
const SNAPSHOT_FIELDS = [
  "owner_id", "title", "slug", "canonical_slug", "canonical_slug_locked_at", "published_at",
  "pipeline_status", "moderation_status", "lifecycle_state", "archived_at", "withdrawn_at",
  "permanently_removed_at", "quietly_open_to_offers", "publication_external_record_id",
  "publication_sync_state", "publication_sync_attempt_id",
];

export function planCatalogueTransition(property, action, reason, now = new Date().toISOString()) {
  if (property.permanently_removed_at ||
      [property.pipeline_status, property.moderation_status, property.lifecycle_state].some((state) => PROTECTED.has(state))) {
    return { error: "Suspended and permanently removed listings require the protected review workflow." };
  }
  if (property.publication_sync_state || property.publication_sync_attempt_id) {
    return { error: "This listing already has a publication change awaiting review." };
  }
  const live = property.pipeline_status === "approved" || property.lifecycle_state === "live";
  const archived = Boolean(property.archived_at || property.pipeline_status === "archived" || property.moderation_status === "archived");
  if (action === "restore" && (!archived || live)) return { error: "Only an archived listing can return to pending." };
  if (action === "archive" && archived && !live) return { error: "This listing is already archived." };

  const history = live || Boolean(property.canonical_slug || property.canonical_slug_locked_at ||
    property.published_at || property.publication_external_record_id || property.details?.airtable_record_id);
  let binding = null;
  if (history) {
    const slug = property.canonical_slug;
    const recordId = property.publication_external_record_id;
    if (typeof slug !== "string" || !slug.trim() || !/^rec[A-Za-z0-9]+$/.test(recordId || "") ||
        !Object.hasOwn(property, "publication_sync_attempt_id")) {
      return { error: "Verify this listing’s public record before changing its status." };
    }
    binding = { slug, recordId };
  }
  const queue = {
    archive: { moderation_status: "archived", pipeline_status: "archived", lifecycle_state: "off_market", archived_at: now },
    restore: { moderation_status: "pending", pipeline_status: "pending", lifecycle_state: "draft", archived_at: null },
    reject: { moderation_status: "rejected", ...(live ? { pipeline_status: "rejected", lifecycle_state: "draft" } : {}) },
  };
  const patch = {
    ...queue[action],
    rejection_reason: action === "restore" ? null : reason,
    ...(Object.hasOwn(property, "quietly_open_to_offers") ? { quietly_open_to_offers: false } : {}),
    ...(action === "archive" && Object.hasOwn(property, "withdrawn_at") ? { withdrawn_at: now } : {}),
  };
  return { property, binding, patch, live, archived };
}

export function matchCatalogueSnapshot(query, before, fields = []) {
  for (const name of [...SNAPSHOT_FIELDS, ...fields]) {
    if (!Object.hasOwn(before, name)) continue;
    query = before[name] == null ? query.is(name, null) : query.eq(name, before[name]);
  }
  return query;
}

export async function applyCatalogueTransition({ admin, plan, withdraw, recordIntent, recordFailure }) {
  const { property, binding, patch } = plan;
  const id = property.id;
  const update = (values) => admin.from("properties").update(values).eq("id", id);
  const conflict = { error: "The listing changed. Refresh the queue before trying again." };
  await recordIntent();
  if (!binding) {
    const result = await matchCatalogueSnapshot(update(patch), property).select("id, owner_id, title").maybeSingle();
    return result.error || !result.data ? conflict : { success: true, property: result.data };
  }

  const attemptId = randomUUID();
  const hold = {
    publication_sync_state: "pending",
    publication_sync_attempt_id: attemptId,
    publication_sync_started_at: new Date().toISOString(),
  };
  const reserved = await matchCatalogueSnapshot(update(hold), property).select("id").maybeSingle();
  if (reserved.error || !reserved.data) return conflict;

  let providerConfirmed = false;
  let publicCachePending = false;
  try {
    const cache = await withdraw(binding);
    providerConfirmed = true;
    publicCachePending = !cache.purged;
    const result = await matchCatalogueSnapshot(update({
      ...patch,
      publication_sync_state: null,
      publication_sync_attempt_id: null,
      publication_sync_started_at: null,
      publication_sync_error: null,
    }), { ...property, ...hold }).select("id, owner_id, title").maybeSingle();
    if (!result.error && result.data) return { success: true, property: result.data, publicCachePending };
  } catch (error) {
    console.error("[STAFF CATALOGUE] Transition unconfirmed:", error?.code || error?.name);
  }

  const marker = await update({
    publication_sync_state: "reconciliation_required",
    publication_sync_error: providerConfirmed ? "staff_queue_write_unconfirmed" : "staff_withdrawal_unconfirmed",
  }).eq("publication_sync_attempt_id", attemptId).select("id").maybeSingle();
  await recordFailure({ attemptId, binding, providerConfirmed, publicCachePending, holdConfirmed: Boolean(marker.data && !marker.error) });
  return {
    error: providerConfirmed
      ? "Airtable confirmed removal. The queue update needs reconciliation."
      : "Public removal could not be confirmed. Review the listing before retrying.",
    reconciliationRequired: true,
    publicCachePending,
  };
}
