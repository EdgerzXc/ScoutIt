import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {state, reset, request, unitId, service} from "./unitEditCoordinationFixture";
const mirror = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverAuth", async () => ({resolveUserId: async () => (await import("./unitEditCoordinationFixture")).state.actor}));
vi.mock("@supabase/supabase-js", () => ({createClient: () => service}));
vi.mock("@/lib/supabaseAdmin", async () => ({supabaseAdmin: (await import("./unitEditCoordinationFixture")).service}));
vi.mock("@/lib/unitsSync", () => ({syncPropertyUnitsToAirtable: mirror}));
vi.mock("@/lib/notifications", () => ({notifyAttachedBrokers: vi.fn()}));
import {POST as saveOperator} from "@/app/api/dashboard/operator/units/route";
import {POST as saveOwner} from "@/app/api/dashboard/units/route";
beforeEach(() => {
  reset(); mirror.mockReset().mockResolvedValue({publicCachePending: false});
  for (const [key, value] of Object.entries({SUPABASE_SERVICE_ROLE_KEY: "synthetic", AIRTABLE_API_KEY: "synthetic", AIRTABLE_BASE_ID: "appSynthetic"})) vi.stubEnv(key, value);
});
afterEach(() => vi.unstubAllEnvs());
describe("owner unit assignment boundary", () => {
  it.each([{units: []}, {units: [{id: unitId, name: "Attempted overwrite"}]}])("pins a delegated unit on omission or an owner edit", async ({units}) => {
    state.units[0].operator_id = "operator";
    const response = await saveOwner(request(units)); expect(response.status).toBe(200);
    expect(state.units[0].name).toBe("Suite"); expect(state.units[0].operator_id).toBe("operator");
    expect(state.writes.filter(write => write.table === "property_units")).toHaveLength(0);
  });
  it("does not edit a unit delegated after the owner read", async () => {
    state.settings.emptyUpdate = true; const response = await saveOwner(request());
    expect(response.status).toBe(503); expect((await response.json()).retryable).toBe(false);
    expect(state.writes.find(write => write.table === "property_units").filters).toContainEqual(["operator_id", null]);
    expect(mirror).not.toHaveBeenCalled();
  });
  it("uses the original assignment and version when removing a unit", async () => {
    expect((await saveOwner(request([]))).status).toBe(200);
    const deletion = state.writes.find(write => write.deleting);
    expect(deletion.filters).toContainEqual(["operator_id", null]);
    expect(deletion.filters).toContainEqual(["updated_at", "2026-12-01T00:00:00.000Z"]);
  });
});
describe("delegated unit publication", () => {
  beforeEach(() => reset("operator"));
  it("scopes a sanitized edit to the assignment and reserves the verified public identity", async () => {
    expect((await saveOperator(request())).status).toBe(200);
    const write = state.writes.find(write => write.table === "property_units");
    expect(write.filters).toContainEqual(["operator_id", "operator"]);
    expect(write.patch.details.description).toBe("Fitted");
    expect(mirror).toHaveBeenCalledWith(service, expect.objectContaining({publication_external_record_id: "recFixture"}), expect.any(Object));
  });
  it("refuses a different operator's unit before account admission", async () => {
    state.units[0].operator_id = "other"; expect((await saveOperator(request())).status).toBe(409);
    expect(state.calls).toHaveLength(0); expect(state.writes).toHaveLength(0);
  });
  it("withholds provider details and holds confirmed private changes when the mirror fails", async () => {
    mirror.mockRejectedValueOnce(new Error("Unpublished provider record details"));
    const response = await saveOperator(request()), body = await response.json();
    expect(response.status).toBe(503); expect(body).toMatchObject({privateSaved: true, reservationPending: true, retryable: false});
    expect(JSON.stringify(body)).not.toContain("Unpublished"); expect(state.units[0].name).toBe("Edited");
  });
});
