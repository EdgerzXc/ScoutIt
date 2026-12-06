import {createHash, randomUUID} from "node:crypto";
import {applyPropertyEdit} from "./propertyEdit.mjs";
import {normalizeLifecycleState} from "./propertyLifecycle";
import {syncPropertyUnitsToAirtable} from "./unitsSync";
import {equalUnitValue as equal, sameUnitInventory, unitEditDigestInput} from "./unitInventoryReceipt.mjs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const conflict = () => ({error: "Unit inventory changed. Reload the units before saving.", status: 409});

async function readUnits(admin, propertyId) {
  const result = await admin.from("property_units").select("*").eq("property_id", propertyId).order("sort_order", {ascending: true});
  if (result.error || !Array.isArray(result.data)) throw new Error("Unit inventory read is unconfirmed");
  return result.data;
}
function matchesPatch(row, patch) {
  return row && Object.entries(patch).every(([field, value]) => field === "updated_at"
    ? Number.isFinite(Date.parse(row[field])) && Date.parse(row[field]) === Date.parse(value)
    : field === "size_sqm" && value != null ? Number(row[field]) === value : equal(row[field], value));
}
function guarded(query, row) {
  query = query.eq("id", row.id).eq("property_id", row.property_id);
  query = row.operator_id == null ? query.is("operator_id", null) : query.eq("operator_id", row.operator_id);
  return row.updated_at == null ? query.is("updated_at", null) : query.eq("updated_at", row.updated_at);
}
function prepareWrites(admin, propertyId, existing, changes, additions = [], removals = []) {
  const desired = new Map(existing.map(row => [row.id, {...row}]));
  for (const {row, patch} of changes) desired.set(row.id, {...row, ...patch});
  for (const row of additions) desired.set(row.id, row);
  for (const row of removals) desired.delete(row.id);
  const intent = {changes: changes.map(({row, patch}) => ({id: row.id, patch})), additions, removedIds: removals.map(row => row.id)};
  return {metadata: {unitIds: changes.map(({row}) => row.id), addedIds: additions.map(row => row.id), removedIds: intent.removedIds,
    digest: createHash("sha256").update(unitEditDigestInput(intent)).digest("hex")},
    async execute() {
      if (!sameUnitInventory(existing, await readUnits(admin, propertyId))) throw new Error("Inventory changed before write");
      const receipts = await Promise.all(changes.map(async ({row, patch}) => {
        try {return await guarded(admin.from("property_units").update(patch), row).select("*").maybeSingle();}
        catch {return {error: true};}
      }));
      if (receipts.some((receipt, index) => receipt.error || !matchesPatch(receipt.data, {id: changes[index].row.id, ...changes[index].patch}))) {
        throw new Error("Unit update receipt is unconfirmed");
      }
      if (additions.length) {
        const receipt = await admin.from("property_units").insert(additions).select("*");
        if (receipt.error || !Array.isArray(receipt.data) || receipt.data.length !== additions.length ||
            new Set(receipt.data.map(row => row.id)).size !== additions.length ||
            additions.some(patch => !matchesPatch(receipt.data.find(row => row.id === patch.id), patch))) {
          throw new Error("Unit insertion receipt is unconfirmed");
        }
      }
      const removed = await Promise.all(removals.map(async row => {
        try {return await guarded(admin.from("property_units").delete(), row).select("id").maybeSingle();}
        catch {return {error: true};}
      }));
      if (removed.some((receipt, index) => receipt.error || receipt.data?.id !== removals[index].id)) throw new Error("Unit deletion receipt is unconfirmed");
      const units = await readUnits(admin, propertyId);
      if (units.length !== desired.size || new Set(units.map(row => row.id)).size !== desired.size ||
          [...desired].some(([id, patch]) => !matchesPatch(units.find(row => row.id === id), patch))) {
        throw new Error("Independent inventory readback is unconfirmed");
      }
      return {units, structuralChange: Boolean(additions.length || removals.length)};
    }};
}

export async function prepareOwnerUnitEdit(admin, property, incoming) {
  const existing = await readUnits(admin, property.id);
  if (existing.some(row => !Object.hasOwn(row, "updated_at"))) return {error: "Unit version metadata is unavailable. Contact ScoutIt support.", status: 503};
  const delegated = new Set(existing.filter(row => row.operator_id).map(row => row.id));
  const owned = existing.filter(row => !row.operator_id), ownedIds = new Set(owned.map(row => row.id));
  const editable = incoming.filter(row => !delegated.has(row.id));
  if (editable.some(row => UUID_RE.test(row.id) && !ownedIds.has(row.id))) return conflict();
  const updated = editable.filter(row => ownedIds.has(row.id));
  const added = editable.filter(row => !ownedIds.has(row.id));
  const retainedIds = new Set(editable.map(row => row.id));
  const removed = owned.filter(row => !retainedIds.has(row.id));
  const now = new Date().toISOString();
  const patchFor = (u, index) => ({name: u.name || "", size_sqm: u.size === "" || u.size === undefined ? null : Number(u.size) || null,
    floor: u.floor != null ? String(u.floor) : "", features: u.features || [], photos: u.photos || [],
    image: u.image || (u.photos || []).find(Boolean) || "", price: u.price != null ? String(u.price) : "",
    availability_status: u.availabilityStatus || "available", details: u.details || {}, subdivision_scenarios: u.subdivisionScenarios || [],
    sort_order: index, updated_at: now, ...(u.unitCategory !== undefined ? {unit_category: u.unitCategory} : {}),
    ...(u.listingPurpose !== undefined ? {listing_purpose: u.listingPurpose} : {})});
  const changes = updated.map((u, index) => ({row: owned.find(row => row.id === u.id), patch: patchFor(u, index)}));
  const insertedIdByTempId = Object.fromEntries(added.map(u => [u.id, randomUUID()]));
  const additions = added.map((u, index) => ({...patchFor(u, updated.length + index), id: insertedIdByTempId[u.id],
    property_id: property.id, operator_id: null, unit_category: u.unitCategory || null, listing_purpose: u.listingPurpose || null}));
  const prepared = prepareWrites(admin, property.id, existing, changes, additions, removed);
  prepared.metadata.insertedIdByTempId = insertedIdByTempId;
  const execute = prepared.execute;
  prepared.execute = async () => ({...await execute(), insertedIdByTempId});
  return prepared;
}

export async function prepareOperatorUnitEdit(admin, property, incoming, actorId) {
  if (!incoming.length) return {error: "No unit changes were supplied.", status: 400};
  const existing = await readUnits(admin, property.id);
  const owned = existing.filter(row => row.operator_id === actorId);
  if (incoming.some(u => !owned.some(row => row.id === u.id))) return conflict();
  if (existing.some(row => !Object.hasOwn(row, "updated_at"))) return {error: "Unit version metadata is unavailable. Contact ScoutIt support.", status: 503};
  const now = new Date().toISOString();
  const changes = incoming.map(u => ({row: owned.find(row => row.id === u.id), patch: {
    name: u.name || "", photos: u.photos || [], image: u.image || (u.photos || []).find(Boolean) || "", updated_at: now,
    ...(u.availabilityStatus ? {availability_status: u.availabilityStatus} : {}),
    ...(u.unitCategory !== undefined ? {unit_category: u.unitCategory} : {}),
    ...(u.listingPurpose !== undefined ? {listing_purpose: u.listingPurpose} : {}),
    ...(u.price !== undefined ? {price: u.price != null ? String(u.price) : ""} : {}),
    ...(u.details !== undefined ? {details: u.details} : {}),
  }}));
  return prepareWrites(admin, property.id, existing, changes);
}

export async function applyUnitInventoryEdit({admin, initial, actorId, mode, incoming}) {
  const operation = `${mode}_units`;
  let before = initial, output;
  const record = async (phase, {current = before, saved = current, prepared, attempt, privateSaved, providerConfirmed, publicCachePending}) => {
    const receipt = await admin.from("property_lifecycle_events").insert({property_id: initial.id, actor_id: actorId,
      from_state: normalizeLifecycleState(current), to_state: normalizeLifecycleState(saved),
      reason: `${operation}_${phase}`, operation_key: `${operation}:${attempt}:${phase}`,
      metadata: {phase, attempt, ...prepared?.metadata, privateSaved, providerConfirmed, publicCachePending},
    }).select("id").single();
    if (receipt.error || !receipt.data?.id) throw new Error("Unit edit audit is unconfirmed");
  };
  const result = await applyPropertyEdit({admin, initial, operation, reasonPrefix: "owner_edit",
    async plan(current, binding) {
      before = current;
      if (!actorId || !["owner", "operator"].includes(mode) || (mode === "owner" && current.owner_id !== actorId)) return {error: "Only the current owner can save this inventory.", status: 403};
      if (new Set(incoming.map(row => row.id)).size !== incoming.length) return {error: "Each unit can appear only once.", status: 400};
      if (binding && (!process.env.AIRTABLE_API_KEY || !process.env.AIRTABLE_BASE_ID)) return {error: "Public inventory confirmation is unavailable while the CMS is unconfigured.", status: 503};
      return mode === "owner" ? prepareOwnerUnitEdit(admin, current, incoming) : prepareOperatorUnitEdit(admin, current, incoming, actorId);
    },
    async writeRelated(_saved, {prepared}) {output = await prepared.execute(); return {confirmed: true};},
    async writePublic(_binding, saved) {
      const mirror = await syncPropertyUnitsToAirtable(admin, saved, {reservation: saved, expectedUnits: output.units});
      if (!mirror) throw new Error("Public inventory synchronization is unconfirmed");
      return {purged: mirror.publicCachePending === false};
    },
    recordIntent: event => record("intent", event), recordCompletion: event => record("complete", event),
    recordFailure: event => record("unconfirmed", event),
  });
  const {property: _privateProperty, ...body} = result.body;
  return {status: result.status, body: {...body, ...(body.success ? {units: output.units, insertedIdByTempId: output.insertedIdByTempId || {}} : {})},
    structuralChange: Boolean(output?.structuralChange)};
}
