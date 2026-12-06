import {beforeEach, describe, expect, it, vi} from "vitest";
import {GET, POST, checkClaimRate} from "@/app/api/property/claim/route";
import {POST as upload, checkClaimUploadRate} from "@/app/api/property/claim/upload/route";
import {supabaseAdmin} from "@/lib/supabaseAdmin";
import {findProperty} from "@/lib/propertyLookup";
import {notifyUser} from "@/lib/notifications";

vi.mock("@/lib/serverAuth", () => ({resolveUserId: vi.fn(async () => "10000000-0000-4000-8000-000000000001")}));
vi.mock("@/lib/supabaseAdmin", () => ({supabaseAdmin: {from: vi.fn(), rpc: vi.fn(), storage: {getBucket: vi.fn(), from: vi.fn()}}}));
vi.mock("@/lib/propertyLookup", () => ({findProperty: vi.fn()}));
vi.mock("@/lib/notifications", () => ({notifyUser: vi.fn()}));
const propertyId = "20000000-0000-4000-8000-000000000001";
const property = {id: propertyId, slug: "synthetic-tower", title: "Synthetic Tower", owner_id: "prior-owner", pipeline_status: "approved", verified: false};
let objects;

beforeEach(() => {
  vi.clearAllMocks(); checkClaimRate.reset(); checkClaimUploadRate.reset(); objects = new Map();
  findProperty.mockResolvedValue({property});
  supabaseAdmin.storage.getBucket.mockResolvedValue({data: {public: false}});
  supabaseAdmin.storage.from.mockReturnValue({
    upload: vi.fn(async (path, bytes, options) => {
      expect(options.upsert).toBe(false);
      objects.set(path, {size: bytes.length, contentType: options.contentType, createdAt: new Date().toISOString(), version: "fixture-v1"});
      return {data: {path}};
    }),
    info: vi.fn(async path => ({data: objects.get(path) || null})),
  });
  const query = {select: vi.fn(() => query), eq: vi.fn(() => query), in: vi.fn(() => query), order: vi.fn(() => query), limit: vi.fn(() => query), maybeSingle: vi.fn(async () => ({data: null})), then: resolve => resolve({data: []})};
  supabaseAdmin.from.mockReturnValue(query);
  supabaseAdmin.rpc.mockResolvedValue({data: {state: "submitted", claimId: "40000000-0000-4000-8000-000000000001", status: "submitted", title: property.title, ownerId: property.owner_id}});
});
const submit = documents => POST(new Request("http://localhost/api/property/claim", {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({propertyId: property.slug, claimedRelationship: "owner", agreed: true, documents})}));

async function uploadDocuments() {
  const documents = [];
  for (const [name, documentType, bytes] of [
    ["title.pdf", "tct_cct_title", Buffer.from("%PDF-1.7 Synthetic title")],
    ["identity.jpg", "gov_id", Buffer.from([255,216,255,224,0,16,74,70,73,70,0,1])],
  ]) {
    const response = await upload({headers: new Headers(), formData: async () => new Map([["propertyId", property.slug], ["documentType", documentType], ["file", new File([bytes], name)]])});
    expect(response.status).toBe(200);
    documents.push(await response.json());
  }
  return documents;
}

describe("claim journey with synthetic Storage and RPC receipts", () => {
  it("discovers, uploads two files and submits only their checked references for staff review", async () => {
    expect(await (await GET(new Request(`http://localhost/api/property/claim?propertyId=${property.slug}`))).json()).toMatchObject({claimable: true, signedIn: true, myClaim: null});
    const documents = await uploadDocuments();
    const response = await submit(documents);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({status: "submitted", autoVerified: false, routedToStaff: true});
    expect(supabaseAdmin.rpc).toHaveBeenCalledExactlyOnceWith("submit_property_claim", expect.objectContaining({p_property: propertyId,
      p_documents: documents.map(({storagePath, documentType}) => ({storagePath, documentType}))}));
    expect(notifyUser).toHaveBeenCalledTimes(2);
    expect(property.owner_id).toBe("prior-owner");
  });
  it("refuses an uploaded file removed before submission without calling the transaction or notifications", async () => {
    const documents = await uploadDocuments(); objects.delete(documents[1].storagePath);
    const response = await submit(documents);
    expect(response.status).toBe(422);
    expect(supabaseAdmin.rpc).not.toHaveBeenCalled(); expect(notifyUser).not.toHaveBeenCalled();
  });
  it("does not notify or claim success after an unconfirmed transaction", async () => {
    const documents = await uploadDocuments(); supabaseAdmin.rpc.mockResolvedValue({error: {code: "PGRST202"}});
    expect((await submit(documents)).status).toBe(503); expect(notifyUser).not.toHaveBeenCalled();
  });
});
