import { isCanonicalAddress, isRecordId } from "./propertyLifecycleReview.mjs";

const PROTECTED = new Set(["suspended", "staff_suspended", "permanently_removed"]);

export function getPublicCorrectionTarget(row) {
  if (row.permanently_removed_at || [row.lifecycle_state, row.pipeline_status, row.moderation_status].some((state) => PROTECTED.has(state))) {
    return { error: "This listing requires protected staff review before it can be edited." };
  }
  if (row.publication_sync_state || row.publication_sync_attempt_id) {
    return { error: "Review the current publication hold before editing this listing." };
  }
  const live = row.pipeline_status === "approved";
  if (live !== (row.lifecycle_state === "live") || (live && (row.archived_at || row.withdrawn_at))) {
    return { error: "Verify this listing’s lifecycle before editing it." };
  }
  if (!live) return { binding: null };
  if (!isCanonicalAddress(row.canonical_slug) || !isRecordId(row.publication_external_record_id)) {
    return { error: "Verify this listing’s Airtable record before editing its public details." };
  }
  return { binding: { slug: row.canonical_slug, recordId: row.publication_external_record_id } };
}
