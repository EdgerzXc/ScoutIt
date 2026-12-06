import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {state, reset, request, ids, service} from "./unitDelegationFixture";

const mirror = vi.hoisted(() => vi.fn());
const notifyUser = vi.hoisted(() => vi.fn());
const notifyAttachedBrokers = vi.hoisted(() => vi.fn());

vi.mock("@supabase/supabase-js", async () => ({createClient: () => ({auth: {getUser: async () => ({data: {user: {id: "owner"}}})}})}));
vi.mock("@/lib/serverAuth", async () => ({resolveUserId: async () => (await import("./unitDelegationFixture")).state.actor}));
vi.mock("@/lib/supabaseAdmin", async () => ({supabaseAdmin: (await import("./unitDelegationFixture")).service}));
vi.mock("@/lib/unitsSync", () => ({syncPropertyUnitsToAirtable: mirror}));
vi.mock("@/lib/notifications", () => ({notifyUser, notifyAttachedBrokers}));
vi.mock("@/lib/crmActivity", () => ({logActivity: vi.fn()}));

import {POST, GET} from "@/app/api/dashboard/units/delegate/route";

beforeEach(() => {
  reset();
  mirror.mockReset().mockImplementation(async (_admin, saved, options) => {
    expect(state.lease?.state).toBe("writing");
    expect(saved.publication_sync_state).toBe("pending");
    expect(options.expectedUnits).toEqual(state.property_units);
    if (state.settings.providerFailure) throw new Error("Synthetic provider private detail");
    return {publicCachePending: Boolean(state.settings.cacheFailure)};
  });
  notifyUser.mockReset().mockImplementation(async () => !state.settings.notifyFailure);
  notifyAttachedBrokers.mockReset().mockResolvedValue(true);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://fixture.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "synthetic");
  vi.stubEnv("AIRTABLE_API_KEY", "synthetic-cms");
  vi.stubEnv("AIRTABLE_BASE_ID", "appSynthetic");
});

afterEach(() => vi.unstubAllEnvs());

describe("A-401 unit delegation coordination", () => {
  for (const action of ["accept", "decline"]) {
    it(`${action} refuses a busy parent account before unit or deal effects`, async () => {
      state.settings.admission = "busy";
      const response = await POST(request(action));
      expect(response.status).toBe(409);
      expect(state.writes).toHaveLength(0);
      expect(mirror).not.toHaveBeenCalled();
    });
  }

  it("fails closed when the apply_unit_delegation RPC is not installed", async () => {
    state.settings.rpcMissing = true;
    const response = await POST(request("accept", [ids.unit]));
    const body = await response.json();
    expect(response.status).toBe(503);
    expect(body.success).toBe(false);
    expect(state.writes).toHaveLength(0);
    expect(state.lease).toBeNull();
    expect(mirror).not.toHaveBeenCalled();
  });

  it("commits multi-unit accept atomically under reservation, clones sibling deal, and strips private parent fields", async () => {
    const response = await POST(request("accept", [ids.unit, ids.second]));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({success: true, status: "accepted", delegatedUnitIds: [ids.unit, ids.second]});
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(JSON.stringify(body)).not.toContain("private_fact");
    expect(state.lease).toBeNull();
    expect(state.properties[0].publication_sync_state).toBeNull();
    expect(state.property_units.every(row => row.operator_id === "operator")).toBe(true);
    expect(state.deals).toHaveLength(2);
    expect(state.deals[0]).toMatchObject({id: ids.deal, status: "accepted", unit_id: ids.unit});
    expect(state.deals[1]).toMatchObject({property_id: ids.property, buyer_id: "operator", status: "accepted", unit_id: ids.second});
    expect(mirror).toHaveBeenCalledWith(service, expect.objectContaining({publication_external_record_id: "recFixture"}), expect.any(Object));
    expect(notifyUser).toHaveBeenCalledTimes(1);
    expect(notifyAttachedBrokers).toHaveBeenCalledTimes(1);
  });

  it("decline updates only the deal, skips Airtable mirror, and releases holds", async () => {
    const response = await POST(request("decline", []));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({success: true, status: "declined", delegatedUnitIds: []});
    expect(state.deals[0].status).toBe("declined");
    expect(state.property_units.every(row => row.operator_id === null)).toBe(true);
    expect(mirror).not.toHaveBeenCalled();
    expect(state.lease).toBeNull();
    expect(notifyAttachedBrokers).not.toHaveBeenCalled();
  });

  it("private draft accept reserves the listing and skips Airtable mirror", async () => {
    Object.assign(state.properties[0], {
      pipeline_status: "draft",
      lifecycle_state: "draft",
      canonical_slug: null,
      publication_external_record_id: null,
    });
    const response = await POST(request("accept", [ids.unit]));
    expect(response.status).toBe(200);
    expect(mirror).not.toHaveBeenCalled();
    expect(state.lease).toBeNull();
    expect(state.writes.some(entry => entry.patch?.publication_sync_state === "pending")).toBe(true);
  });

  for (const setting of ["rpcFailure", "readbackMismatch", "siblingMismatch", "inventoryReceiptMismatch", "providerFailure", "finalizeFailure"]) {
    it(`${setting} retains listing and account holds and refuses retry`, async () => {
      state.settings[setting] = true;
      const response = await POST(request("accept", [ids.unit, ids.second]));
      const body = await response.json();
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(body.reservationPending).toBe(true);
      expect(body.retryable).toBe(false);
      expect(state.properties[0].publication_sync_state).toBe("reconciliation_required");
      expect(state.lease?.state).toBe("held");
      expect(JSON.stringify(body)).not.toContain("Synthetic");

      const writesBeforeRetry = state.writes.length;
      const retry = await POST(request("accept", [ids.unit, ids.second]));
      expect(retry.status).toBe(409);
      expect(state.writes).toHaveLength(writesBeforeRetry);
    });
  }

  it("cache uncertainty keeps confirmed delegation and returns held retry flags", async () => {
    state.settings.cacheFailure = true;
    const response = await POST(request("accept", [ids.unit]));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({success: true, publicCachePending: true, reservationPending: true, retryable: false});
    expect(state.lease?.state).toBe("held");
    expect(state.property_units[0].operator_id).toBe("operator");
  });

  it("preserves confirmed delegation with a warning when applicant notification fails", async () => {
    state.settings.notifyFailure = true;
    const response = await POST(request("accept", [ids.unit]));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.warning).toContain("notification could not be confirmed");
  });

  it("GET withholds private applicant name and account ID before acceptance, and surfaces reviewRequired when held", async () => {
    state.properties[0].publication_sync_state = "reconciliation_required";
    const response = await GET(new Request(`http://localhost/api/dashboard/units/delegate?propertyId=${ids.property}`, {
      headers: {Authorization: "Bearer synthetic-token"},
    }));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.reviewRequired).toBe(true);
    expect(body.requests).toHaveLength(1);
    expect(JSON.stringify(body)).not.toContain("Private operator name");
    expect(body.requests[0].operatorId).toBeFalsy();
  });

  it("GET reveals public non-anonymous applicant identity", async () => {
    state.user_profiles[0].is_profile_public = true;
    state.user_profiles[0].display_name = "Public Operator Co";
    const response = await GET(new Request(`http://localhost/api/dashboard/units/delegate?propertyId=${ids.property}`, {
      headers: {Authorization: "Bearer synthetic-token"},
    }));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.requests[0]).toMatchObject({operatorId: "operator", operatorDisplayName: "Public Operator Co"});
  });
});
