import { updateProperty } from "./airtable";
import { invalidateCmsBundle } from "./cmsCache";
import { getPublicationBinding, isPermanentlyRemoved, isStaffSuspended } from "./propertyLifecycle";
import {sameUnitInventory} from "./unitInventoryReceipt.mjs";

async function purgeAfterUnitsSync() {
  try {
    const purge = await invalidateCmsBundle();
    return purge?.sharedCachePurged !== true;
  } catch (cacheError) {
    console.error("[UNITS SYNC] Catalogue cache purge failed after Airtable write:", cacheError?.message);
    return true;
  }
}

function isPublicUnitInventory(property) {
  return property?.pipeline_status === "approved" &&
    property.lifecycle_state !== "off_market" &&
    !isPermanentlyRemoved(property) && !isStaffSuspended(property);
}

async function mapUnitsForPublicAirtable(serviceClient, units) {
  const operatorIds = [...new Set(units.map((u) => u.operator_id).filter(Boolean))];
  const displayNames = {};
  if (operatorIds.length > 0) {
    const { data: profiles, error: profileError } = await serviceClient
      .from("user_profiles")
      .select("id, display_name, is_profile_public")
      .in("id", operatorIds);
    if (profileError) throw profileError;
    // Units_JSON is PUBLIC. A private profile's name must never reach it —
    // the same gate the property brokers route enforces
    // (is_profile_public === true, affirmative, never a negative check).
    for (const p of profiles || []) {
      if (p.is_profile_public === true) displayNames[p.id] = p.display_name;
    }
  }

  return units.map((u) => ({
    id: u.id,
    name: u.name || "",
    size: u.size_sqm ?? "",
    floor: u.floor || "",
    features: u.features || [],
    photos: u.photos || [],
    image: u.image || "",
    price: u.price ?? "",
    availability_status: u.availability_status || null,
    operator_id: u.operator_id || null,
    operator_display_name: u.operator_id ? displayNames[u.operator_id] || null : null,
    unit_category: u.unit_category || null,
    listing_purpose: u.listing_purpose || null,
    // Unit Master Page rich fields — pass straight through into Units_JSON so
    // the public page (airtable.js parses Units_JSON verbatim) can render them.
    details: u.details || {},
    subdivision_scenarios: u.subdivision_scenarios || [],
  }));
}

export async function loadPublicPropertyUnits(serviceClient, propertyId) {
  if (!serviceClient || !propertyId) return null;
  const query = serviceClient.from("property_units");
  const selected = query?.select?.("*");
  const filtered = selected?.eq?.("property_id", propertyId);
  if (!filtered || typeof filtered.order !== "function") return null;
  const { data: units, error } = await filtered.order("sort_order", { ascending: true });
  if (error) throw error;
  if (!Array.isArray(units) || units.length === 0) return null;
  return mapUnitsForPublicAirtable(serviceClient, units);
}

export async function syncPropertyUnitsToAirtable(serviceClient, property, {reservation, expectedUnits} = {}) {
  if (!isPublicUnitInventory(property)) return null;
  const apiKey = process.env.AIRTABLE_API_KEY;
  const baseId = process.env.AIRTABLE_BASE_ID;
  if (!apiKey || !baseId) throw new Error("Airtable configuration is missing");

  const { data: units, error } = await serviceClient
    .from("property_units")
    .select("*")
    .eq("property_id", property.id)
    .order("sort_order", { ascending: true });
  if (error) throw error;
  if (reservation && !sameUnitInventory(units, expectedUnits)) throw new Error("Reserved inventory changed before public synchronization");

  const airtableUnits = await mapUnitsForPublicAirtable(serviceClient, units);

  const { data: current, error: propertyError } = await serviceClient
    .from("properties")
    .select("*")
    .eq("id", property.id)
    .maybeSingle();
  if (propertyError) throw propertyError;
  if (!isPublicUnitInventory(current)) {
    if (reservation) throw new Error("Reserved listing visibility changed");
    return null;
  }
  const binding = getPublicationBinding(current);
  const sameReservation = reservation && current.id === property.id && current.owner_id === reservation.owner_id &&
    current.publication_sync_state === "pending" && reservation.publication_sync_state === "pending" &&
    typeof reservation.publication_sync_attempt_id === "string" && current.publication_sync_attempt_id === reservation.publication_sync_attempt_id &&
    binding?.slug === reservation.canonical_slug && binding?.recordId === reservation.publication_external_record_id;
  if (!binding || (reservation ? !sameReservation : current.publication_sync_state || current.publication_sync_attempt_id)) {
    throw new Error("Publication identity needs reconciliation");
  }
  await updateProperty(apiKey, baseId, binding.slug, { airtable_record_id: binding.recordId }, airtableUnits, { unitsOnly: true });
  return { publicCachePending: await purgeAfterUnitsSync() };
}
