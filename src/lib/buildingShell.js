import { distanceKm } from "./geo";

export const BUILDING_SHELL_TYPOGRAPHY = "Building Shell";

export function isBuildingShell(property) {
  if (!property || typeof property !== "object") return false;
  return Boolean(
    property.is_building_shell === true ||
      property.isBuildingShell === true ||
      property.property_type === BUILDING_SHELL_TYPOGRAPHY ||
      property.type === BUILDING_SHELL_TYPOGRAPHY ||
      property.SpaceTypography === BUILDING_SHELL_TYPOGRAPHY
  );
}

export function normalizeBuildingMatchKey(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function meaningfulWords(value) {
  return String(value || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);
}

export function findDuplicateBuildingCandidate(existingList = [], { title = "", lat = null, lng = null } = {}) {
  const targetKey = normalizeBuildingMatchKey(title);
  const targetWords = new Set(meaningfulWords(title));
  const hasTargetCoords = Number.isFinite(Number(lat)) && Number.isFinite(Number(lng));
  const tLat = Number(lat);
  const tLng = Number(lng);

  for (const item of existingList || []) {
    if (!item || typeof item !== "object") continue;
    const itemKey = normalizeBuildingMatchKey(item.title);
    if (targetKey && itemKey && (targetKey === itemKey || (targetKey.length >= 8 && (targetKey.includes(itemKey) || itemKey.includes(targetKey))))) {
      return item;
    }

    const iLat = Number(item.latitude ?? item.lat);
    const iLng = Number(item.longitude ?? item.lng);
    if (hasTargetCoords && Number.isFinite(iLat) && Number.isFinite(iLng)) {
      const dist = distanceKm(tLat, tLng, iLat, iLng);
      if (Number.isFinite(dist) && dist <= 0.15) {
        const sharesWord = meaningfulWords(item.title).some((w) => targetWords.has(w));
        if (sharesWord) return item;
      }
    }
  }
  return null;
}

export function canAttachUnitToShell(property) {
  if (!property || typeof property !== "object") {
    return { allowed: false, status: 404, reason: "Building shell was not found." };
  }
  if (
    property.permanently_removed_at ||
    ["permanently_removed", "suspended", "staff_suspended"].includes(property.lifecycle_state) ||
    ["permanently_removed", "suspended", "staff_suspended"].includes(property.moderation_status) ||
    ["permanently_removed", "suspended", "staff_suspended"].includes(property.pipeline_status)
  ) {
    return { allowed: false, status: 403, reason: "This building shell is unavailable." };
  }
  if (property.owner_id) {
    return {
      allowed: false,
      status: 409,
      reason: "This building already has a registered owner. Request unit delegation from its property page instead.",
    };
  }
  if (!isBuildingShell(property)) {
    return {
      allowed: false,
      status: 403,
      reason: "Only unclaimed hollow building shells allow direct child-unit attachment without owner approval.",
    };
  }
  return { allowed: true, status: 200, reason: null };
}

export function buildHollowShellPropertyRow({
  title,
  location,
  city = "",
  spaceCategory = "Residential",
  slug,
  airtableRecordId = null,
  lat = null,
  lng = null,
  createdByUserId,
  now = new Date().toISOString(),
}) {
  const nLat = lat == null || lat === "" ? null : Number(lat);
  const nLng = lng == null || lng === "" ? null : Number(lng);
  const hasCoords = Number.isFinite(nLat) && Number.isFinite(nLng);

  return {
    owner_id: null,
    title: String(title || "").trim(),
    location: String(location || city || "").trim(),
    slug: slug || null,
    canonical_slug: slug || null,
    canonical_slug_locked_at: slug ? now : null,
    ...(airtableRecordId ? { publication_external_record_id: airtableRecordId } : {}),
    type: BUILDING_SHELL_TYPOGRAPHY,
    space_category: spaceCategory || "Residential",
    pipeline_status: "approved",
    lifecycle_state: "live",
    moderation_status: "approved",
    lister_relationship: null,
    is_building_shell: true,
    shell_created_by: createdByUserId || null,
    published_at: now,
    last_verified_date: now,
    ...(hasCoords ? { coordinates: `POINT(${nLng} ${nLat})` } : {}),
    details: {
      is_building_shell: true,
      shell_city: String(city || "").trim() || null,
      ...(airtableRecordId ? { airtable_record_id: airtableRecordId } : {}),
    },
  };
}
