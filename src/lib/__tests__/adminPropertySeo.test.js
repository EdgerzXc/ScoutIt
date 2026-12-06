import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, PATCH } from "@/app/api/admin/property/route";
import { POST } from "@/app/api/admin/generate-seo/route";
import { updateProperty } from "@/lib/airtable";
import { requireAdmin } from "@/lib/adminGuard";
import { getCmsBundle, invalidateCmsBundle } from "@/lib/cmsCache";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

const ai = vi.hoisted(() => ({create: vi.fn()}));
vi.mock("@anthropic-ai/sdk", () => ({default: class {messages = {create: ai.create};}}));

vi.mock("@/lib/adminGuard", () => ({ requireAdmin: vi.fn() }));
vi.mock("@/lib/airtable", () => ({ updateProperty: vi.fn() }));
vi.mock("@/lib/cmsCache", () => ({ getCmsBundle: vi.fn(), invalidateCmsBundle: vi.fn() }));
vi.mock("@/lib/supabaseAdmin", () => ({ supabaseAdmin: { from: vi.fn(), rpc: vi.fn() } }));

const id = "10000000-0000-4000-8000-000000000001";
const recordId = "recTowerOne";
const slug = "tower-one";
const row = {
  id, title: "Tower One", owner_id: "owner-1", details: { description: "Existing description", district: "BGC" },
  lifecycle_state: "live", pipeline_status: "approved", canonical_slug: slug, slug: "legacy",
  publication_external_record_id: recordId, publication_sync_state: null, publication_sync_attempt_id: null,
  publication_sync_started_at: null, publication_sync_error: null,
};
const providerReceipt = { id: recordId, fields: { Slug: slug, Approved_For_ScoutIt: true } };

function fixture({ current = row, later = current, changed = false, queryError = null, admission = "reserved",
  changeOnAdmission = null, intentFailure = false, completionFailure = false, releaseFailure = false,
  lostSaveReceipt = false, lostReservationReceipt = false, finalizeFailure = false } = {}) {
  let stored = structuredClone(current); let reads = 0; let lease = null;
  const events = []; const calls = [];
  const update = vi.fn(); const filters = vi.fn();
  supabaseAdmin.rpc.mockImplementation(async (name, args) => {
    calls.push([name, args]);
    if (name === "begin_owner_publication") {
      if (changeOnAdmission) Object.assign(stored, changeOnAdmission);
      if (admission !== "reserved") return {data: admission};
      if (lease) return {data: lease.state === "held" ? "reconciliation_required" : "busy"};
      lease = {attempt: args.p_attempt, state: "checking"};
      return {data: "reserved"};
    }
    if (lease?.attempt !== args.p_attempt) return {data: false};
    if (releaseFailure && args.p_action === "release") return {data: false};
    if (args.p_action === "release") lease = null;
    else lease.state = args.p_action === "hold" ? "held" : "writing";
    return {data: true};
  });
  supabaseAdmin.from.mockImplementation(table => {
    const checks = []; let patch; let event;
    const query = {
      select: () => query,
      eq: vi.fn((key, value) => {filters(key, value); checks.push([key, value]); return query;}),
      is: vi.fn((key, value) => {checks.push([key, value]); return query;}),
      update: value => {patch = value; update(value); return query;},
      insert: value => {event = value; return query;},
      single: () => query.maybeSingle(),
      async maybeSingle() {
        if (table === "property_lifecycle_events") {
          events.push(event); calls.push(["audit", event]);
          if ((intentFailure && event.reason.endsWith("_intent")) || (completionFailure && event.reason.endsWith("_complete"))) return {error: {message: "Synthetic audit failure"}};
          return {data: {id: "event-id"}};
        }
        expect(table).toBe("properties");
        if (!patch) {
          reads++;
          if (queryError) return {error: queryError};
          if (reads === 2 && later !== current) stored = structuredClone(later);
        }
        const matches = checks.every(([key, value]) => key === "details" && typeof value === "string"
          ? JSON.stringify(stored?.details) === value : (stored?.[key] ?? null) === (value ?? null));
        if (!stored || !matches || (patch && changed)) return {data: null};
        if (!patch) return {data: structuredClone(stored)};
        if (finalizeFailure && patch.publication_sync_state === null) return {error: {message: "Synthetic finalize failure"}};
        Object.assign(stored, patch);
        if ((lostSaveReceipt && Object.hasOwn(patch, "location")) || (lostReservationReceipt && patch.publication_sync_state === "pending")) return {error: {message: "Synthetic lost receipt"}};
        return {data: structuredClone(stored)};
      },
    };
    return query;
  });
  return {update, filters, events, calls, get stored() {return stored;}, get reads() {return reads;}, mutate(patch) {Object.assign(stored, patch);}};
}

function request(path, method, body) {
  return new Request(`https://www.scoutit.space/api/admin/${path}`, {
    method,
    ...(body ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : {}),
  });
}

const edit = (body) => PATCH(request("property", "PATCH", { id, ...body }));
const generate = (target = recordId) => POST(request("generate-seo", "POST", { id: target }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("AIRTABLE_API_KEY", "fixture-key");
  vi.stubEnv("AIRTABLE_BASE_ID", "fixture-base");
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  requireAdmin.mockResolvedValue({ userId: "staff" });
  updateProperty.mockResolvedValue(providerReceipt);
  getCmsBundle.mockResolvedValue({ properties: [{ id: recordId, slug, title: row.title, location: "BGC", spaceCategory: "commercial" }] });
  invalidateCmsBundle.mockResolvedValue({ sharedCachePurged: true });
  fixture();
});

afterEach(() => vi.unstubAllEnvs());

describe.each([
  ["section edit", () => edit({location: "Makati"})],
  ["generated metadata", () => generate()],
])("%s reservation and audit boundaries", (name, invoke) => {
  it.each(["reconciliation_required", "unknown", null])("refuses account admission %s", async admission => {
    const f = fixture({admission});
    const res = await invoke();
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(f.update).not.toHaveBeenCalled();
    expect(updateProperty).not.toHaveBeenCalled();
    expect(getCmsBundle).not.toHaveBeenCalled();
  });
  it("refuses an owner change during admission before either store changes", async () => {
    const f = fixture({changeOnAdmission: {owner_id: "new-owner"}});
    expect((await invoke()).status).toBe(409);
    expect(f.update).not.toHaveBeenCalled();
    expect(updateProperty).not.toHaveBeenCalled();
  });
  it("requires a strict intent receipt before effects", async () => {
    const f = fixture({intentFailure: true});
    vi.stubEnv("ANTHROPIC_API_KEY", "synthetic-model-key");
    expect((await invoke()).status).toBe(503);
    expect(f.update).not.toHaveBeenCalled();
    expect(updateProperty).not.toHaveBeenCalled();
    expect(ai.create).not.toHaveBeenCalled();
  });
  it("keeps both holds after an unconfirmed provider result and refuses retry", async () => {
    const f = fixture();
    updateProperty.mockRejectedValue(new Error("Synthetic private provider diagnostic must not leak"));
    const res = await invoke(), body = await res.json();
    expect(res.status).toBe(503);
    expect(body).toMatchObject({success: false, reservationPending: true, retryable: false});
    expect(JSON.stringify(body)).not.toContain("diagnostic");
    expect(f.stored.publication_sync_state).toBe("reconciliation_required");
    expect(f.stored.publication_sync_error).toBe("staff_edit_unconfirmed");
    expect(f.events.map(event => event.reason.split("_").at(-1))).toEqual(["intent", "unconfirmed"]);
    expect((await invoke()).status).toBe(409);
    expect(updateProperty).toHaveBeenCalledTimes(1);
  });
  it("acknowledges known public fields while retaining an unconfirmed cache hold", async () => {
    const f = fixture();
    invalidateCmsBundle.mockRejectedValue(new Error("Synthetic cache outage"));
    const res = await invoke();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({success: true, publicCachePending: true, reservationPending: true, retryable: false});
    expect(f.stored.publication_sync_state).toBe("reconciliation_required");
    expect(f.stored.publication_sync_error).toBe("staff_edit_completion_unconfirmed");
  });
  it("keeps a saved receipt if account release is unconfirmed", async () => {
    fixture({releaseFailure: true});
    const res = await invoke();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({success: true, reservationPending: true, retryable: false});
  });
  it("does not report a settled edit after finalization failed", async () => {
    const f = fixture({finalizeFailure: true});
    const res = await invoke();
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({success: false, publicSaved: true, reservationPending: true, retryable: false});
    expect(f.stored.publication_sync_error).toBe("staff_edit_completion_unconfirmed");
  });
  it("does not lose a known save when only the completion audit failed", async () => {
    fixture({completionFailure: true});
    const res = await invoke(), body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({success: true, warning: expect.stringContaining("completion audit")});
  });
  it("requires all staged hold columns before a public edit", async () => {
    const current = {...row}; delete current.publication_sync_started_at;
    const f = fixture({current});
    expect((await invoke()).status).toBe(503);
    expect(f.update).not.toHaveBeenCalled();
    expect(updateProperty).not.toHaveBeenCalled();
  });
  it("runs the guarded writer with ordinary field receipts enabled", async () => {
    const f = fixture();
    expect((await invoke()).status).toBe(200);
    expect(updateProperty).toHaveBeenCalledWith("fixture-key", "fixture-base", slug, expect.any(Object), null, {ordinaryEdit: true});
    expect(f.stored.publication_sync_state).toBeNull();
    expect(f.stored.publication_sync_attempt_id).toBeNull();
    const intent = f.events.find(event => event.reason.endsWith("_intent"));
    expect(intent.actor_id).toBe("staff");
    expect(intent.operation_key).toContain(intent.metadata.attempt);
    if (name === "generated metadata") {
      expect(intent.metadata.fields).toEqual(["seo_title", "seo_description", "seo_json_ld"]);
    }
  });
});

describe("Fresh staff edit and generation context", () => {
  it("merges against the row reread after account admission", async () => {
    const f = fixture({changeOnAdmission: {details: {...row.details, retained: "fresh"}}});
    expect((await edit({details: {district: "CBD"}})).status).toBe(200);
    expect(f.stored.details).toMatchObject({district: "CBD", retained: "fresh"});
  });
  it("does not guess a private save after its acknowledgement is lost", async () => {
    const f = fixture({lostSaveReceipt: true});
    const res = await edit({location: "Makati"});
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({reservationPending: true, retryable: false});
    expect(f.stored.location).toBe("Makati");
    expect(updateProperty).not.toHaveBeenCalled();
  });
  it("does not write public fields after its reservation receipt is lost", async () => {
    const f = fixture({lostReservationReceipt: true});
    expect((await edit({location: "Makati"})).status).toBe(503);
    expect(f.stored.publication_sync_state).toBe("reconciliation_required");
    expect(updateProperty).not.toHaveBeenCalled();
  });
  it("generates only after audit and both reservations, without private listing values", async () => {
    const f = fixture({current: {...row, details: {source: "private-source-marker"}}});
    vi.stubEnv("ANTHROPIC_API_KEY", "synthetic-model-key");
    ai.create.mockImplementation(async payload => {
      expect(f.events.at(-1).reason).toBe("generated_metadata_intent");
      expect(f.stored.publication_sync_state).toBe("pending");
      expect(f.calls.some(([method, args]) => method === "update_owner_publication_attempt" && args.p_stage === "generated_metadata_public")).toBe(true);
      expect(JSON.stringify(payload)).not.toContain("private-source-marker");
      return {content: [{type: "text", text: JSON.stringify({title: "Tower One", description: "Tower One on ScoutIt."})}]};
    });
    const res = await generate();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({generatedBy: "anthropic"});
    expect(ai.create).toHaveBeenCalledTimes(1);
  });
  it("holds generation if a nonparticipating writer changes the row while the model runs", async () => {
    const f = fixture();
    vi.stubEnv("ANTHROPIC_API_KEY", "synthetic-model-key");
    ai.create.mockImplementation(async () => {
      f.mutate({details: {...row.details, changed: true}});
      return {content: [{type: "text", text: JSON.stringify({title: "Tower One", description: "Tower One on ScoutIt."})}]};
    });
    const res = await generate();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({reservationPending: true, retryable: false});
    expect(updateProperty).not.toHaveBeenCalled();
    expect(f.stored.publication_sync_state).toBe("reconciliation_required");
  });
});

describe("Staff section editing", () => {
  it("refuses an edit while the owner account is publishing before either store changes", async () => {
    const {update} = fixture();
    supabaseAdmin.rpc.mockResolvedValue({data: "busy"});
    const res = await edit({location: "Makati"});
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({code: "PUBLICATION_IN_PROGRESS"});
    expect(update).not.toHaveBeenCalled();
    expect(updateProperty).not.toHaveBeenCalled();
  });
  it("requires MFA for reading the private row", async () => {
    requireAdmin.mockResolvedValue({ error: "MFA required", status: 403 });
    const res = await GET(request(`property?id=${id}`, "GET"));
    expect(res.status).toBe(403);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(requireAdmin).toHaveBeenCalledWith(expect.any(Request), expect.objectContaining({ requireAal2: true, minTier: 1 }));
    expect(supabaseAdmin.from).not.toHaveBeenCalled();
  });

  it("merges changed fields on the observed row and sends the exact public record", async () => {
    const { update } = fixture();
    const res = await edit({ location: "Makati", details: { district: "CBD" } });
    expect(res.status).toBe(200);
    expect(requireAdmin).toHaveBeenCalledWith(expect.any(Request), expect.objectContaining({ requireAal2: true, minTier: 2 }));
    expect(update).toHaveBeenCalledWith({ location: "Makati", details: { description: "Existing description", district: "CBD" } });
    expect(supabaseAdmin.rpc).toHaveBeenCalledWith("begin_owner_publication", expect.objectContaining({p_owner: row.owner_id, p_property: id}));
    expect(updateProperty.mock.calls[0][3]).toMatchObject({ airtable_record_id: recordId, expected_current_approval: true, location: "Makati" });
    expect(updateProperty.mock.calls[0][3]).not.toHaveProperty("title");
  });

  it("keeps SEO-only edits in Airtable and excludes unrelated public fields", async () => {
    const { update } = fixture();
    const res = await edit({ seo_title: "T", seo_description: "D", seo_json_ld: "{}" });
    expect(res.status).toBe(200);
    expect(update.mock.calls.every(([patch]) => Object.keys(patch).every(key => key.startsWith("publication_")))).toBe(true);
    expect(updateProperty.mock.calls[0][3]).toEqual({
      airtable_record_id: recordId, expected_current_approval: true, seo_title: "T", seo_description: "D", seo_json_ld: "{}",
    });
  });

  it("rejects a locked title before any write", async () => {
    const { update } = fixture();
    expect((await edit({ title: "Changed title" })).status).toBe(409);
    expect(update).not.toHaveBeenCalled();
    expect(updateProperty).not.toHaveBeenCalled();
  });

  it("keeps legacy rows with a details-only ID out of live mirroring", async () => {
    const { update } = fixture({ current: { ...row, publication_external_record_id: null, details: { airtable_record_id: recordId } } });
    expect((await edit({ location: "Makati" })).status).toBe(409);
    expect(update).not.toHaveBeenCalled();
    expect(updateProperty).not.toHaveBeenCalled();
  });

  it("skips public updates if the private write lost the snapshot comparison", async () => {
    fixture({ changed: true });
    expect((await edit({ location: "Makati" })).status).toBe(409);
    expect(updateProperty).not.toHaveBeenCalled();
  });

  it("reports a saved private change and holds ordinary retry when the public receipt is unconfirmed", async () => {
    updateProperty.mockResolvedValue({ ...providerReceipt, id: "recOther" });
    const res = await edit({ location: "Makati" });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ success: false, privateSaved: true, retryable: false, reservationPending: true });
    expect(invalidateCmsBundle).not.toHaveBeenCalled();
  });

  it("saves ordinary private draft edits without publishing", async () => {
    fixture({ current: { ...row, pipeline_status: "draft", lifecycle_state: "draft", canonical_slug: null } });
    expect((await edit({ location: "Makati" })).status).toBe(200);
    expect(updateProperty).not.toHaveBeenCalled();
  });
});

describe("Generated public metadata", () => {
  it("refuses a busy publication account before reading generation facts or writing metadata", async () => {
    fixture();
    supabaseAdmin.rpc.mockResolvedValue({data: "busy"});
    expect((await generate()).status).toBe(409);
    expect(getCmsBundle).not.toHaveBeenCalled();
    expect(updateProperty).not.toHaveBeenCalled();
  });
  it("requires the publication schema before reading or updating the CMS", async () => {
    fixture({ queryError: { code: "42703" } });
    expect((await generate()).status).toBe(503);
    expect(getCmsBundle).not.toHaveBeenCalled();
    expect(updateProperty).not.toHaveBeenCalled();
  });

  it("produces bounded canonical metadata for the exact verified ID", async () => {
    const { filters } = fixture();
    const res = await generate();
    expect(res.status).toBe(200);
    const result = await res.json();
    expect(result).toMatchObject({ success: true, generatedBy: "listing_facts" });
    expect(requireAdmin).toHaveBeenCalledWith(expect.any(Request), expect.objectContaining({ requireAal2: true, minTier: 2 }));
    expect(filters).toHaveBeenCalledWith("publication_external_record_id", recordId);
    expect(filters).toHaveBeenCalledWith("id", id);
    expect(updateProperty.mock.calls[0][3]).toMatchObject({
      seo_title: "Tower One | ScoutIt", airtable_record_id: recordId, expected_current_approval: true,
    });
    expect(result.seo.jsonLd).toContain(`/property/${slug}`);
  });

  it("does not substitute a same-slug public listing at a different ID", async () => {
    getCmsBundle.mockResolvedValue({ properties: [{ id: "recOther", slug, title: row.title }] });
    expect((await generate()).status).toBe(409);
    expect(updateProperty).not.toHaveBeenCalled();
  });

  it("does not publish metadata when the listing changed after its first lookup", async () => {
    fixture({ later: { ...row, pipeline_status: "archived" } });
    expect((await generate()).status).toBe(409);
    expect(updateProperty).not.toHaveBeenCalled();
  });

  it("does not report success from a receipt with a different canonical slug", async () => {
    updateProperty.mockResolvedValue({ ...providerReceipt, fields: { ...providerReceipt.fields, Slug: "elsewhere" } });
    expect((await generate()).status).toBe(503);
    expect(invalidateCmsBundle).not.toHaveBeenCalled();
  });
});
