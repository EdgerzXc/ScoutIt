import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/admin/approve/route";
import { requireAdmin } from "@/lib/adminGuard";
import { deletePropertyById, insertProperty, updateProperty } from "@/lib/airtable";
import { invalidateCmsBundle } from "@/lib/cmsCache";
import { recordSystemEvent } from "@/lib/systemEvents";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

vi.mock("@/lib/adminGuard", () => ({ requireAdmin: vi.fn() }));
vi.mock("@/lib/airtable", () => ({ deletePropertyById: vi.fn(), insertProperty: vi.fn(), updateProperty: vi.fn() }));
vi.mock("@/lib/cmsCache", () => ({ invalidateCmsBundle: vi.fn() }));
vi.mock("@/lib/systemEvents", () => ({ recordSystemEvent: vi.fn() }));
vi.mock("@/lib/supabaseAdmin", () => ({ supabaseAdmin: { from: vi.fn(), rpc: vi.fn() } }));

const id = "aa000000-0000-4000-8000-000000000001";
const recordId = "recTowerOne";
const slug = "tower-one";
const listing = {
  id, owner_id: "owner-1", pipeline_status: "pending", lifecycle_state: "draft",
  title: "Tower One", slug: "private-draft", canonical_slug: null,
  publication_sync_attempt_id: null, publication_sync_state: null, publication_external_record_id: null,
  last_verified_date: null,
};

const req = () => new Request("https://www.scoutit.space/api/admin/approve", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ submissionId: id }),
});

function fixture({ row = listing, reservedTable, failReservation, failCommit, commitAcknowledgementLost, activeCount = 0, profileError = null } = {}) {
  let current = { ...row };
  const writes = [];
  supabaseAdmin.from.mockImplementation((table) => {
    const builder = (patch) => {
      const filters = [];
      const collect = (key, value) => { filters.push([key, value]); return builderQuery; };
      const builderQuery = {
        select: vi.fn(() => builderQuery),
        eq: vi.fn(collect),
        is: vi.fn(collect),
        neq: vi.fn(() => builderQuery),
        in: vi.fn(() => builderQuery),
        limit: vi.fn(async () => ({ data: table === reservedTable ? [{ old_slug: slug }] : [], error: null })),
        maybeSingle: vi.fn(async () => {
          if (table === "user_profiles") return { data: { role: "owner", subscription_tier: "starry" }, error: profileError };
          if (!patch) return { data: { ...current }, error: null };
          if (filters.some(([key, value]) => (current[key] ?? null) !== value)) return { data: null, error: null };
          if (failReservation && patch.publication_sync_state === "pending") return { data: null, error: null };
          if (failCommit && patch.pipeline_status === "approved") return { data: null, error: null };
          Object.assign(current, patch);
          if (commitAcknowledgementLost && patch.pipeline_status === "approved") {
            return { data: null, error: { code: "NETWORK_ERROR" } };
          }
          return { data: { ...current }, error: null };
        }),
        then: (resolve) => {
          if (!patch) return resolve({ data: table === "properties" ? Array.from({length: activeCount}, (_, n) => ({id: `active-${n}`})) : [], error: null });
          if (filters.every(([key, value]) => current[key] === value)) Object.assign(current, patch);
          resolve({ error: null });
        },
      };
      return builderQuery;
    };
    return {
      select: () => builder(),
      update: (data) => {
        const query = builder(data);
        writes.push({ data, query });
        return query;
      },
    };
  });
  return { writes, current: () => current };
}

describe("Staff approval and canonical publication", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.unstubAllEnvs();
    vi.stubEnv("AIRTABLE_API_KEY", "key-test");
    vi.stubEnv("AIRTABLE_BASE_ID", "base-test");
    requireAdmin.mockResolvedValue({ userId: "staff-1" });
    supabaseAdmin.rpc.mockImplementation(async name => ({data: name === "begin_owner_publication" ? "reserved" : true}));
    invalidateCmsBundle.mockResolvedValue({ sharedCachePurged: true });
    insertProperty.mockResolvedValue({ id: recordId, fields: { Slug: slug } });
    updateProperty.mockResolvedValue({ id: recordId, fields: { Slug: slug, Approved_For_ScoutIt: true } });
    deletePropertyById.mockResolvedValue({ id: recordId, deleted: true });
    fixture();
  });

  it("requires Tier 2 MFA before loading a listing", async () => {
    requireAdmin.mockResolvedValue({ status: 403, error: "MFA required" });
    expect((await POST(req())).status).toBe(403);
    expect(requireAdmin).toHaveBeenCalledWith(expect.any(Request), expect.objectContaining({ minTier: 2, requireAal2: true }));
    expect(supabaseAdmin.from).not.toHaveBeenCalled();
  });

  it("stages privately, activates the exact record and commits the computed address", async () => {
    const { current, writes } = fixture({
      row: { ...listing, details: { seo_title: "Tower One | ScoutIt", seo_description: "A prepared description" } },
    });
    invalidateCmsBundle.mockResolvedValue({ sharedCachePurged: false });
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.json()).toEqual({ success: true, airtableId: recordId, publicCachePending: true, reservationPending: false });
    expect(insertProperty).toHaveBeenCalledWith("key-test", "base-test", expect.objectContaining({
      approved_for_scoutit: false, seo_title: "Tower One | ScoutIt", seo_description: "A prepared description",
    }));
    expect(updateProperty).toHaveBeenCalledWith("key-test", "base-test", slug, {
      airtable_record_id: recordId, approved_for_scoutit: true, expected_current_approval: false,
    });
    expect(writes[0].data).toMatchObject({ publication_sync_state: "pending", publication_sync_attempt_id: expect.any(String) });
    expect(current()).toMatchObject({
      pipeline_status: "approved", lifecycle_state: "live", slug, canonical_slug: slug,
      publication_external_record_id: recordId, publication_sync_state: null, canonical_slug_locked_at: expect.any(String),
    });
    expect(deletePropertyById).not.toHaveBeenCalled();
  });

  it("refuses an at-cap staff approval before property or provider writes", async () => {
    vi.stubEnv("NEXT_PUBLIC_MONETIZATION_PHASE", "production_enforced");
    const { writes } = fixture({ activeCount: 1 });
    const response = await POST(req());
    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe("listing_cap_reached");
    expect(writes).toHaveLength(0);expect(insertProperty).not.toHaveBeenCalled();
    expect(supabaseAdmin.rpc).toHaveBeenCalledWith("update_owner_publication_attempt", expect.objectContaining({p_action: "release"}));
  });

  it("keeps approval private when the allowance profile cannot be verified", async () => {
    const { writes } = fixture({ profileError: {code: "NETWORK_ERROR"} });
    expect((await POST(req())).status).toBe(503);
    expect(writes).toHaveLength(0);expect(insertProperty).not.toHaveBeenCalled();
  });

  it("preserves pilot publication access when the production cap would be reached", async () => {
    vi.stubEnv("NEXT_PUBLIC_MONETIZATION_PHASE", "pilot_zero_paywall");
    fixture({ activeCount: 1 });
    expect((await POST(req())).status).toBe(200);
    expect(insertProperty).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ canonical_slug: "owner-locked-slug" }, 409],
    [{ publication_sync_state: "reconciliation_required" }, 409],
    [{ lifecycle_state: "staff_suspended" }, 409],
    [{ creation_source: "pdf_assisted", pdf_verified: false }, 422],
    [{ pipeline_status: "draft" }, 409],
  ])("keeps ineligible rows private", async (patch, status) => {
    fixture({ row: { ...listing, ...patch } });
    expect((await POST(req())).status).toBe(status);
    expect(insertProperty).not.toHaveBeenCalled();
  });

  it("denies publication before the identity schema exists", async () => {
    const row = { ...listing };
    delete row.publication_external_record_id;
    fixture({ row });
    expect((await POST(req())).status).toBe(503);
    expect(insertProperty).not.toHaveBeenCalled();
  });

  it("does not contact Airtable if another staff request won the reservation", async () => {
    fixture({ failReservation: true });
    expect((await POST(req())).status).toBe(409);
    expect(insertProperty).not.toHaveBeenCalled();
  });

  it.each([[{data: "busy"}, 409], [{error: {code: "PGRST202"}}, 503]])("respects account publication coordination %j", async (result, status) => {
    supabaseAdmin.rpc.mockResolvedValueOnce(result);
    expect((await POST(req())).status).toBe(status);
    expect(insertProperty).not.toHaveBeenCalled();
    expect(updateProperty).not.toHaveBeenCalled();
  });

  it("reports a confirmed publication with an unconfirmed account release", async () => {
    supabaseAdmin.rpc.mockImplementation(async (name, args) => args.p_action === "release"
      ? {error: {code: "FIXTURE_OUTAGE"}} : {data: name === "begin_owner_publication" ? "reserved" : true});
    const response = await POST(req());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({success: true, reservationPending: true});
    expect(supabaseAdmin.rpc).toHaveBeenLastCalledWith("update_owner_publication_attempt", expect.objectContaining({p_action: "hold"}));
  });

  it.each(["properties", "property_slug_redirects", "property_slug_history"])(
    "does not activate when the public address exists in %s", async (table) => {
      fixture({ reservedTable: table });
      expect((await POST(req())).status).toBe(409);
      expect(updateProperty).not.toHaveBeenCalled();
      expect(deletePropertyById).toHaveBeenCalledWith("key-test", "base-test", recordId);
    },
  );

  it("removes the staged record and purges fallback snapshots after a missed private commit", async () => {
    const { current } = fixture({ failCommit: true });
    const res = await POST(req());
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ reconciliationRequired: false });
    expect(current()).toMatchObject({ pipeline_status: "pending", publication_sync_state: null });
    expect(invalidateCmsBundle).toHaveBeenCalledWith({ withdrawal: true });
  });

  it("preserves a confirmed commit if its original acknowledgement was lost", async () => {
    fixture({ commitAcknowledgementLost: true });
    expect((await POST(req())).status).toBe(200);
    expect(deletePropertyById).not.toHaveBeenCalled();
  });

  it("flags a staged record when provider recovery cannot be verified", async () => {
    const { current } = fixture();
    updateProperty.mockResolvedValue({ id: "recOther", fields: { Slug: slug } });
    deletePropertyById.mockResolvedValue({ id: recordId, deleted: false });
    const res = await POST(req());
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ reconciliationRequired: true });
    expect(current()).toMatchObject({ pipeline_status: "pending", publication_sync_state: "reconciliation_required" });
    expect(recordSystemEvent).toHaveBeenCalledWith(expect.objectContaining({ subjectId: id, severity: "error" }));
  });
});
