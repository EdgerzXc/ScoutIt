import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  owned: [],
  changedId: null,
  update: vi.fn(),
  audit: vi.fn(),
  updateError: null,
  auditError: null,
  unpublish: vi.fn(),
  invalidate: vi.fn(),
  rpc: vi.fn(),
  freshPatch: null,
}));

vi.mock("@/lib/serverAuth", () => ({ resolveUserId: async () => "owner-1" }));
vi.mock("@/lib/airtable", () => ({ unpublishBoundProperty: state.unpublish }));
vi.mock("@/lib/cmsCache", () => ({ invalidateCmsBundle: state.invalidate }));
vi.mock("@/lib/supabaseAdmin", () => ({
  supabaseAdmin: {
    rpc: state.rpc,
    from: (table) => table === "property_lifecycle_events"
      ? { upsert: state.audit }
      : {
        select: () => {
          let id;
          const query = {in() {return query;}, eq(field,value) {if(field==='id')id=value;return query;},
            maybeSingle: async () => ({data: {...state.owned.find(row=>row.id===id),...state.freshPatch}, error:null}),
            then: resolve => resolve({data:state.owned,error:null})};
          return query;
        },
        update: (payload) => {
          state.update(payload);
          let id;
          const query = {
            eq(field, value) { if (field === "id") id = value; return query; },
            is() { return query; },
            async select() {
              return { data: state.updateError ? null : id === state.changedId ? [] : [{ id }], error: state.updateError };
            },
          };
          return query;
        },
      },
  },
}));

const prior = { key: process.env.AIRTABLE_API_KEY, base: process.env.AIRTABLE_BASE_ID };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.AIRTABLE_API_KEY = "test-key";
  process.env.AIRTABLE_BASE_ID = "test-base";
  state.owned = [{ id: "property-1", owner_id: "owner-1", pipeline_status: "approved",
    canonical_slug: "live-property", publication_external_record_id: "recBound" }];
  state.changedId = null;
  state.updateError = null;
  state.auditError = null;
  state.audit.mockImplementation(async () => ({ error: state.auditError }));
  state.unpublish.mockResolvedValue({});
  state.invalidate.mockResolvedValue({ sharedCachePurged: true });
  state.rpc.mockImplementation(async name => ({data: name === 'begin_owner_publication' ? 'reserved' : true}));
  state.freshPatch = null;
});

afterEach(() => {
  for (const [key, value] of Object.entries({ AIRTABLE_API_KEY: prior.key, AIRTABLE_BASE_ID: prior.base })) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

async function withdraw(propertyIds = ["property-1"]) {
  const { POST } = await import("@/app/api/dashboard/archive/route");
  const response = await POST(new Request("https://scoutit.space/api/dashboard/archive", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ propertyIds }),
  }));
  return { status: response.status, body: await response.json() };
}

describe("U-042 public withdrawal refresh", () => {
  it("waits for another publication before any provider or private withdrawal", async () => {
    state.rpc.mockResolvedValueOnce({data: 'busy'});
    expect((await withdraw()).status).toBe(409);
    expect(state.unpublish).not.toHaveBeenCalled();expect(state.update).not.toHaveBeenCalled();
  });

  it("fails closed when durable account admission is unavailable", async () => {
    state.rpc.mockResolvedValueOnce({error: {code:'PGRST202'}});
    expect((await withdraw()).status).toBe(503);
    expect(state.unpublish).not.toHaveBeenCalled();expect(state.update).not.toHaveBeenCalled();
  });

  it.each([{owner_id:'other-owner'}, {pipeline_status:'off_market'}, {publication_external_record_id:'recOther'}, {publication_sync_state:'pending'}])
  ("rechecks the listing after account admission: %j", async patch => {
    state.freshPatch=patch;
    expect((await withdraw()).status).toBe(409);
    expect(state.unpublish).not.toHaveBeenCalled();expect(state.update).not.toHaveBeenCalled();
    expect(state.rpc).toHaveBeenCalledWith('update_owner_publication_attempt',expect.objectContaining({p_action:'release'}));
  });

  it("stops a batch after a confirmed withdrawal whose cache refresh needs review", async () => {
    state.owned.push({...state.owned[0],id:'property-2',canonical_slug:'second-property',publication_external_record_id:'recSecond'});
    state.invalidate.mockResolvedValue({sharedCachePurged:false});
    const result=await withdraw(['property-1','property-2']);
    expect(result).toMatchObject({status:503,body:{withdrawnIds:['property-1'],reservationPending:true,retryable:false}});
    expect(state.unpublish).toHaveBeenCalledTimes(1);
  });
  it("reports a completed withdrawal with public visibility unconfirmed if Redis purge fails", async () => {
    state.invalidate.mockRejectedValue(new Error("Redis unavailable"));
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await withdraw();
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ success: true, withdrawnCount: 1, publicCachePending: true, reservationPending: true });
    expect(state.rpc).toHaveBeenCalledWith('update_owner_publication_attempt',expect.objectContaining({p_action:'hold'}));
    expect(state.unpublish).toHaveBeenCalledWith("test-key", "test-base", { slug: "live-property", recordId: "recBound" });
    expect(state.invalidate).toHaveBeenCalledTimes(1);
    errorLog.mockRestore();
  });

  it("purges an unpublished listing even when the lifecycle audit fails", async () => {
    state.auditError = new Error("Audit unavailable");
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await withdraw();
    expect(result.status).toBe(500);
    expect(result.body.error).toContain("audit evidence needs reconciliation");
    expect(result.body.withdrawnIds).toEqual(["property-1"]);
    expect(state.unpublish).toHaveBeenCalledTimes(1);
    expect(state.invalidate).toHaveBeenCalledTimes(1);
    errorLog.mockRestore();
  });

  it("checks the entire batch before touching the catalogue", async () => {
    state.owned.push({ id: "property-2", owner_id: "owner-1", pipeline_status: "approved", canonical_slug: "legacy" });
    const result = await withdraw(["property-1", "property-2"]);
    expect(result).toMatchObject({ status: 409, body: { code: "publication_binding_required", propertyIds: ["property-2"] } });
    expect(state.unpublish).not.toHaveBeenCalled();
    expect(state.update).not.toHaveBeenCalled();
  });

  it("reports and audits only confirmed transfers when a listing changes during the batch", async () => {
    state.owned.push(
      { id: "property-2", owner_id: "owner-1", pipeline_status: "approved", canonical_slug: "changed", publication_external_record_id: "recChanged" },
      { id: "property-3", owner_id: "owner-1", pipeline_status: "approved", canonical_slug: "untouched", publication_external_record_id: "recUntouched" },
    );
    state.changedId = "property-2";
    const result = await withdraw(["property-1", "property-2", "property-3"]);
    expect(result).toMatchObject({ status: 409, body: { withdrawnIds: ["property-1"] } });
    expect(state.unpublish).toHaveBeenCalledTimes(2);
    expect(state.audit.mock.calls[0][0].map((event) => event.property_id)).toEqual(["property-1"]);
    expect(state.invalidate).toHaveBeenCalledTimes(2);
  });
});
