export const CLAIM_DOCUMENT_BUCKET = "claim-documents";
export const CLAIM_DOCUMENT_MAX_BYTES = 4 * 1024 * 1024;
export const CLAIM_DOCUMENT_SCAN_ENGINE = "clamd-local-v1";
export const CLAIM_DOCUMENT_TYPES = new Set([
  "title_deed", "tct_cct_title", "authority_to_sell", "management_agreement", "prc_license", "gov_id", "supporting_document",
]);
export const CLAIM_DOCUMENT_MIMES = Object.freeze({
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
});

export function claimDocumentFilename(path, userId, propertyIds, {legacy = true} = {}) {
  if (typeof path !== "string" || path.length > 500 || !userId) return null;
  const parts = path.split("/");
  if (parts.length !== 3 || parts[0] !== userId || !parts[1] || !propertyIds.includes(parts[1])) return null;
  const match = /^([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|\d{13})_([a-z0-9._-]{1,180})$/i.exec(parts[2]);
  const name = match?.[2];
  if (!name || (!legacy && /^\d{13}$/.test(match[1])) || name.includes("..") ||
      !Object.hasOwn(CLAIM_DOCUMENT_MIMES, name.split(".").at(-1).toLowerCase())) return null;
  return name;
}

export function isPublicClaimListing(property) {
  return property?.pipeline_status === "approved" && !property.archived_at && !property.withdrawn_at && !property.permanently_removed_at &&
    ![property.lifecycle_state, property.moderation_status].some(status =>
      ["archived", "off_market", "staff_suspended", "suspended", "permanently_removed", "rejected", "quarantined"].includes(status));
}
