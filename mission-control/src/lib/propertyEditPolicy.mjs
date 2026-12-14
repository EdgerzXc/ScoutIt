const SNAPSHOT_FIELDS = [
  "owner_id", "title", "slug", "canonical_slug", "canonical_slug_locked_at", "published_at",
  "pipeline_status", "moderation_status", "lifecycle_state", "archived_at", "withdrawn_at",
  "permanently_removed_at", "quietly_open_to_offers", "publication_external_record_id",
  "publication_sync_state", "publication_sync_attempt_id", "publication_sync_started_at", "publication_sync_error",
  "location", "updated_at", "space_category", "type", "price", "description", "media_link", "last_verified_date", "coordinates",
];
const PROTECTED = new Set(["suspended", "staff_suspended", "permanently_removed"]);

export function matchEditSnapshot(query, row) {
  for (const field of SNAPSHOT_FIELDS) {
    if (Object.hasOwn(row, field)) query = row[field] == null ? query.is(field, null) : query.eq(field, row[field]);
  }
  if (Object.hasOwn(row, "details")) query = row.details == null ? query.is("details", null) : query.eq("details", JSON.stringify(row.details));
  return query;
}

export function getPublicEditTarget(row) {
  if (row.permanently_removed_at || [row.lifecycle_state, row.pipeline_status, row.moderation_status].some(state => PROTECTED.has(state))) {
    return {error: "This listing requires protected staff review before it can be edited."};
  }
  if (row.publication_sync_state || row.publication_sync_attempt_id) {
    return {error: "Review the current publication hold before editing this listing."};
  }
  const live = row.pipeline_status === "approved";
  if (live !== (row.lifecycle_state === "live") || (live && (row.archived_at || row.withdrawn_at))) {
    return {error: "Verify this listing’s lifecycle before editing it."};
  }
  if (!live) return {binding: null};
  if (typeof row.canonical_slug !== "string" || !/^[a-z0-9][a-z0-9_-]{0,219}$/.test(row.canonical_slug) ||
      !/^rec[A-Za-z0-9]+$/.test(row.publication_external_record_id || "")) {
    return {error: "Verify this listing’s Airtable record before editing its public details."};
  }
  return {binding: {slug: row.canonical_slug, recordId: row.publication_external_record_id}};
}

export function timestampsMatch(expected, actual) {
  if (expected == null || actual == null) return false;
  const left = String(expected).trim();
  const right = String(actual).trim();
  if (!left || !right) return false;
  if (left === right) return true;
  const leftMs = Date.parse(left);
  const rightMs = Date.parse(right);
  return Number.isFinite(leftMs) && Number.isFinite(rightMs) && leftMs === rightMs;
}
