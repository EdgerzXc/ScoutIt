import {beforeEach, describe, expect, it, vi} from "vitest";
import * as route from "@/app/api/property/claim/route";
import {supabaseAdmin} from "@/lib/supabaseAdmin";
import {findProperty} from "@/lib/propertyLookup";

vi.mock("@/lib/serverAuth", () => ({resolveUserId: vi.fn(async () => "10000000-0000-4000-8000-000000000001")}));
vi.mock("@/lib/supabaseAdmin", () => ({supabaseAdmin: {from: vi.fn(), rpc: vi.fn(), storage: {getBucket: vi.fn(), from: vi.fn()}}}));
vi.mock("@/lib/propertyLookup", () => ({findProperty: vi.fn()}));
vi.mock("@/lib/notifications", () => ({notifyUser: vi.fn()}));
const propertyId = "20000000-0000-4000-8000-000000000001";
const storagePath = `10000000-0000-4000-8000-000000000001/${propertyId}/30000000-0000-4000-8000-000000000001_title.pdf`;

beforeEach(() => {
  vi.clearAllMocks(); route.checkClaimRate.reset();
  findProperty.mockResolvedValue({property: {id: propertyId, title: "Synthetic Tower", owner_id: "prior-owner", pipeline_status: "approved", verified: false}});
  supabaseAdmin.from.mockImplementation(() => {throw new Error("Public claims cannot write ownership or approval state");});
  supabaseAdmin.storage.getBucket.mockResolvedValue({data: {public: false}});
  supabaseAdmin.storage.from.mockReturnValue({info: vi.fn(async () => ({data: {createdAt: new Date().toISOString(), version: "fixture-v1", size: 100, contentType: "application/pdf"}}))});
  supabaseAdmin.rpc.mockResolvedValue({data: {state: "submitted", claimId: "40000000-0000-4000-8000-000000000001", status: "submitted"}});
});

describe("public claim assertions cannot approve ownership", () => {
  it.each([
    ["owner", "MATCHING OWNER NAME"],
    ["authorized_broker", "MATCHING OWNER NAME"],
    ["owner", "ANOTHER OWNER NAME"],
  ])("keeps %s with asserted OCR %s in staff review", async (relationship, registeredOwner) => {
    const response = await route.POST(new Request("http://localhost/api/property/claim", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({propertyId, claimedRelationship: relationship, agreed: true,
        documents: [{documentType: "tct_cct_title", storagePath, malwareScanStatus: "clean"}],
        ocrData: {registeredOwner, titleNumber: "SYNTHETIC-1"}, autoVerified: true, status: "approved"}),
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({status: "submitted", autoVerified: false, routedToStaff: true});
    expect(supabaseAdmin.rpc).toHaveBeenCalledExactlyOnceWith("submit_property_claim", expect.objectContaining({
      p_claimant: "10000000-0000-4000-8000-000000000001", p_property: propertyId,
      p_relationship: relationship, p_documents: [{documentType: "tct_cct_title", storagePath}],
    }));
    expect(supabaseAdmin.from).not.toHaveBeenCalled();
    expect(route).not.toHaveProperty("approvePropertyClaim");
  });
});
