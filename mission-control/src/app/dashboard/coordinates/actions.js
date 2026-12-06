"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { assertTier, getCurrentStaff, logActionStrict, TIERS } from "@/lib/rbac";
import { syncCoordinatesToAirtable } from "@/lib/airtable";
import { purgePublicCatalogueCache } from "@/lib/publicCatalogueCache";
import { recordSystemEvent } from "@/lib/systemEvents";
import { EVENTS } from "@/lib/systemEventPolicy.mjs";
import { getPublicCorrectionTarget } from "@/lib/propertyPublicCorrection.mjs";
import { applyStaffPropertyEdit } from "@/lib/staffPropertyEdit.mjs";
import { parsePointToLatLng } from "@/lib/geoPoint.mjs";

// Staff correction of a listing's position.
//
// Coordinates are never typed by owners — they are geocoded from a line of
// location text, and that inference is often only good to the level of a
// district. This is the escape hatch: when the automatic answer is too coarse,
// a human puts the pin where the building actually is.

const LISTING_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export async function setVerifiedCoordinates(formData) {
  const staff = await getCurrentStaff();
  try {
    assertTier(staff, TIERS.AGENT);
  } catch {
    return { ok: false, message: "Not authorised." };
  }

  const id = formData.get("id")?.toString();
  const latText = formData.get("lat")?.toString().trim();
  const lngText = formData.get("lng")?.toString().trim();
  const lat = latText ? Number(latText) : NaN;
  const lng = lngText ? Number(lngText) : NaN;
  if (!LISTING_ID.test(id || "")) return { ok: false, message: "Select a valid listing." };
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { ok: false, message: "Enter both coordinates as numbers." };
  if (lat < 4 || lat > 21 || lng < 116 || lng > 127) {
    return { ok: false, message: "Outside the Philippines. Check the latitude and longitude." };
  }

  const supabase = createAdminClient();
  const { data: row, error: readError } = await supabase.from("properties").select("*").eq("id", id).maybeSingle();
  if (readError || !row) return { ok: false, message: "Could not load the listing." };
  const target = getPublicCorrectionTarget(row);
  if (target.error) return { ok: false, message: target.error };
  let intent;
  let publicListing = false;
  let time;
  const result = await applyStaffPropertyEdit({
    admin: supabase, initial: row, operation: "staff_coordinates", reasonPrefix: "staff_edit",
    async plan(current, binding) {
      if (binding && (staff.tier < TIERS.OPS_MANAGER || staff.aal !== "aal2")) {
        return {error: "An Ops Manager with verified MFA is required to move a public pin.", status: 403};
      }
      if (binding && ["pending", "cache_pending"].includes(current.details?.geo?.publicSync?.state)) {
        return {error: "Review the earlier public pin correction before another attempt.", status: 409};
      }
      publicListing = Boolean(binding);
      time = new Date().toISOString();
      const details = {...(current.details || {})};
      details.geo = {
        ...(details.geo || {}), lat, lng, precision: "exact", uncertain: Boolean(binding),
        reason: null, verifiedBy: staff.id, verifiedAt: time, source: "staff",
        publicSync: {state: binding ? "pending" : "not_published", at: time},
      };
      return {patch: {coordinates: `POINT(${lng} ${lat})`, details}, binding};
    },
    async recordIntent({prepared, attempt}) {
      intent = await logActionStrict({
        staff, action: "coordinates.verify.intent", targetTable: "properties", targetId: id,
        metadata: {lat, lng, attempt, recordId: prepared.binding?.recordId || null},
      });
    },
    async writePublic(binding) {
      const {recordId} = await syncCoordinatesToAirtable({binding, lat, lng});
      if (recordId !== binding.recordId) throw new Error("The public pin receipt is unconfirmed");
      let cache;
      try {cache = await purgePublicCatalogueCache();} catch {cache = {purged: false};}
      return {purged: cache?.purged === true};
    },
    confirmPrivate(saved, {binding, publicCachePending}) {
      return {details: {...saved.details, geo: {...saved.details.geo, uncertain: publicCachePending,
        publicSync: {state: publicCachePending ? "cache_pending" : "synced", recordId: binding.recordId,
          cachePurged: !publicCachePending, at: time}}}};
    },
    async recordCompletion({prepared, attempt, publicCachePending}) {
      await logActionStrict({staff, action: "coordinates.verify", targetTable: "properties", targetId: id,
        metadata: {intent, attempt, lat, lng, public_sync: publicListing ? publicCachePending ? "cache_pending" : "synced" : "not_published"}});
      await recordSystemEvent({
        event: publicListing ? EVENTS.AIRTABLE_SYNC_OK : EVENTS.COORDINATES_VERIFIED,
        subjectTable: "properties", subjectId: id,
        summary: publicListing ? "Airtable confirmed the corrected public pin." : "Position verified on a private listing.",
        detail: {intent, attempt, recordId: prepared.binding?.recordId || null},
      }).catch(() => {});
      if (publicListing) await recordSystemEvent({
        event: publicCachePending ? EVENTS.CACHE_PURGE_FAILED : EVENTS.CACHE_PURGED,
        severity: publicCachePending ? "warning" : "info", subjectTable: "properties", subjectId: id,
        summary: publicCachePending ? "Public catalogue refresh is unconfirmed." : "Public catalogue refresh confirmed.",
        detail: {intent, attempt},
      }).catch(() => {});
    },
    async recordFailure(metadata) {
      if (publicListing) await recordSystemEvent({event: metadata.providerConfirmed ? EVENTS.COORDINATES_VERIFIED : EVENTS.AIRTABLE_SYNC_FAILED, severity: "warning", subjectTable: "properties", subjectId: id,
        summary: "The public pin correction requires staff review before another attempt.", detail: {intent, ...metadata}}).catch(() => {});
      await logActionStrict({staff, action: "coordinates.verify.failed", targetTable: "properties", targetId: id,
        metadata: {intent, ...metadata}});
    },
  });
  const body = result.body;
  return {ok: body.success, message: body.success
    ? body.warning || (publicListing ? "Position verified and the public map updated." : "Position verified on the private listing.")
    : body.error,
    ...(body.reservationPending ? {reservationPending: true, retryable: false} : {}),
    ...(body.warning ? {warning: true} : {})};
}

/**
 * Everything whose position is either missing or only approximate.
 * Sorted worst first: no coordinates at all, then coarse matches.
 */
export async function loadFlaggedCoordinates() {
  const staff = await getCurrentStaff();
  if (!staff) {
    return { rows: [], error: "Not authorised" };
  }
  try {
    assertTier(staff, TIERS.AGENT);
  } catch {
    return { rows: [], error: "Not authorised" };
  }

  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from("properties")
    .select("id, slug, canonical_slug, title, location, coordinates, details, pipeline_status, publication_sync_state, publication_sync_attempt_id, created_at")
    .order("created_at", { ascending: false })
    .limit(300);

  if (error) return { rows: [], error: error.message };

  const rows = (data || [])
    .map((p) => {
      const geo = p.details?.geo || null;
      const point = parsePointToLatLng(p.coordinates);
      const hasPosition = Boolean(point);
      // Three ways a position needs a human: there is none, the geocoder said
      // it was approximate, or it predates confidence scoring entirely and has
      // therefore never been assessed by anyone. The last group is the existing
      // backlog — silently trusting it is how the wrong-city maps happened.
      const uncertain = !hasPosition || Boolean(geo?.uncertain) || !geo || Boolean(p.publication_sync_state || p.publication_sync_attempt_id);
      return { ...p, geo, point, hasPosition, uncertain };
    })
    .filter((p) => p.uncertain)
    .sort((a, b) => Number(a.hasPosition) - Number(b.hasPosition));

  return { rows, error: null };
}
