import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {syncPropertyUnitsToAirtable} from "@/lib/unitsSync";
import {updateProperty} from "@/lib/airtable";

const {purge} = vi.hoisted(() => ({purge: vi.fn()}));
vi.mock("@/lib/cmsCache", () => ({invalidateCmsBundle: purge}));

const property = {id: "p1", pipeline_status: "approved", lifecycle_state: "live",
  canonical_slug: "tower", publication_external_record_id: "recTower"};
const unit = {id: "u1", name: "Suite A", size_sqm: 120, operator_id: null};
const publicUnits = [{id: "u1", name: "Suite A", size: 120, floor: "", features: [],
  photos: [], image: "", price: "", availability_status: null, operator_id: null, operator_display_name: null,
  unit_category: null, listing_purpose: null, details: {}, subdivision_scenarios: []}];
const witness = {id: "recTower", fields: {Slug: "tower", Approved_For_ScoutIt: true,
  Units_JSON: JSON.stringify(publicUnits)}};
const response = data => ({ok: true, json: async () => structuredClone(data)});
function client({profileError = null, units = [unit], current = property} = {}) {
  return {from(table) {
    if (table === "properties") return {select: () => ({eq: () => ({maybeSingle: async () => ({data: current})})})};
    if (table === "property_units") return {select: () => ({eq: () => ({order: async () => ({data: units})})})};
    if (table === "user_profiles") return {select: () => ({in: async () => ({data: [], error: profileError})})};
    throw new Error(`Unexpected table ${table}`);
  }};
}
let fetchMock;
beforeEach(() => {
  vi.stubEnv("AIRTABLE_API_KEY", "synthetic-key");
  vi.stubEnv("AIRTABLE_BASE_ID", "synthetic-base");
  fetchMock = vi.fn(() => {throw new Error("Unexpected external request");});
  vi.stubGlobal("fetch", fetchMock);
  purge.mockReset().mockResolvedValue({sharedCachePurged: true});
});
afterEach(() => {vi.unstubAllGlobals(); vi.unstubAllEnvs();});
function provider({preflight = witness, receipt = witness, readback = witness} = {}) {
  fetchMock.mockResolvedValueOnce(response({records: [preflight]}))
    .mockResolvedValueOnce(response(receipt)).mockResolvedValueOnce(response(readback));
}

describe("public unit inventory confirmation", () => {
  const reserved = {...property, owner_id: "owner", publication_sync_state: "pending", publication_sync_attempt_id: "unit-edit-attempt"};
  it("allows only its own pending reservation with independently confirmed inventory", async () => {
    provider();
    await expect(syncPropertyUnitsToAirtable(client({current: reserved}), reserved,
      {reservation: reserved, expectedUnits: [unit]})).resolves.toEqual({publicCachePending: false});
  });
  it.each([
    {publication_sync_attempt_id: "other-attempt"}, {owner_id: "new-owner"},
    {publication_sync_state: "reconciliation_required"}, {canonical_slug: "different"},
    {publication_external_record_id: "recOther"}, {pipeline_status: "off_market"},
  ])("rejects changed parent reservation %j before provider calls", async change => {
    await expect(syncPropertyUnitsToAirtable(client({current: {...reserved, ...change}}), reserved,
      {reservation: reserved, expectedUnits: [unit]})).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("rejects inventory drift after private confirmation before provider calls", async () => {
    await expect(syncPropertyUnitsToAirtable(client({current: reserved}), reserved,
      {reservation: reserved, expectedUnits: [{...unit, name: "Other"}]})).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("excludes unrelated property fields even when supplied by a caller", async () => {
    provider();
    await updateProperty("synthetic-key", "synthetic-base", "tower", {
      airtable_record_id: "recTower", title: "Changed title", approved_for_scoutit: false,
      last_verified_date: "2026-12-05T00:00:00Z", latitude: 14, longitude: 121,
      details: {photos: ["https://example.test/image.jpg"]},
    }, publicUnits, {unitsOnly: true});
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).fields).toEqual({Units_JSON: JSON.stringify(publicUnits)});
  });
  it.each([
    [{}, publicUnits], [{airtable_record_id: "recTower"}, null],
  ])("refuses invalid unit-only calls before fetching", async (data, units) => {
    await expect(updateProperty("key", "base", "tower", data, units, {unitsOnly: true})).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("writes only Units_JSON and independently reads its bound public record", async () => {
    provider();
    await expect(syncPropertyUnitsToAirtable(client(), property)).resolves.toEqual({publicCachePending: false});
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).fields).toEqual({Units_JSON: JSON.stringify(publicUnits)});
    expect(fetchMock.mock.calls[2]).toEqual([
      "https://api.airtable.com/v0/synthetic-base/PROPERTIES_CMS/recTower",
      {headers: {Authorization: "Bearer synthetic-key"}, cache: "no-store"},
    ]);
    expect(purge).toHaveBeenCalledOnce();
  });
  it.each([false, undefined])("refuses a nonpublic provider record before PATCH (%s)", async approval => {
    provider({preflight: {...witness, fields: {...witness.fields, Approved_For_ScoutIt: approval}}});
    await expect(syncPropertyUnitsToAirtable(client(), property)).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(purge).not.toHaveBeenCalled();
  });
  it.each([
    {...witness, id: "recOther"},
    {...witness, fields: {...witness.fields, Slug: "former-address"}},
    {...witness, fields: {...witness.fields, Units_JSON: "[]"}},
    {...witness, fields: {...witness.fields, Approved_For_ScoutIt: false}},
  ])("rejects an unconfirmed PATCH receipt", async receipt => {
    provider({receipt});
    await expect(syncPropertyUnitsToAirtable(client(), property)).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(purge).not.toHaveBeenCalled();
  });
  it("rejects independent readback that contradicts a successful PATCH", async () => {
    provider({readback: {...witness, fields: {...witness.fields, Units_JSON: "[]"}}});
    await expect(syncPropertyUnitsToAirtable(client(), property)).rejects.toThrow();
    expect(purge).not.toHaveBeenCalled();
  });
  it("rejects a failed independent GET", async () => {
    provider();
    fetchMock.mockReset().mockResolvedValueOnce(response({records: [witness]}))
      .mockResolvedValueOnce(response(witness)).mockResolvedValueOnce({ok: false, status: 503});
    await expect(syncPropertyUnitsToAirtable(client(), property)).rejects.toThrow();
    expect(purge).not.toHaveBeenCalled();
  });
  it("requires explicit cache confirmation", async () => {
    provider();
    purge.mockResolvedValue({});
    await expect(syncPropertyUnitsToAirtable(client(), property)).resolves.toEqual({publicCachePending: true});
  });
  it("does not publish a partial operator-profile read", async () => {
    await expect(syncPropertyUnitsToAirtable(client({profileError: new Error("profile read failed"),
      units: [{...unit, operator_id: "operator1"}]}), property)).rejects.toThrow("profile read failed");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("confirms explicit empty inventory", async () => {
    const empty = {...witness, fields: {...witness.fields, Units_JSON: "[]"}};
    provider({receipt: empty, readback: empty});
    await expect(syncPropertyUnitsToAirtable(client({units: []}), property)).resolves.toEqual({publicCachePending: false});
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).fields).toEqual({Units_JSON: "[]"});
  });
  it.each(["occupied", "coming_soon", "available"])("carries %s inventory to the public unit page", async availability => {
    let saved = witness;
    fetchMock.mockReset().mockImplementation(async (_url, options) => {
      if (options.method === "PATCH") {
        saved = {...witness, fields: {...witness.fields, ...JSON.parse(options.body).fields}};
        return response(saved);
      }
      return response(fetchMock.mock.calls.length === 1 ? {records: [witness]} : saved);
    });
    await syncPropertyUnitsToAirtable(client({units: [{...unit, availability_status: availability}]}), property);
    expect(JSON.parse(JSON.parse(fetchMock.mock.calls[1][1].body).fields.Units_JSON)[0])
      .toMatchObject({availability_status: availability});
  });
});
