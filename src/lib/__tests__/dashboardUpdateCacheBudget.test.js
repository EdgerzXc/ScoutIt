import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  current: null,
  invalidate: vi.fn(),
  updateProperty: vi.fn(),
  updateRow: vi.fn(),
  admission: "reserved",
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {getUser: async () => ({data: {user: {id: state.actor || "owner-1"}}, error: null})},
    async rpc(name, args) {
      state.calls.push([name, args]);
      if (name === "begin_owner_publication") {
        Object.assign(state.current, state.changeOnAdmission);
        return {data: state.admission};
      }
      if (args.p_action === "release" && state.releaseFailure) return {data: false};
      return {data: true};
    },
    from(table) {
      const filters = []; let patch; let event;
      const query = {
        select() {return query;},
        eq(key, value) {filters.push([key, value]); return query;},
        is(key, value) {filters.push([key, value]); return query;},
        update(value) {patch = value; state.updateRow(value); return query;},
        insert(value) {event = value; return query;},
        single() {return query.maybeSingle();},
        async maybeSingle() {
          if (table === "property_lifecycle_events") {
            state.events.push(event);
            return state.intentFailure && event.reason.endsWith("intent") ? {error: {message: "Synthetic audit failure"}} : {data: {id: "event-id"}};
          }
          if (!patch) return {data: structuredClone(state.current)};
          if (Object.hasOwn(patch, "location")) Object.assign(state.current, state.concurrentChange);
          const matches = filters.every(([key, value]) => key === "details" && typeof value === "string"
            ? JSON.stringify(state.current.details) === value : (state.current[key] ?? null) === (value ?? null));
          if (!matches) return {data: null};
          if (state.finalizeFailure && patch.publication_sync_state === null) return {error: {message: "Synthetic completion failure"}};
          Object.assign(state.current, patch, Object.hasOwn(patch, "location") ? state.savedOverride : {});
          if (state.lostSaveReceipt && Object.hasOwn(patch, "location")) return {error: {message: "Synthetic lost receipt"}};
          return {data: structuredClone(state.current)};
        },
      };
      return query;
    },
  }),
}));
vi.mock("@/lib/supabaseAdmin", () => ({ supabaseAdmin: {} }));
vi.mock("@/lib/airtable", () => ({ updateProperty: state.updateProperty }));
vi.mock("@/lib/cmsCache", () => ({ invalidateCmsBundle: state.invalidate }));
vi.mock("@/lib/notifications", () => ({ notifyAttachedBrokers: vi.fn() }));

const prior = {
  url: process.env.NEXT_PUBLIC_SUPABASE_URL,
  anon: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  role: process.env.SUPABASE_SERVICE_ROLE_KEY,
  airtable: process.env.AIRTABLE_API_KEY,
  base: process.env.AIRTABLE_BASE_ID,
};

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service";
  process.env.AIRTABLE_API_KEY = "test-airtable";
  process.env.AIRTABLE_BASE_ID = "test-base";
  state.current = {
    id: "property-1",
    owner_id: "owner-1",
    title: "Original title",
    type: "Commercial",
    location: "Taguig",
    details: {},
    canonical_slug: "original-title",
    publication_external_record_id: "recVerifiedOriginal",
    pipeline_status: "draft", lifecycle_state: "draft", publication_sync_state: null, publication_sync_attempt_id: null,
    publication_sync_started_at: null, publication_sync_error: null, permanently_removed_at: null,
  };
  state.invalidate.mockResolvedValue({ sharedCachePurged: true });
  state.updateProperty.mockResolvedValue({});
  state.savedOverride = {};
  state.concurrentChange = {};
  state.admission = "reserved";
  state.calls = []; state.events = []; state.changeOnAdmission = {}; state.actor = null;
  state.intentFailure = state.releaseFailure = state.finalizeFailure = state.lostSaveReceipt = false;
});

afterEach(() => {
  for (const [key, value] of Object.entries({
    NEXT_PUBLIC_SUPABASE_URL: prior.url,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: prior.anon,
    SUPABASE_SERVICE_ROLE_KEY: prior.role,
    AIRTABLE_API_KEY: prior.airtable,
    AIRTABLE_BASE_ID: prior.base,
  })) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

async function update(data = { location: "Makati" }) {
  const { POST } = await import("@/app/api/dashboard/update/route");
  const response = await POST(new Request("https://scoutit.space/api/dashboard/update", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer test-session" },
    body: JSON.stringify({ submissionId: "property-1", data }),
  }));
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  return { status: response.status, body: await response.json() };
}

describe("U-042 owner edit refresh budget", () => {
  it.each(["reconciliation_required", "unknown", null])("refuses uncertain account admission %s", async admission => {
    state.admission = admission;
    expect((await update()).status).toBeGreaterThanOrEqual(400);
    expect(state.updateRow).not.toHaveBeenCalled();
    expect(state.updateProperty).not.toHaveBeenCalled();
  });
  it("checks ownership again after admission and refuses the former owner's update", async () => {
    state.changeOnAdmission = {owner_id: "new-owner"};
    expect((await update()).status).toBe(409);
    expect(state.updateRow).not.toHaveBeenCalled();
  });
  it("merges details with the fresh row after admission", async () => {
    state.changeOnAdmission = {details: {retained: "fresh"}};
    const result = await update({details: {CM_Rent_Per_Sqm: 900}});
    expect(result.body.changes.details).toEqual({retained: "fresh", CM_Rent_Per_Sqm: 900});
  });
  it("fails a missing audit receipt before private or public effects", async () => {
    state.intentFailure = true;
    expect((await update()).status).toBe(503);
    expect(state.updateRow).not.toHaveBeenCalled();
    expect(state.updateProperty).not.toHaveBeenCalled();
  });
  it("retains both reservations after a provider failure and blocks another attempt", async () => {
    Object.assign(state.current, {pipeline_status: "approved", lifecycle_state: "live"});
    state.updateProperty.mockRejectedValue(new Error("Synthetic provider failure"));
    expect(await update()).toMatchObject({status: 503, body: {success: false, privateSaved: true, retryable: false, reservationPending: true}});
    expect(state.current.publication_sync_error).toBe("owner_edit_unconfirmed");
    expect(state.events.map(event => event.reason)).toEqual(["owner_edit_intent", "owner_edit_unconfirmed"]);
    expect(state.calls.some(([name, args]) => name === "update_owner_publication_attempt" && args.p_action === "hold")).toBe(true);
    state.admission = "reconciliation_required";
    expect((await update()).status).toBe(409);
    expect(state.updateProperty).toHaveBeenCalledTimes(1);
  });
  it("does not call the provider after an unconfirmed private receipt", async () => {
    Object.assign(state.current, {pipeline_status: "approved", lifecycle_state: "live"});
    state.lostSaveReceipt = true;
    expect(await update()).toMatchObject({status: 409, body: {reservationPending: true, retryable: false}});
    expect(state.current.location).toBe("Makati");
    expect(state.updateProperty).not.toHaveBeenCalled();
  });
  it("reports completion uncertainty after both stores confirm the edit", async () => {
    Object.assign(state.current, {pipeline_status: "approved", lifecycle_state: "live"});
    state.finalizeFailure = true;
    expect(await update()).toMatchObject({status: 409, body: {privateSaved: true, publicSaved: true, reservationPending: true}});
    expect(state.current.publication_sync_error).toBe("owner_edit_completion_unconfirmed");
  });
  it("keeps a known private save successful if account release is unconfirmed", async () => {
    state.releaseFailure = true;
    expect(await update()).toMatchObject({status: 200, body: {success: true, publicUpdated: false, reservationPending: true}});
    expect(state.updateProperty).not.toHaveBeenCalled();
  });
  it("refuses a canonical title change before either store changes", async () => {
    Object.assign(state.current, {pipeline_status: "approved", lifecycle_state: "live"});
    expect((await update({title: "Drifted title"})).status).toBe(409);
    expect(state.updateRow).not.toHaveBeenCalled();
    expect(state.updateProperty).not.toHaveBeenCalled();
  });
  it.each([{publication_sync_state: "pending"}, {publication_sync_attempt_id: "other-attempt"}, {pipeline_status: "approved", lifecycle_state: "draft"}])("refuses held or incoherent listings %j", async change => {
    Object.assign(state.current, change);
    expect((await update()).status).toBe(409);
    expect(state.updateRow).not.toHaveBeenCalled();
  });
  it("refuses an edit while the owner account is publishing before either store changes", async () => {
    state.admission = "busy";
    expect(await update()).toMatchObject({status: 409, body: {code: "PUBLICATION_IN_PROGRESS"}});
    expect(state.updateRow).not.toHaveBeenCalled();
    expect(state.updateProperty).not.toHaveBeenCalled();
  });

  it("accepts ordinary details with the installed Zod API and strips the units writer escape", async () => {
    expect(await update({details: {CM_Rent_Per_Sqm: 900, units_inventory: [{id: "forged"}]}})).toMatchObject({status: 200});
    expect(state.updateRow.mock.calls[0][0].details).toEqual({CM_Rent_Per_Sqm: 900});
  });
  it("saves a private draft without spending the next public CMS rebuild", async () => {
    expect(await update()).toMatchObject({ status: 200, body: { success: true, publicCachePending: false } });
    expect(state.updateRow).toHaveBeenCalledTimes(1);
    expect(state.updateProperty).not.toHaveBeenCalled();
    expect(state.invalidate).not.toHaveBeenCalled();
  });

  it("purges the shared catalogue after a live edit", async () => {
    Object.assign(state.current, {pipeline_status: "approved", lifecycle_state: "live"});
    state.current.details.airtable_record_id = "recLegacyUnverified";
    expect(await update()).toMatchObject({ status: 200, body: { success: true, publicCachePending: false } });
    expect(state.updateProperty).toHaveBeenCalledExactlyOnceWith("test-airtable", "test-base", "original-title", expect.objectContaining({
      type: "Commercial", location: "Makati", airtable_record_id: "recVerifiedOriginal",
    }), null, {ordinaryEdit: true});
    expect(state.invalidate).toHaveBeenCalledTimes(1);
  });

  it("holds a live edit with only a legacy binding before either datastore changes", async () => {
    Object.assign(state.current, {pipeline_status: "approved", lifecycle_state: "live"});
    delete state.current.publication_external_record_id;
    state.current.details.airtable_record_id = "recLegacyUnverified";
    expect(await update()).toMatchObject({ status: 409, body: { error: expect.stringContaining("Airtable record") } });
    expect(state.updateRow).not.toHaveBeenCalled();
    expect(state.updateProperty).not.toHaveBeenCalled();
    expect(state.invalidate).not.toHaveBeenCalled();
  });

  it("refuses live edits before a private write when Airtable configuration is unavailable", async () => {
    Object.assign(state.current, {pipeline_status: "approved", lifecycle_state: "live"});
    delete process.env.AIRTABLE_API_KEY;
    expect(await update()).toMatchObject({ status: 503, body: { retryable: true } });
    expect(state.updateRow).not.toHaveBeenCalled();
    expect(state.updateProperty).not.toHaveBeenCalled();
    expect(state.invalidate).not.toHaveBeenCalled();
  });

  it("keeps the completed live edit successful but flags an unconfirmed public refresh", async () => {
    Object.assign(state.current, {pipeline_status: "approved", lifecycle_state: "live"});
    state.invalidate.mockRejectedValue(new Error("Redis unavailable"));
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await update()).toMatchObject({ status: 200, body: { success: true, publicCachePending: true } });
    expect(state.updateProperty).toHaveBeenCalledTimes(1);
    expect(state.updateRow).toHaveBeenCalledTimes(3);
    errorLog.mockRestore();
  });

  it("returns saved editable fields instead of the original request or source and trust columns", async () => {
    state.savedOverride = { location: "Makati City", pdf_source_url: "private-object", pdf_verified: true };
    const result = await update();
    expect(result.status).toBe(200);
    expect(result.body.changes).toEqual({ title: "Original title", type: "Commercial", location: "Makati City" });
  });

  it.each([
    { owner_id: "new-owner" }, { pipeline_status: "off_market" }, { canonical_slug: "staff-reconciled" },
    { publication_external_record_id: "recReconciled" }, { permanently_removed_at: "2026-12-03T00:00:00Z" },
  ])(
    "stops a live update before touching Airtable when the checked row changes: %j",
    async (change) => {
      Object.assign(state.current, {pipeline_status: "approved", lifecycle_state: "live"});
      state.concurrentChange = change;
      expect(await update()).toMatchObject({ status: 409 });
      expect(state.updateProperty).not.toHaveBeenCalled();
      expect(state.invalidate).not.toHaveBeenCalled();
    }
  );
});
