import {afterEach, describe, expect, it, vi} from "vitest";
import {readFileSync} from "node:fs";
import {updateProperty} from "../airtable";
import {ownerEditFailureMessage} from "../ownerEditFeedback";
import {saveOwnerEditorListing} from "../ownerEditorDraft";

afterEach(() => vi.unstubAllGlobals());

it("keeps edit reservations, policy and receipts identical in both applications", () => {
  for (const name of ["propertyEdit.mjs", "propertyEditPolicy.mjs", "publicEditReceipt.mjs"]) {
    expect(readFileSync(`src/lib/${name}`, "utf8")).toBe(readFileSync(`mission-control/src/lib/${name}`, "utf8"));
  }
});

function provider({patchMismatch = false, readbackMismatch = false, approved = true} = {}) {
  const calls = [];
  const fields = {Slug: "fixture", Approved_For_ScoutIt: approved, Title: "Stable title", Location: "Before"};
  const fetch = vi.fn(async (url, options = {}) => {
    const method = options.method || "GET";
    calls.push({method, url, body: options.body && JSON.parse(options.body)});
    if (url.includes("filterByFormula")) return Response.json({records: [{id: "recFixture", fields}]});
    if (method === "PATCH") {
      Object.assign(fields, JSON.parse(options.body).fields);
      return Response.json({id: "recFixture", fields: {...fields, ...(patchMismatch ? {Location: "Ignored edit"} : {})}});
    }
    return Response.json({id: "recFixture", fields: {...fields, ...(readbackMismatch ? {Location: "Concurrent edit"} : {})}});
  });
  vi.stubGlobal("fetch", fetch);
  return {calls, fields};
}
const ordinary = data => updateProperty("fixture-key", "appFixture", "fixture", {airtable_record_id: "recFixture", ...data}, null, {ordinaryEdit: true});

describe("owner ordinary public edit receipts", () => {
  it("confirms the PATCH and independent bound record readback", async () => {
    const fixture = provider();
    await ordinary({location: "After"});
    expect(fixture.calls.map(call => call.method)).toEqual(["GET", "PATCH", "GET"]);
    expect(fixture.calls[2].url).toMatch(/\/recFixture$/);
  });
  it.each([{patchMismatch: true}, {readbackMismatch: true}])("refuses unconfirmed field values %j", async options => {
    provider(options);
    await expect(ordinary({location: "After"})).rejects.toThrow(/confirm/);
  });
  it("refuses a nonpublic record before PATCH", async () => {
    const fixture = provider({approved: false});
    await expect(ordinary({location: "After"})).rejects.toThrow(/public listing/);
    expect(fixture.calls.map(call => call.method)).toEqual(["GET"]);
  });
  it("cannot change visibility, identity, units, freshness or coordinates through ordinary edit mode", async () => {
    const fixture = provider();
    await ordinary({title: "Drift", approved_for_scoutit: false, last_verified_date: "2099-01-01", latitude: 1, longitude: 2,
      details: {units_inventory: [{id: "forged"}]}, location: "After"});
    const fields = fixture.calls[1].body.fields;
    for (const key of ["Title", "Slug", "Approved_For_ScoutIt", "Units_JSON", "Last_Verified_Date", "Latitude", "Longitude"]) expect(fields).not.toHaveProperty(key);
  });
  it("writes and confirms explicit photo clearing", async () => {
    const fixture = provider();
    await ordinary({details: {photos: []}, media_link: "https://example.invalid/old.jpg"});
    expect(fixture.calls[1].body.fields).toMatchObject({Photos: "", Image: ""});
  });
});

describe("owner editor save receipts", () => {
  const dependencies = receipt => ({listingData: {title: "Fixture"}, existingId: "property-1", isEditing: true, isPublishing: true,
    updateListing: vi.fn(async () => receipt), addListing: vi.fn(), publishListing: vi.fn(async () => true)});
  it.each([{ok: true, publicUpdated: true}, {ok: true, publicUpdated: true, reservationPending: true, publicCachePending: true}])("does not republish a confirmed public edit %j", async receipt => {
    const deps = dependencies(receipt);
    expect(await saveOwnerEditorListing(deps)).toMatchObject({ok: true});
    expect(deps.publishListing).not.toHaveBeenCalled();
  });
  it("retains the draft and refuses publication after an unreleased private save", async () => {
    const deps = dependencies({ok: true, publicUpdated: false, reservationPending: true});
    const result = await saveOwnerEditorListing(deps);
    expect(result).toMatchObject({ok: false, propertyId: "property-1", error: {code: "OWNER_EDIT_REVIEW_REQUIRED"}});
    expect(deps.publishListing).not.toHaveBeenCalled();
  });
  it("carries controlled review feedback through the save chain", async () => {
    const error = Object.assign(new Error("Provider secret must not be rendered"), {code: "OWNER_EDIT_REVIEW_REQUIRED"});
    const result = await saveOwnerEditorListing(dependencies({ok: false, error}));
    expect(result.error).toBe(error);
    expect(ownerEditFailureMessage(result.error)).toContain("contact ScoutIt support");
    expect(ownerEditFailureMessage(result.error)).not.toContain("secret");
  });
});
