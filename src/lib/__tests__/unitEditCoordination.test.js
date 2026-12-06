import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {state, reset, unitId, request} from "./unitEditCoordinationFixture";
const mirror = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverAuth", async () => ({resolveUserId: async () => (await import("./unitEditCoordinationFixture")).state.actor}));
vi.mock("@supabase/supabase-js", async () => ({createClient: () => service}));
vi.mock("@/lib/supabaseAdmin", async () => ({supabaseAdmin: (await import("./unitEditCoordinationFixture")).service}));
vi.mock("@/lib/unitsSync", () => ({syncPropertyUnitsToAirtable: mirror}));
vi.mock("@/lib/notifications", () => ({notifyAttachedBrokers: vi.fn()}));
import {service} from "./unitEditCoordinationFixture";
import {POST as ownerSave} from "@/app/api/dashboard/units/route";
import {POST as operatorSave} from "@/app/api/dashboard/operator/units/route";
beforeEach(() => {
  reset(); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic-service");
  vi.stubEnv("AIRTABLE_API_KEY", "synthetic-cms"); vi.stubEnv("AIRTABLE_BASE_ID", "appSynthetic");
  mirror.mockReset().mockImplementation(async (_admin, saved, options) => {
    expect(state.lease.state).toBe("writing"); expect(saved.publication_sync_state).toBe("pending");
    expect(options.expectedUnits).toEqual(state.units);
    if (state.settings.providerFailure) throw new Error("Synthetic provider private detail");
    return {publicCachePending: Boolean(state.settings.cacheFailure)};
  });
});
afterEach(() => vi.unstubAllEnvs());
for (const mode of ["owner", "operator"]) describe(mode, () => {
  const save = units => (mode === "owner" ? ownerSave : operatorSave)(request(units));
  beforeEach(() => reset(mode));
  it("refuses a busy parent account before private writes", async () => {
    state.settings.admission = "busy";
    expect((await save()).status).toBe(409); expect(state.writes).toHaveLength(0); expect(mirror).not.toHaveBeenCalled();
    expect(state.calls[0]).toEqual(["begin_owner_publication", expect.objectContaining({p_owner: "owner"})]);
  });
  it("confirms scoped private writes and public inventory under one reservation", async () => {
    const response = await save(), body = await response.json();
    expect(response.status).toBe(200); expect(body.success).toBe(true); expect(body.units[0].name).toBe("Edited");
    expect(state.units[0].details.description).toBe("Fitted"); expect(state.lease).toBe(null);
    expect(state.row.publication_sync_state).toBe(null); expect(state.events[0].reason).toBe(`${mode}_units_intent`);
    expect(JSON.stringify(body)).not.toContain("private_fact"); expect(response.headers.get("cache-control")).toBe("private, no-store");
    const write = state.writes.find(entry => entry.table === "property_units");
    expect(write.filters).toContainEqual(["id", unitId]); expect(write.filters).toContainEqual(["updated_at", "2026-12-01T00:00:00.000Z"]);
  });
  for (const setting of ["lostUpdate", "wrongReceipt", "emptyUpdate", "readbackFailure", "providerFailure", "finalizeFailure"]) {
    it(`${setting} retains a hold and refuses another save`, async () => {
      state.settings[setting] = true; const response = await save(), body = await response.json();
      expect(response.status).toBeGreaterThanOrEqual(400); expect(body.reservationPending).toBe(true); expect(body.retryable).toBe(false);
      expect(state.row.publication_sync_state).toBe("reconciliation_required"); expect(state.lease.state).toBe("held");
      const count = state.writes.length; expect((await save()).status).toBe(409); expect(state.writes).toHaveLength(count);
      expect(JSON.stringify(body)).not.toContain("Synthetic");
    });
  }
  it("cache uncertainty returns saved units with held retry flags", async () => {
    state.settings.cacheFailure = true; const response = await save(), body = await response.json();
    expect(response.status).toBe(200); expect(body).toMatchObject({success: true, publicCachePending: true, reservationPending: true, retryable: false});
    expect(state.lease.state).toBe("held"); expect(body.units[0].name).toBe("Edited");
  });
  it("intent failure prevents effects and releases checking", async () => {
    state.settings.intentFailure = true; expect((await save()).status).toBe(503);
    expect(state.writes).toHaveLength(0); expect(state.lease).toBe(null); expect(mirror).not.toHaveBeenCalled();
  });
  it("transfer during account admission prevents effects", async () => {
    state.settings.changeOnAdmission = {owner_id: "other"}; expect((await save()).status).toBe(409);
    expect(state.writes).toHaveLength(0); expect(state.lease).toBe(null);
  });
  it("changed assignment before writing is held without unit effects", async () => {
    state.settings.changeBeforeWrite = {operator_id: "other"}; const response = await save();
    expect(response.status).toBe(503); expect((await response.json()).reservationPending).toBe(true);
    expect(state.writes.filter(entry => entry.table === "property_units")).toHaveLength(0);
  });
  it("private drafts also reserve the listing and remain private", async () => {
    Object.assign(state.row, {pipeline_status: "draft", lifecycle_state: "draft", canonical_slug: null, publication_external_record_id: null});
    expect((await save()).status).toBe(200); expect(mirror).not.toHaveBeenCalled(); expect(state.lease).toBe(null);
    expect(state.writes.some(entry => entry.patch?.publication_sync_state === "pending")).toBe(true);
  });
  it("lost private draft receipt retains its listing and account", async () => {
    Object.assign(state.row, {pipeline_status: "draft", lifecycle_state: "draft", canonical_slug: null, publication_external_record_id: null});
    state.settings.lostUpdate = true; const response = await save();
    expect((await response.json()).reservationPending).toBe(true); expect(state.lease.state).toBe("held"); expect(mirror).not.toHaveBeenCalled();
  });
});
it("owner inserts bind returned IDs by identity even when receipt order changes", async () => {
  const response = await ownerSave(request([{id: "new-a", name: "A"}, {id: "new-b", name: "B"}]));
  const body = await response.json(); expect(response.status).toBe(200);
  expect(state.units.find(row => row.name === "A").id).toBe(body.insertedIdByTempId["new-a"]);
  expect(state.units.find(row => row.name === "B").id).toBe(body.insertedIdByTempId["new-b"]);
});
for (const setting of ["lostInsert", "lostDelete"]) it(`owner ${setting} retains partial inventory for review`, async () => {
  state.settings[setting] = true;
  const response = await ownerSave(request([{id: "new-a", name: "A"}])); expect(response.status).toBe(503);
  expect((await response.json()).retryable).toBe(false); expect(state.lease.state).toBe("held"); expect(mirror).not.toHaveBeenCalled();
});
it("owner cannot supply another property's UUID as a new unit", async () => {
  expect((await ownerSave(request([{id: "40000000-0000-4000-8000-000000000099"}]))).status).toBe(409);
  expect(state.writes).toHaveLength(0); expect(state.lease).toBe(null);
});
it("operator duplicate IDs refuse before admission", async () => {
  reset("operator"); const response = await operatorSave(request([{id: unitId}, {id: unitId}]));
  expect(response.status).toBe(400); expect(state.calls).toHaveLength(0); expect(state.writes).toHaveLength(0);
});
it("an operator cannot edit while the owner's inventory write is awaiting public confirmation", async () => {
  const delegatedId = "40000000-0000-4000-8000-000000000002";
  state.units.push({...structuredClone(state.units[0]), id: delegatedId, operator_id: "operator", name: "Delegated"});
  let reached, release;
  const reachedPublic = new Promise(resolve => {reached = resolve;});
  const continuePublic = new Promise(resolve => {release = resolve;});
  mirror.mockImplementationOnce(async () => {reached(); await continuePublic; return {publicCachePending: false};});
  const ownerResponse = ownerSave(request());
  await reachedPublic;
  state.actor = "operator";
  const operatorResponse = await operatorSave(request([{id: delegatedId, name: "Concurrent"}]));
  release();
  expect(operatorResponse.status).toBe(409); expect((await ownerResponse).status).toBe(200);
  expect(state.units.find(row => row.id === delegatedId).name).toBe("Delegated");
});
