import { extractPhotoUrls, imageMediaUrl } from "@/lib/propertyMedia";

const PREFIX = "scoutit_listing_draft:v2:";
const LEGACY_KEY = "scoutit_listing_draft";
const isObject = (value) => value && typeof value === "object" && !Array.isArray(value);
const validId = (value) => typeof value === "string" && value.trim().length > 0 && value.length <= 128;

export function ownerEditorInstanceKey(ownerId, mode, selectedId) {
  const target = mode === "edit" || mode === "deep_intel_edit" ? selectedId || "missing" : "new";
  return `${ownerId || "signed-out"}:${mode}:${target}`;
}

export function buildOwnerEditorForm(initialData = {}) {
  const initial = initialData || {};
  const details = isObject(initial.details) ? initial.details : {};
  const gallery = extractPhotoUrls(initial.photos === undefined ? details.photos : initial.photos);
  const mediaLink = initial.mediaLink || initial.media_link || initial.image || gallery[0] || "";
  const cover = extractPhotoUrls(initial.image)[0] || imageMediaUrl(mediaLink) || gallery[0] || "";
  const photos = cover ? [cover, ...gallery.filter((url) => url !== cover)] : gallery;
  while (photos.length < 5) photos.push("");
  return {
    title: initial.title || "",
    category: initial.category || initial.spaceCategory || initial.space_category || "",
    location: initial.location || initial.loc || "",
    price: initial.price ?? "",
    mediaLink,
    photos,
    image: cover,
    description: initial.description || initial.desc || "",
    verified: initial.verified || false,
    details,
  };
}

export function ownerEditorMediaLink(formData) {
  return formData.photos?.find((photo) => typeof photo === "string" && photo.trim()) || formData.image || formData.mediaLink || "";
}

export function mergeOwnerPdfDraft(form, property) {
  const details = { ...form.details };
  for (const [field, value] of Object.entries(property.details || {})) {
    if (/^(?:_|internal_|pdf_|source_pdf$|raw_text$|queued_at$|queue_priority$|process_attempts$|processed_at$|ai_confidence$|ai_gaps$|temp_storage_path$|photos$|airtable_record_id$)/.test(field)) continue;
    if (details[field] == null || details[field] === "") details[field] = value;
  }
  return {
    ...form,
    title: form.title.trim() ? form.title : property.title || "",
    location: form.location.trim() ? form.location : property.location === "Location Pending" ? "" : property.location || "",
    category: form.category || property.space_category || property.type || "",
    price: form.price === "" || form.price == null ? property.price ?? "" : form.price,
    description: form.description.trim() ? form.description : property.description || "",
    details,
    creationSource: "pdf_assisted",
    persistedDraftId: property.id,
    pdfImportId: null,
  };
}

function key(ownerId) {
  return validId(ownerId) ? PREFIX + encodeURIComponent(ownerId) : null;
}

export function readOwnerEditorDraft(storage, ownerId) {
  try {
    const storageKey = key(ownerId);
    if (!storageKey) return null;
    const envelope = JSON.parse(storage.getItem(storageKey));
    if (envelope?.version !== 2 || envelope.ownerId !== ownerId || !isObject(envelope.draft)) return null;
    const draft = { ...envelope.draft };
    for (const field of ["title", "location", "category", "description", "mediaLink", "image"]) {
      if (typeof draft[field] !== "string") draft[field] = "";
    }
    if (!(typeof draft.price === "string" || (typeof draft.price === "number" && Number.isFinite(draft.price)))) draft.price = "";
    if (!isObject(draft.details)) draft.details = {};
    if (draft.photos != null) draft.photos = Array.isArray(draft.photos) ? draft.photos.filter((photo) => typeof photo === "string").slice(0, 50) : [];
    if (!validId(draft.persistedDraftId)) delete draft.persistedDraftId;
    return draft;
  } catch { return null; }
}

export function writeOwnerEditorDraft(storage, ownerId, draft) {
  try {
    const storageKey = key(ownerId);
    if (!storageKey || !isObject(draft)) return false;
    storage.setItem(storageKey, JSON.stringify({ version: 2, ownerId, draft }));
    return true;
  } catch { return false; }
}

export function clearOwnerEditorDraft(storage, ownerId) {
  try {
    const storageKey = key(ownerId);
    if (!storageKey) return false;
    storage.removeItem(storageKey);
    return true;
  } catch { return false; }
}

export function hasLegacyOwnerEditorDraft(storage) {
  try { return storage.getItem(LEGACY_KEY) !== null; } catch { return false; }
}

export async function saveOwnerEditorListing({ listingData, isPublishing, isEditing = false, existingId, addListing, updateListing, publishListing, canContinue = () => true }) {
  const { persistedDraftId, pdfImportId, ...payload } = listingData;
  let propertyId = existingId || persistedDraftId || null;
  let publicUpdated = false;
  try {
    if (pdfImportId) return { ok: false, propertyId };
    if (listingData.creationSource === "pdf_assisted" && !isEditing && !propertyId) return { ok: false, propertyId };
    if (!canContinue()) return { ok: false, propertyId };
    if (isEditing && !validId(existingId)) throw Object.assign(new Error("Reopen the listing you want to edit from your inventory."), { code: "editor_reference_invalid" });
    if (propertyId && !validId(propertyId)) throw Object.assign(new Error("The saved draft reference is invalid. Reopen it from your listings."), { code: "editor_reference_invalid" });
    if (propertyId) {
      const receipt = await updateListing(propertyId, payload, {returnReceipt: true});
      if (receipt !== true && receipt?.ok !== true) return {ok: false, propertyId, ...(receipt?.error ? {error: receipt.error} : {})};
      publicUpdated = receipt?.publicUpdated === true;
      if (isPublishing === true && !publicUpdated && receipt?.reservationPending) {
        return {ok: false, propertyId, error: Object.assign(new Error("Changes saved. ScoutIt must review the publication reservation before publishing."), {code: "OWNER_EDIT_REVIEW_REQUIRED"})};
      }
    } else {
      const inserted = await addListing(payload);
      if (!validId(inserted?.id)) return { ok: false, propertyId: null };
      propertyId = inserted.id;
    }
    if (!canContinue()) return { ok: false, propertyId };
    if (isPublishing === true && !publicUpdated && await publishListing(propertyId) !== true) return { ok: false, propertyId };
    return { ok: true, propertyId };
  } catch (error) {
    return { ok: false, propertyId, error };
  }
}
