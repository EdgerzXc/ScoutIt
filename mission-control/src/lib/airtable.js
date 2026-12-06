// Minimal Airtable client for Mission Control's publish loop (server-only).
//
// Mirrors the main app's proven pattern (src/lib/airtable.js insertProperty /
// updateProperty + /api/dashboard/publish): the LIVE public site only shows
// PROPERTIES_CMS records where Approved_For_ScoutIt is true, and Airtable's
// `Slug` is a FORMULA field (computed from Title) — never write it; read the
// computed value back and persist it to Supabase so Airtable stays the single
// source of slug truth.
//
// ⚠️ CORRECTED 2026-07-30. This header used to say the client was "kept
// deliberately lean… rich category/unit detail continues to flow through the
// owner's publish path in the main app." That was WRONG as a design, and it was
// costing real data: a staff publish here wrote only 6 fields, so every category
// spec (rent, GLA, building grade, seating capacity, room count…) went STALE in
// Airtable while Supabase moved on — silently, because a PATCH erases nothing
// and the listing still looked published. The owner path is not a substitute:
// staff publish listings owners never touch again.
//
// It now writes the SAME ~90 fields as the main app, via the vendored
// `propertyFieldMapping.js`. See finding W3 in
// _SCOUTIT_BRAIN/04_DATA_AND_SCHEMA/AIRTABLE_COMPRESSION_PLAN.md.

import { reverseMapCategoryFields, withFallbackVerticalPrice } from "./propertyFieldMapping";
import { escapeAirtableFormulaString } from "./airtableFormula.mjs";
import { purgePublicCatalogueCache } from "./publicCatalogueCache";
import { parsePointToLatLng } from "./geoPoint.mjs";
import { matchesPublicEditReceipt } from "./publicEditReceipt.mjs";

const BASE_URL = "https://api.airtable.com/v0";
const TABLE = "PROPERTIES_CMS";
const AIRTABLE_TIMEOUT_MS = 12000;
const AIRTABLE_MAX_RETRIES = 2;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function airtableFetch(url, options = {}) {
  let lastResponse = null;
  let lastError = null;
  for (let attempt = 0; attempt <= AIRTABLE_MAX_RETRIES; attempt += 1) {
    try {
      const res = await fetch(url, {
        ...options,
        signal: AbortSignal.timeout(AIRTABLE_TIMEOUT_MS),
      });
      if (res.status !== 429 && res.status < 500) {
        return res;
      }
      lastResponse = res;
      if (attempt < AIRTABLE_MAX_RETRIES) {
        const retryAfter = Number(res.headers?.get?.("retry-after"));
        const delayMs =
          Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter * 1000, 2000)
            : 250 * 2 ** attempt;
        await sleep(delayMs);
      }
    } catch (err) {
      lastError = err;
      if (attempt < AIRTABLE_MAX_RETRIES) {
        await sleep(250 * 2 ** attempt);
      }
    }
  }
  if (lastResponse) return lastResponse;
  throw lastError || new Error("Airtable request failed.");
}

function getCreds() {
  const apiKey = process.env.AIRTABLE_API_KEY;
  const baseId = process.env.AIRTABLE_BASE_ID;
  if (!apiKey || !baseId) {
    throw new Error(
      "Airtable credentials missing (AIRTABLE_API_KEY / AIRTABLE_BASE_ID). Cannot publish to the live site."
    );
  }
  return { apiKey, baseId };
}

// Same photo mapping as the main app's photoFields().
function photoFields(property) {
  const fromDetails = Array.isArray(property?.details?.photos)
    ? property.details.photos.filter(Boolean)
    : [];
  const list = fromDetails.length
    ? fromDetails
    : property?.media_link
      ? [property.media_link]
      : [];
  if (!list.length) return {};
  return { Photos: list.join(","), Image: list[0] };
}

// A-060. The public map reads Airtable Latitude/Longitude; /api/cms only
// geocodes from the location text when they are MISSING. So a record published
// from here without them keeps whatever coarse guess the geocoder made, and a
// staff pin correction has nowhere to land. The main app has always sent these
// two fields at publish; this client did not, which is the same omission class
// as finding W3 above.
function coordinateFields(property) {
  const point = parsePointToLatLng(property?.coordinates);
  if (!point) return {};
  return { Latitude: point.lat, Longitude: point.lng };
}

function cap(s) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

function listingFields(property) {
  const category = property.space_category || property.type;
  const enrichedDetails = withFallbackVerticalPrice(property.details, property.price, category);
  return {
    // ── Category spec fields (~90) ─────────────────────────────
    // FIXED 2026-07-30 (finding W3). This function used to write only the six
    // fields below, while the main app wrote ~90. A staff publish therefore
    // left rent, GLA, building grade, seating capacity, room count and every
    // other spec STALE in Airtable — silently, because this is a PATCH so
    // nothing was erased and the listing still looked published.
    //
    // Spread FIRST so the explicit fields below always win on any key overlap.
    // Drift-guard contract preserved: reverseMapCategoryFields(property.details)
    ...reverseMapCategoryFields(enrichedDetails, category),

    Title: property.title,
    Location: property.location || "",
    SpaceTypography: property.type ? cap(property.type) : "Unknown",
    SpaceCategory: category ? cap(category) : "Unknown",
    // THE live-site gate. Set explicitly on BOTH insert and update so staff
    // publishing always flips a previously-unpublished record live (the main
    // lib's update path leaves it untouched; that's owner-flow behavior).
    Approved_For_ScoutIt: true,
    ...(property.seo_title ? { SEO_Title: property.seo_title } : {}),
    ...(property.seo_description ? { SEO_Description: property.seo_description } : {}),
    ...(property.seo_json_ld ? { SEO_JSON_LD: property.seo_json_ld } : {}),
    Last_Verified_Date: property.last_verified_date || new Date().toISOString().split("T")[0],
    ...(property.details?.units_inventory
      ? { Units_JSON: JSON.stringify(property.details.units_inventory) }
      : {}),
    ...coordinateFields(property),
    ...photoFields(property),
  };
}

async function findRecordIdBySlug(apiKey, baseId, slug) {
  const safe = escapeAirtableFormulaString(slug);
  const params = `filterByFormula=${encodeURIComponent(`{Slug}='${safe}'`)}&maxRecords=1`;
  const res = await airtableFetch(`${BASE_URL}/${baseId}/${TABLE}?${params}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!res.ok) throw new Error(`Airtable lookup failed (HTTP ${res.status}).`);
  const json = await res.json();
  return json.records?.[0]?.id ?? null;
}

export async function stagePropertyApproval(property) {
  const { apiKey, baseId } = getCreds();
  const response = await fetch(`${BASE_URL}/${baseId}/${TABLE}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      records: [{ fields: { ...listingFields(property), Approved_For_ScoutIt: false } }],
      typecast: true,
    }),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(AIRTABLE_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error("Airtable did not confirm a private stage.");
  const payload = await response.json();
  return payload.records?.[0];
}

export async function activatePropertyApproval(binding, property) {
  const { apiKey, baseId } = getCreds();
  const tableUrl = `${BASE_URL}/${baseId}/${TABLE}`;
  const url = `${tableUrl}/${binding.recordId}`;
  const headers = { Authorization: `Bearer ${apiKey}` };
  const request = { headers, cache: "no-store", redirect: "error" };
  const matches = (record) => record?.id === binding.recordId && record.fields?.Slug === binding.slug;
  const address = encodeURIComponent(`{Slug}='${escapeAirtableFormulaString(binding.slug)}'`);
  try {
    const preflight = await airtableFetch(`${tableUrl}?filterByFormula=${address}&maxRecords=2`, request);
    const records = preflight.ok ? (await preflight.json()).records : null;
    if (!Array.isArray(records) || records.length !== 1 || !matches(records[0]) ||
        (records[0].fields.Approved_For_ScoutIt !== undefined && records[0].fields.Approved_For_ScoutIt !== false)) {
      throw new Error("Airtable did not confirm a unique private listing");
    }
  } catch {
    const error = new Error("Airtable could not confirm the expected private listing.");
    error.code = "AIRTABLE_APPROVAL_PREFLIGHT";
    throw error;
  }
  const fields = listingFields(property);
  delete fields.Title;
  const result = await airtableFetch(url, {
    ...request,
    method: "PATCH",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ fields, typecast: true }),
  });
  const record = result.ok ? await result.json() : null;
  if (!matches(record) || record.fields.Approved_For_ScoutIt !== true) {
    throw new Error("Airtable did not confirm the exact public listing.");
  }
}

export async function removeStagedPropertyApproval(recordId) {
  const { apiKey, baseId } = getCreds();
  const result = await airtableFetch(`${BASE_URL}/${baseId}/${TABLE}/${recordId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${apiKey}` },
    cache: "no-store",
    redirect: "error",
  });
  const receipt = result.ok ? await result.json() : null;
  if (receipt?.id !== recordId || receipt.deleted !== true) throw new Error("Airtable cleanup could not be confirmed.");
}


/**
 * A-060 — push a corrected pin to an ALREADY-PUBLISHED Airtable record.
 *
 * The Position Queue exists because staff notice a wrong pin *by seeing it on
 * the live map*, which means the listing is published by definition. Publishing
 * again to move two numbers would rewrite ninety fields and re-assert the live
 * gate, so this is deliberately a narrow PATCH: Latitude and Longitude, nothing
 * else. It cannot publish an unpublished record, and it cannot unpublish one.
 *
 * Throws on any failure. A pin that silently did not reach the public map is
 * exactly the defect this closes, so the caller must be told.
 *
 * @param {{slug: string, lat: number, lng: number}} input
 * @returns {Promise<{recordId: string}>}
 */
async function patchBoundPublicCorrection(binding, fields) {
  const { apiKey, baseId } = getCreds();
  if (!binding?.slug || !/^rec[A-Za-z0-9]+$/.test(binding?.recordId || "")) throw new Error("Verified public record required.");
  const url = `${BASE_URL}/${baseId}/${TABLE}/${binding.recordId}`;
  const headers = { Authorization: `Bearer ${apiKey}` };
  const request = { headers, cache: "no-store", redirect: "error" };
  const verified = (record) => record?.id === binding.recordId && record.fields?.Slug === binding.slug &&
    record.fields?.Approved_For_ScoutIt === true;
  const lookup = await airtableFetch(url, request);
  if (!lookup.ok || !verified(await lookup.json())) throw new Error("Airtable did not confirm the verified live listing.");
  const receipt = await airtableFetch(url, {
    ...request,
    method: "PATCH",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ fields }),
  });
  if (!receipt.ok) throw new Error("Airtable did not accept the correction.");
  const updated = await receipt.json();
  if (!verified(updated) || Object.entries(fields).some(([key, value]) => {
    const actual = updated.fields[key];
    return value === null ? actual != null : actual !== value;
  })) throw new Error("Airtable did not confirm the corrected values.");
    const readback = await airtableFetch(url, request);
    if (!readback.ok || !matchesPublicEditReceipt(binding, await readback.json(), fields)) {
      throw new Error("Airtable did not confirm the correction on readback.");
    }
  return { recordId: binding.recordId };
}

export async function syncCoordinatesToAirtable({ binding, lat, lng }) {
  return patchBoundPublicCorrection(binding, { Latitude: lat, Longitude: lng });
}

export async function syncMediaToAirtable({ binding, mediaLink }) {
  return patchBoundPublicCorrection(binding, { Image: mediaLink });
}

/**
 * Unpublish a property from Airtable (sets Approved_For_ScoutIt = false).
 * Invalidates the public catalogue Redis cache.
 * @param {string} slug
 * @returns {Promise<{recordId: string|null, cache: any}>}
 */
export async function unpublishPropertyFromAirtable(slug) {
  const { apiKey, baseId } = getCreds();
  const cleanSlug = typeof slug === "string" ? slug.trim() : "";
  if (!cleanSlug) return { recordId: null, cache: null };

  const recordId = await findRecordIdBySlug(apiKey, baseId, cleanSlug);
  if (!recordId) {
    return { recordId: null, cache: null };
  }

  const res = await airtableFetch(`${BASE_URL}/${baseId}/${TABLE}/${recordId}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ fields: { Approved_For_ScoutIt: false } }),
  });

  if (!res.ok) {
    await res.text().catch(() => "");
    throw new Error(`Airtable unpublish failed (HTTP ${res.status}).`);
  }

  const cache = await purgePublicCatalogueCache();
  return { recordId, cache };
}

export async function withdrawBoundProperty({ slug, recordId }) {
  if (typeof slug !== "string" || !slug.trim() || !/^rec[A-Za-z0-9]+$/.test(recordId || "")) {
    throw new Error("A verified public record is required.");
  }
  const { apiKey, baseId } = getCreds();
  const url = `${BASE_URL}/${baseId}/${TABLE}/${recordId}`;
  const headers = { Authorization: `Bearer ${apiKey}` };
  const request = { headers, cache: "no-store", redirect: "error" };
  const matches = (record) => record?.id === recordId && record.fields?.Slug === slug;
  const isWithdrawn = (record) => matches(record) &&
    (record.fields.Approved_For_ScoutIt === undefined || record.fields.Approved_For_ScoutIt === false);

  const lookup = await airtableFetch(url, request);
  const record = lookup.ok ? await lookup.json() : null;
  if (!matches(record)) throw new Error("Airtable did not confirm the intended listing.");
  if (!isWithdrawn(record)) {
    const result = await airtableFetch(url, {
      ...request,
      method: "PATCH",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ fields: { Approved_For_ScoutIt: false } }),
    });
    if (!result.ok || !isWithdrawn(await result.json())) {
      throw new Error("Airtable did not confirm removal.");
    }
  }
  return purgePublicCatalogueCache({ withdrawal: true });
}

/**
 * Updates arbitrary fields in an already published Airtable property record.
 * Invalidates the public catalogue Redis cache.
 * @param {string} slug
 * @param {object} fields
 * @returns {Promise<{recordId: string|null, cache: any}>}
 */
export async function updatePropertyInAirtable(slug, fields) {
  const { apiKey, baseId } = getCreds();
  const cleanSlug = typeof slug === "string" ? slug.trim() : "";
  if (!cleanSlug) return { recordId: null, cache: null };
  if (fields && typeof fields === "object") {
    if ("Slug" in fields) {
      throw new Error("Never write Slug in an Airtable payload; Slug is a computed formula field (Dual-CMS Rule #3).");
    }
    if ("Title" in fields) {
      throw new Error(
        "Cannot mutate Title on a published Airtable record because Airtable's Slug formula would recompute and break the locked canonical URL (GAP-33)."
      );
    }
  }

  const recordId = await findRecordIdBySlug(apiKey, baseId, cleanSlug);
  if (!recordId) {
    return { recordId: null, cache: null };
  }

  const res = await airtableFetch(`${BASE_URL}/${baseId}/${TABLE}/${recordId}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ fields, typecast: true }),
  });

  if (!res.ok) {
    await res.text().catch(() => "");
    throw new Error(`Airtable property update failed (HTTP ${res.status}).`);
  }

  const cache = await purgePublicCatalogueCache();
  return { recordId, cache };
}

export async function editBoundProperty(binding, property, { privateFieldsChanged = true } = {}) {
  if (typeof binding?.slug !== "string" || !binding.slug.trim() || !/^rec[A-Za-z0-9]+$/.test(binding.recordId || "")) {
    throw new Error("A verified public listing is required.");
  }
  const { apiKey, baseId } = getCreds();
  const url = `${BASE_URL}/${baseId}/${TABLE}/${binding.recordId}`;
  const headers = { Authorization: `Bearer ${apiKey}` };
  const request = { headers, cache: "no-store", redirect: "error" };
  const isBoundAndPublic = (record) => record?.id === binding.recordId &&
    record.fields?.Slug === binding.slug && record.fields?.Approved_For_ScoutIt === true;

  const lookup = await airtableFetch(url, request);
  if (!lookup.ok || !isBoundAndPublic(await lookup.json())) {
    throw new Error("The verified public listing is unavailable.");
  }
  const fields = privateFieldsChanged ? listingFields(property) : {};
  if (Object.hasOwn(property, "seo_title")) fields.SEO_Title = property.seo_title;
  if (Object.hasOwn(property, "seo_description")) fields.SEO_Description = property.seo_description;
  delete fields.Title;
  delete fields.Approved_For_ScoutIt;
  delete fields.Last_Verified_Date;
  delete fields.Units_JSON;
  delete fields.Latitude;
  delete fields.Longitude;
  delete fields.Image;
  delete fields.Photos;
  const response = await airtableFetch(url, {
    ...request,
    method: "PATCH",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ fields, typecast: true }),
  });
  if (!response.ok || !matchesPublicEditReceipt(binding, await response.json(), fields)) {
    throw new Error("Airtable did not confirm the edited public fields.");
  }
  const confirmed = await airtableFetch(url, request);
  if (!confirmed.ok || !matchesPublicEditReceipt(binding, await confirmed.json(), fields)) {
    throw new Error("The edited public fields could not be confirmed on readback.");
  }
  return purgePublicCatalogueCache();
}
