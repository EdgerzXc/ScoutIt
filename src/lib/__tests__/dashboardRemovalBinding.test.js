import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST, checkDeleteRate } from "@/app/api/dashboard/delete/route";

const state = vi.hoisted(() => ({
  property: {},
  update: vi.fn(),
  selectUpdated: vi.fn(),
  audit: vi.fn(),
  unpublish: vi.fn(),
  purge: vi.fn(),
  rpc: vi.fn(),
  reads: 0,
  freshPatch: null,
  reauth: vi.fn(),
  dependencies: {},
  lastPatch: null,
  readbackPatch: null,
}));

vi.mock("@/lib/serverAuth", () => ({ resolveUserId: async () => "owner-1" }));
vi.mock("@/lib/propertyReauthentication", () => ({
  getBearerToken: () => "test-token",
  hasRecentPasswordAuthentication: state.reauth,
}));
vi.mock("@/lib/airtable", () => ({ unpublishBoundProperty: state.unpublish }));
vi.mock("@/lib/cmsCache", () => ({ invalidateCmsBundle: state.purge }));
vi.mock("@/lib/supabaseAdmin", () => ({
  supabaseAdmin: {
    rpc: state.rpc,
    from(table) {
      if (table === "properties") {
        return {
          select: () => {
            const query={eq:()=>query,single:async()=>{const read=state.reads++,patch=typeof state.readbackPatch==='function'?state.readbackPatch(state.property):state.readbackPatch;return {data:{...state.property,...(read?state.freshPatch:null),...(read>1?patch:null)}};}};
            return query;
          },
          update: state.update,
        };
      }
      if (table === "property_lifecycle_events") return { insert: state.audit, upsert: state.audit };
      return { select: () => ({ eq: async () => state.dependencies[table] || ({ data: [] }) }) };
    },
  },
}));

function remove() {
  return POST(new Request("https://scoutit.space/api/dashboard/delete", {
    method: "POST",
    body: JSON.stringify({
      submissionId: "property-1",
      confirmationTitle: "Example",
      confirmPermanentRemoval: true,
    }),
  }));
}

beforeEach(() => {
  vi.resetAllMocks();
  checkDeleteRate.reset();
  vi.stubEnv("AIRTABLE_API_KEY", "test-key");vi.stubEnv("AIRTABLE_BASE_ID", "test-base");
  state.reads=0;state.freshPatch=null;state.readbackPatch=null;
  state.reauth.mockReturnValue(true);state.dependencies={};
  state.rpc.mockImplementation(async name=>({data:name==='begin_owner_publication'?'reserved':true}));
  state.property = {
    id: "property-1",
    owner_id: "owner-1",
    title: "Example",
    pipeline_status: "archived",
    moderation_status: "approved",
    lifecycle_state: "off_market",
    canonical_slug: "example",
    publication_external_record_id: "recBound",
  };
  const filters=[];
  const query = { eq(field,value) {filters.push([field,value]);return query;}, is(field,value) {filters.push([field,value]);return query;},
    select:()=>filters.some(([field,value])=>(state.property[field]??null)!==value)?Promise.resolve({data:[]}):state.selectUpdated() };
  state.lastPatch=null;
  state.update.mockImplementation(patch=>{state.lastPatch=patch;return query;});
  state.selectUpdated.mockResolvedValue({ data: [{ id: "property-1" }] });
  state.audit.mockResolvedValue({});
  state.purge.mockResolvedValue({ sharedCachePurged: true });
});
afterEach(()=>vi.unstubAllEnvs());

describe("retained removal publication binding", () => {
  it('requires recent password confirmation before loading or reserving a listing',async()=>{
    state.reauth.mockReturnValue(false);
    expect((await remove()).status).toBe(428);expect(state.rpc).not.toHaveBeenCalled();expect(state.reads).toBe(0);
  });

  it.each([['busy',409],[null,503]])('does not remove while account admission is %s',async(data,status)=>{
    state.rpc.mockResolvedValueOnce({data});
    const response=await remove();expect(response.status).toBe(status);
    expect(state.unpublish).not.toHaveBeenCalled();expect(state.update).not.toHaveBeenCalled();
  });

  it.each([{owner_id:'other-owner'},{title:'Changed title'},{publication_external_record_id:'recOther'},{publication_sync_state:'pending'}])
  ('rereads the selected listing after admission: %j',async patch=>{
    state.freshPatch=patch;
    expect((await remove()).status).toBe(409);
    expect(state.unpublish).not.toHaveBeenCalled();expect(state.update).not.toHaveBeenCalled();
  });

  it('keeps uncertain provider removal held and does not invite a write retry',async()=>{
    state.unpublish.mockRejectedValue(new Error('Provider acknowledgment missing'));
    const response=await remove();expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({retryable:false,reservationPending:true,reconciliationRequired:true});
    expect(state.update).not.toHaveBeenCalled();
    expect(state.rpc).toHaveBeenCalledWith('update_owner_publication_attempt',expect.objectContaining({p_action:'hold'}));
  });

  it('retains the saved removal while cache confirmation keeps the account held',async()=>{
    state.purge.mockResolvedValue({sharedCachePurged:false});
    const response=await remove();expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({retained:true,publicCachePending:true,reservationPending:true});
    expect(state.rpc).toHaveBeenCalledWith('update_owner_publication_attempt',expect.objectContaining({p_action:'hold'}));
  });

  it.each([{data:[{status:'active'}]}, {data:null,error:{code:'PGRST204'}}])('refuses unresolved dependencies before provider work: %j',async result=>{
    state.dependencies.deals=result;
    expect((await remove()).status).toBe(result.error?503:409);
    expect(state.unpublish).not.toHaveBeenCalled();expect(state.update).not.toHaveBeenCalled();
    expect(state.rpc).toHaveBeenCalledWith('update_owner_publication_attempt',expect.objectContaining({p_action:'release'}));
  });

  it('reports a saved removal separately from an unconfirmed reservation release',async()=>{
    state.rpc.mockImplementation(async(name,args)=>({data:name==='begin_owner_publication'?'reserved':args.p_action!=='release'}));
    const response=await remove();expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({retained:true,reservationPending:true,reconciliationRequired:true});
    expect(state.update).toHaveBeenCalledTimes(1);
  });

  it('holds an uncertain private commit after confirmed public withdrawal',async()=>{
    state.selectUpdated.mockResolvedValue({data:[]});
    const response=await remove();expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({retryable:false,reservationPending:true});
    expect(state.rpc).toHaveBeenCalledWith('update_owner_publication_attempt',expect.objectContaining({p_action:'hold'}));
  });

  it('accepts a saved removal only when readback confirms the exact commit after its acknowledgment is lost',async()=>{
    state.selectUpdated.mockImplementation(async()=>{Object.assign(state.property,state.lastPatch);return {error:{code:'NETWORK_ERROR'}};});
    const response=await remove();expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({retained:true,reservationPending:false});
    expect(state.update).toHaveBeenCalledTimes(1);
    expect(state.audit.mock.calls[0][0].metadata.commit_receipt_recovered).toBe(true);
  });

  it('does not accept a readback receipt for another listing',async()=>{
    state.selectUpdated.mockImplementation(async()=>{Object.assign(state.property,state.lastPatch);return {error:{code:'NETWORK_ERROR'}};});
    state.readbackPatch={id:'different-listing'};
    const response=await remove();expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({reservationPending:true,reconciliationRequired:true});
  });

  it('accepts equivalent PostgreSQL timestamp output without dropping fractional precision',async()=>{
    state.selectUpdated.mockImplementation(async()=>{Object.assign(state.property,state.lastPatch);return {error:{code:'NETWORK_ERROR'}};});
    state.readbackPatch=row=>({permanently_removed_at:row.permanently_removed_at?.replace('Z','+00:00')});
    const response=await remove();expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({retained:true,reservationPending:false});
  });

  it('keeps a readback with different microseconds held',async()=>{
    state.selectUpdated.mockImplementation(async()=>{Object.assign(state.property,state.lastPatch);return {error:{code:'NETWORK_ERROR'}};});
    state.readbackPatch=row=>({permanently_removed_at:row.permanently_removed_at?.replace('Z','001+00:00')});
    const response=await remove();expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({reservationPending:true});
  });

  it.each([{title:'Changed after provider read'},{moderation_status:'staff_suspended'}])('does not overwrite a title or moderation change during takedown: %j',async patch=>{
    state.unpublish.mockImplementation(async()=>{Object.assign(state.property,patch);});
    const response=await remove();expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({reservationPending:true,reconciliationRequired:true});
    expect(state.property.lifecycle_state).toBe('off_market');
  });

  it('rechecks an already removed public record without writing another lifecycle transition',async()=>{
    Object.assign(state.property,{pipeline_status:'permanently_removed',lifecycle_state:'permanently_removed',permanently_removed_at:'2026-12-04T00:00:00Z'});
    const response=await remove();expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({retained:true,idempotent:true,reservationPending:false});
    expect(state.update).not.toHaveBeenCalled();expect(state.unpublish).toHaveBeenCalledTimes(1);
    expect(state.audit.mock.calls[0][0].metadata.dependencies_checked).toBe(false);
  });

  it('retains a confirmed removed state when its public repair cannot be confirmed',async()=>{
    Object.assign(state.property,{pipeline_status:'permanently_removed',lifecycle_state:'permanently_removed',permanently_removed_at:'2026-12-04T00:00:00Z'});
    state.unpublish.mockRejectedValue(new Error('Provider repair unconfirmed'));
    const response=await remove();expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({retained:true,reservationPending:true});
    expect(state.update).not.toHaveBeenCalled();
  });
  it("reconfirms an off-market listing's exact Airtable record before writing and purging", async () => {
    vi.stubEnv("AIRTABLE_API_KEY", "test-key");
    vi.stubEnv("AIRTABLE_BASE_ID", "test-base");
    try {
      const response = await remove();
      expect(response.status).toBe(200);
      expect(state.unpublish).toHaveBeenCalledExactlyOnceWith("test-key", "test-base", { slug: "example", recordId: "recBound" });
      expect(state.unpublish.mock.invocationCallOrder[0]).toBeLessThan(state.update.mock.invocationCallOrder[0]);
      expect(state.purge).toHaveBeenCalledExactlyOnceWith({ withdrawal: true });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("leaves an unbound historical record and the cache alone", async () => {
    delete state.property.publication_external_record_id;
    const response = await remove();
    expect(response.status).toBe(409);
    expect(state.unpublish).not.toHaveBeenCalled();
    expect(state.update).not.toHaveBeenCalled();
    expect(state.purge).not.toHaveBeenCalled();
  });

  it("retains a never-published draft without using a draft slug for an Airtable mutation", async () => {
    Object.assign(state.property, { pipeline_status: "draft", lifecycle_state: "draft", slug: "example" });
    delete state.property.canonical_slug;
    delete state.property.publication_external_record_id;
    const response = await remove();
    expect(response.status).toBe(200);
    expect(state.update).toHaveBeenCalledTimes(1);
    expect(state.unpublish).not.toHaveBeenCalled();
    expect(state.purge).not.toHaveBeenCalled();
  });

  it("retains removed status when lifecycle audit recording fails after the write", async () => {
    state.property.pipeline_status = "draft";
    state.property.lifecycle_state = "draft";
    state.property.canonical_slug = null;
    state.property.publication_external_record_id = null;
    state.audit.mockResolvedValue({ error: "fixture audit unavailable" });
    const response = await remove();
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ retained: true, publicCachePending: false });
    expect(state.update).toHaveBeenCalledTimes(1);
  });
});
