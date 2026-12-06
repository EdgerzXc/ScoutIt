import { createHash } from "node:crypto";
import { isCanonicalAddress, isRecordId } from "./propertyLifecycleReview.mjs";

export const HELD_CATALOGUE_CONFIRMATION = "RELEASE REVIEWED PUBLICATION HOLD";
export const HELD_REASONS = Object.freeze({
  staff_approval_unconfirmed: "Approval needs reconciliation",
  staff_queue_write_unconfirmed: "Queue update needs reconciliation",
  staff_withdrawal_unconfirmed: "Public removal needs reconciliation",
});
export const HELD_PROPERTY_FIELDS = [
  "id", "title", "owner_id", "slug", "canonical_slug", "canonical_slug_locked_at", "published_at",
  "pipeline_status", "lifecycle_state", "moderation_status", "archived_at", "withdrawn_at",
  "permanently_removed_at", "quietly_open_to_offers", "publication_sync_state", "publication_sync_started_at",
  "publication_sync_attempt_id", "publication_sync_error", "publication_external_record_id", "publication_external_slug",
];
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const isHeldListingId = (value) => typeof value === "string" && UUID.test(value);

export function heldSnapshot(row) {
  return Object.fromEntries(HELD_PROPERTY_FIELDS.map((key) => [key, row[key] ?? null]));
}

export function heldIdentity(row) {
  if (row.publication_sync_state !== "reconciliation_required") return { error: "This attempt is still pending. Leave the hold in place." };
  if (!Object.hasOwn(HELD_REASONS, row.publication_sync_error) || !isHeldListingId(row.publication_sync_attempt_id)) {
    return { error: "This operation needs separate investigation before release." };
  }
  const live = row.pipeline_status === "approved" && row.lifecycle_state === "live";
  const protectedListing = row.archived_at || row.withdrawn_at || row.permanently_removed_at || row.quietly_open_to_offers ||
    ["archived", "off_market", "rejected", "suspended", "staff_suspended", "permanently_removed"].includes(row.moderation_status);
  if ((row.pipeline_status === "approved") !== (row.lifecycle_state === "live") || (live && protectedListing)) {
    return { error: "Supabase has conflicting lifecycle evidence. The hold must stay in place." };
  }
  const staged = !row.canonical_slug && !row.canonical_slug_locked_at && !row.published_at &&
    row.publication_sync_error === "staff_approval_unconfirmed" &&
    ["draft", "pending", "submitted"].includes(row.pipeline_status) && ["draft", "pdf_verification"].includes(row.lifecycle_state) &&
    !protectedListing;
  const slug = staged ? row.publication_external_slug : row.canonical_slug;
  const recordId = row.publication_external_record_id;
  if (!isCanonicalAddress(slug) || !isRecordId(recordId)) {
    return { error: "No exact Airtable record and address are on file. The hold needs investigation." };
  }
  return { slug, recordId, staged, live };
}

export function reviewHeldCatalogue(row, identity, evidence) {
  const { record, duplicate, sample, tableId, baseId } = evidence;
  if (duplicate || sample || (record && (record.id !== identity.recordId || record.fields?.Slug !== identity.slug))) {
    return { error: "The Airtable address or record does not match the hold." };
  }
  if (!record && !identity.staged) {
    return { error: "The verified published record could not be found. Keep the hold for investigation." };
  }
  if (record && record.fields?.Approved_For_ScoutIt !== undefined &&
      typeof record.fields.Approved_For_ScoutIt !== "boolean") {
    return { error: "Airtable visibility could not be verified." };
  }
  const publicRecord = record?.fields?.Approved_For_ScoutIt === true;
  if (publicRecord !== identity.live) {
    return { error: "Supabase and Airtable disagree about visibility. Keep the hold for reconciliation." };
  }
  const discardStage = identity.staged && Boolean(record);
  const fingerprint = createHash("sha256").update(JSON.stringify([
    heldSnapshot(row), baseId, tableId, record?.id ?? null, record?.fields?.Slug ?? null, publicRecord,
  ])).digest("hex");
  return {
    fingerprint, discardStage,
    summary: discardStage
      ? "Airtable confirmed the exact staged record is private. Release removes this stage so the listing can be retried."
      : identity.staged
        ? "Airtable confirms the staged record is gone. The listing stays private after release."
        : publicRecord
          ? "Airtable and Supabase confirm the same public listing. Release preserves the listing and its address."
          : "Airtable and Supabase confirm the listing is private. Release preserves its verified record and address.",
  };
}

export async function confirmHeldCatalogueRelease({ review, fingerprint, recordIntent, discard, purge, release, recordCompletion }) {
  const before = await review();
  if (before.review?.fingerprint !== fingerprint) return { error: "The evidence changed. Verify the listing again before releasing its hold." };
  const intent = await recordIntent(before);
  if (before.review.discardStage) {
    const latest = await review();
    if (latest.review?.fingerprint !== fingerprint) return { error: "The stage changed. The hold is still in place." };
    await discard(latest);
  }
  if (!(await purge({ withdrawal: !before.identity.live })).purged) {
    return { error: "Shared catalogue refresh was not confirmed. The hold is still in place." };
  }
  const after = await review();
  const expectedAfter = before.review.discardStage
    ? after.review && !after.review.discardStage && !after.record && after.identity.staged &&
      after.baseId === before.baseId && after.tableId === before.tableId &&
      JSON.stringify(heldSnapshot(after.row)) === JSON.stringify(heldSnapshot(before.row))
    : after.review?.fingerprint === fingerprint;
  if (!expectedAfter) return { error: "The listing changed after verification. The hold is still in place." };
  if (!await release(after)) return { error: "The guarded release could not be confirmed. Refresh this review." };
  const audited = await recordCompletion(intent, after).then(() => true, () => false);
  return { ok: true, message: audited ? "Publication hold released. Both stores were verified." : "Publication hold released. The completion audit is unconfirmed." };
}
