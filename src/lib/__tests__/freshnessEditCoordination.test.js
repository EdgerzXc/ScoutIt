import {beforeEach, afterEach, expect, it, vi} from "vitest";
const state = vi.hoisted(() => ({row: null, lease: null, calls: [], writes: [], settings: {}, actor: "owner"}));
const provider = vi.hoisted(() => vi.fn());
const purge = vi.hoisted(() => vi.fn());
const gate = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverAuth", () => ({resolveUserId: vi.fn(async () => state.actor)}));
vi.mock("@/lib/adminGuard", () => ({requireAdmin: gate}));
vi.mock("@/lib/rateLimit", () => ({createRateLimiter: () => () => ({allowed: true})}));
vi.mock("@/lib/clientIp", () => ({clientIp: () => "fixture"}));
vi.mock("@/lib/airtableFreshness", () => ({stampAirtableFreshness: provider}));
vi.mock("@/lib/cmsCache", () => ({getCmsBundle: vi.fn(async () => ({properties: []})), invalidateCmsBundle: purge}));
vi.mock("@/lib/supabaseAdmin", () => ({supabaseAdmin: {
  async rpc(name, args) {
    state.calls.push([name, args]);
    if (name === "begin_owner_publication") {
      if (state.settings.busyOnSecond && state.calls.filter(([name]) => name === "begin_owner_publication").length === 2) return {data: "busy"};
      if (state.settings.changeOnAdmission) Object.assign(state.row, state.settings.changeOnAdmission);
      if (state.settings.admission) return {data: state.settings.admission};
      if (state.lease) return {data: state.lease.state === "held" ? "reconciliation_required" : "busy"};
      state.lease = {attempt: args.p_attempt, state: "checking"}; return {data: "reserved"};
    }
    expect(state.lease?.attempt).toBe(args.p_attempt);
    if (args.p_action === "start") state.lease.state = "writing";
    if (args.p_action === "hold") {expect(state.lease.state).toBe("writing"); state.lease.state = "held";}
    if (args.p_action === "release") {
      if (state.settings.releaseFailure) return {data: false};
      state.lease = null;
    }
    return {data: true};
  },
  from(table) {
    state.calls.push(["table", table]);
    const filters = []; let patch, event, onlyHeld = false;
    const matches = row => row && filters.every(([key, value, op]) => op === "in" ? value.includes(row[key])
      : key === "details" && typeof value === "string" ? JSON.stringify(row.details) === value : (row[key] ?? null) === (value ?? null));
    const query = {
      select() {return query;}, eq(key, value) {filters.push([key, value]); return query;},
      is(key, value) {filters.push([key, value]); return query;}, in(key, value) {filters.push([key, value, "in"]); return query;},
      order() {return query;}, limit() {return query;}, or() {onlyHeld = true; return query;},
      update(value) {patch = value; return query;}, insert(value) {event = value; return query;},
      async maybeSingle() {
        if (table === "property_lifecycle_events") {
          state.calls.push(["intent-audit", event]);
          if (state.settings.intentFailure && event.reason.endsWith("_intent")) return {error: {message: "Synthetic audit outage"}};
          return {data: {id: "fixture-audit"}};
        }
        expect(table).toBe("properties");
        const current = [state.row, ...state.extraRows].find(matches);
        if (!patch) return {data: current ? structuredClone(current) : null};
        state.writes.push({patch: structuredClone(patch), filters});
        if (patch.last_verified_date && state.settings.changeBeforeSave) Object.assign(state.row, state.settings.changeBeforeSave);
        if (!current || !matches(current)) return {data: null};
        if (state.settings.finalizeFailure && patch.publication_sync_state === null) return {error: {message: "Synthetic finalize loss"}};
        Object.assign(current, patch);
        if ((state.settings.lostSave && Object.hasOwn(patch, "last_verified_date")) || (state.settings.lostReservation && patch.publication_sync_state === "pending")) return {error: {message: "Synthetic receipt loss"}};
        return {data: state.settings.wrongDateReceipt && patch.last_verified_date ? {...structuredClone(current), last_verified_date: "2026-09-01T00:00:00.000Z"} : structuredClone(current)};
      },
      async single() {return query.maybeSingle();},
      then(resolve, reject) {
        if (table === "audit_logs") {state.calls.push(["audit", event]); return Promise.resolve({error: null}).then(resolve, reject);}
        expect(table).toBe("properties");
        return Promise.resolve({data: [state.row, ...state.extraRows].filter(matches).filter(row => !onlyHeld || row.publication_sync_state || row.publication_sync_attempt_id).map(row => structuredClone(row)), error: state.settings.queueFailure ? {message: "Synthetic queue outage"} : null}).then(resolve, reject);
      },
    }; return query;
  },
}}));
import {POST as batch} from "@/app/api/dashboard/verify-freshness/route";
import {POST as single, GET as queue} from "@/app/api/property/verify/route";
const id = "30000000-0000-4000-8000-000000000001";
const invoke = (route, propertyId = id) => (route === "batch" ? batch : single)(new Request("http://localhost/api/property/verify", {
  method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(route === "batch" ? {propertyIds: [propertyId]} : {propertyId}),
}));
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv("AIRTABLE_API_KEY", "fixture-key"); vi.stubEnv("AIRTABLE_BASE_ID", "appFixture");
  state.row = {id, owner_id: "owner", title: "Freshness fixture", location: "BGC", slug: "fixture", canonical_slug: "fixture",
    publication_external_record_id: "recFixture", pipeline_status: "approved", lifecycle_state: "live", moderation_status: "approved",
    publication_sync_state: null, publication_sync_attempt_id: null, publication_sync_started_at: null, publication_sync_error: null,
    last_verified_date: "2026-09-01T00:00:00.000Z", details: {retained: "keep"}};
  state.lease = null; state.calls = []; state.writes = []; state.extraRows = []; state.settings = {}; state.actor = "owner";
  gate.mockResolvedValue({userId: "staff", staff: {id: "staff", tier: 2, aal: "aal2"}, tier: 2});
  provider.mockImplementation(async ({recordId}) => {state.calls.push(["provider"]);
    if (state.row.owner_id) expect(state.lease?.state).toBe("writing");
    expect(state.row.publication_sync_state).toBe("pending");
    return state.settings.providerFailure ? {ok: false, reason: "patch_unconfirmed"} : {ok: true, recordId};});
  purge.mockImplementation(async () => ({sharedCachePurged: !state.settings.cacheFailure}));
});
afterEach(() => vi.unstubAllEnvs());

for (const route of ["batch", "single"]) {
  it(`${route}: a busy account refuses freshness before private or public writes`, async () => {
    state.settings.admission = "busy"; const response = await invoke(route);
    expect(response.status).toBe(409); expect(state.writes).toHaveLength(0); expect(provider).not.toHaveBeenCalled();
  });
  it(`${route}: confirmed freshness uses audited account/listing reservations`, async () => {
    const response = await invoke(route); expect(response.status).toBe(200); expect((await response.json()).success).toBe(true);
    expect(state.writes.some(({patch}) => patch.publication_sync_state === "pending")).toBe(true);
    expect(state.row.publication_sync_state).toBe(null); expect(state.lease).toBe(null);
    expect(state.row.details).toEqual({retained: "keep"});
    const intent = state.calls.findIndex(([name, event]) => name === "intent-audit" && event.reason.endsWith("_intent"));
    expect(intent).toBeGreaterThanOrEqual(0); expect(state.calls.findIndex(([name]) => name === "provider")).toBeGreaterThan(intent);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });
  for (const settings of [{providerFailure: true}, {lostSave: true}, {lostReservation: true}, {finalizeFailure: true}]) {
    it(`${route}: uncertain effects retain review holds ${JSON.stringify(settings)}`, async () => {
      state.settings = settings; const response = await invoke(route), body = await response.json();
      expect(response.status).toBeGreaterThanOrEqual(400); expect(body.reservationPending).toBe(true); expect(body.retryable).toBe(false);
      expect(state.row.publication_sync_state).toBe("reconciliation_required"); expect(state.lease.state).toBe("held");
      expect(state.writes.some(({patch}) => patch.last_verified_date === "2026-09-01T00:00:00.000Z")).toBe(false);
      expect((await invoke(route)).status).toBe(409); expect(JSON.stringify(body)).not.toContain("Synthetic");
    });
  }
  it(`${route}: cache uncertainty acknowledges saved dates and retains review`, async () => {
    state.settings.cacheFailure = true; const response = await invoke(route), body = await response.json();
    expect(response.status).toBe(200); expect(body.publicCachePending).toBe(true); expect(body.reservationPending).toBe(true);
    expect(body.retryable).toBe(false); expect(state.lease.state).toBe("held");
  });
  it(`${route}: an ownership change during admission prevents effects`, async () => {
    state.settings.changeOnAdmission = {owner_id: "another-owner"}; expect((await invoke(route)).status).toBe(409);
    expect(state.writes).toHaveLength(0); expect(provider).not.toHaveBeenCalled();
  });
  it(`${route}: failed intent audit prevents effects`, async () => {
    state.settings.intentFailure = true; expect((await invoke(route)).status).toBe(503); expect(state.writes).toHaveLength(0);
  });
  it(`${route}: a private receipt with the wrong date cannot acknowledge freshness`, async () => {
    state.settings.wrongDateReceipt = true; const response = await invoke(route);
    expect(response.status).toBeGreaterThanOrEqual(400); expect((await response.json()).reservationPending).toBe(true);
    expect(provider).not.toHaveBeenCalled(); expect(state.lease.state).toBe("held");
  });
  it(`${route}: private confirmation remains private, but uncertain acknowledgement holds its account`, async () => {
    Object.assign(state.row, {pipeline_status: "draft", lifecycle_state: "draft", canonical_slug: null, publication_external_record_id: null});
    state.settings.lostSave = true; const response = await invoke(route), body = await response.json();
    expect(body.reservationPending).toBe(true); expect(response.status).toBeGreaterThanOrEqual(400); expect(provider).not.toHaveBeenCalled();
  });
  it(`${route}: the private-only branch also refuses a wrong-date receipt`, async () => {
    Object.assign(state.row, {pipeline_status: "draft", lifecycle_state: "draft", canonical_slug: null, publication_external_record_id: null});
    state.settings.wrongDateReceipt = true; const response = await invoke(route);
    expect(response.status).toBeGreaterThanOrEqual(400); expect((await response.json()).retryable).toBe(false);
    expect(provider).not.toHaveBeenCalled(); expect(state.lease.state).toBe("held");
  });
}
it("staff can verify unowned private listings under a listing hold", async () => {
  state.actor = "staff"; Object.assign(state.row, {owner_id: null, pipeline_status: "draft", lifecycle_state: "draft", canonical_slug: null, publication_external_record_id: null});
  state.settings.lostSave = true; const response = await invoke("single"); expect((await response.json()).reservationPending).toBe(true);
  expect(state.row.publication_sync_state).toBe("reconciliation_required"); expect(provider).not.toHaveBeenCalled();
});
it("staff authority is rechecked against the current listing under admission", async () => {
  state.actor = "staff"; gate.mockResolvedValueOnce({userId: "staff", tier: 2}).mockResolvedValue({error: "Staff access denied", status: 403});
  expect((await invoke("single")).status).toBe(403); expect(state.writes).toHaveLength(0);
});
it("the staff freshness queue denies access before private row reads", async () => {
  gate.mockResolvedValue({error: "Staff verification required", status: 403});
  const response = await queue(new Request("http://localhost/api/property/verify"));
  expect(response.status).toBe(403); expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(state.calls).toHaveLength(0);
});
it("the staff queue projects only displayed facts and keeps a recently stamped held listing visible", async () => {
  Object.assign(state.row, {last_verified_date: new Date().toISOString(), publication_sync_state: "reconciliation_required"});
  const response = await queue(new Request("http://localhost/api/property/verify")), body = await response.json();
  expect(response.status).toBe(200); expect(body.rows).toHaveLength(1); expect(body.rows[0].reviewRequired).toBe(true);
  for (const key of ["owner_id", "details", "publication_sync_state", "publication_sync_attempt_id"]) expect(body.rows[0]).not.toHaveProperty(key);
  expect(gate).toHaveBeenCalledWith(expect.any(Request), expect.objectContaining({requireAal2: true, minTier: 1}));
});
it("the staff queue refuses a degraded read instead of reporting an empty queue", async () => {
  state.settings.queueFailure = true; const response = await queue(new Request("http://localhost/api/property/verify"));
  expect(response.status).toBe(503); expect(await response.json()).not.toHaveProperty("rows");
});
it("a batch retains a first uncertain confirmation and refuses the next listing on that held account", async () => {
  const second = {...structuredClone(state.row), id: "30000000-0000-4000-8000-000000000002"}; state.extraRows.push(second);
  state.settings.providerFailure = true;
  const response = await batch(new Request("http://localhost/api/dashboard/verify-freshness", {method: "POST", body: JSON.stringify({propertyIds: [id, second.id]})}));
  expect(await response.json()).toMatchObject({success: false, verifiedCount: 0, unconfirmedCount: 2, reservationPending: true});
  expect(second.last_verified_date).toBe("2026-09-01T00:00:00.000Z"); expect(provider).toHaveBeenCalledTimes(1);
});
it("a partial batch identifies the exact confirmed listing and leaves a busy second listing unconfirmed", async () => {
  const second = {...structuredClone(state.row), id: "30000000-0000-4000-8000-000000000002"}; state.extraRows.push(second);
  state.settings.busyOnSecond = true;
  const response = await batch(new Request("http://localhost/api/dashboard/verify-freshness", {method: "POST", body: JSON.stringify({propertyIds: [id, second.id]})}));
  expect(response.status).toBe(200); expect(await response.json()).toMatchObject({success: true, verifiedCount: 1, verifiedIds: [id], unconfirmedCount: 1});
  expect(second.last_verified_date).toBe("2026-09-01T00:00:00.000Z");
});
