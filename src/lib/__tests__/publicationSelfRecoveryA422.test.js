import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ownerEditFailureMessage } from "@/lib/ownerEditFeedback";

const mocks = vi.hoisted(() => ({
  userId: "owner-a422",
  readOnly: false,
  adminClient: null,
  fetchPropertyRecordById: vi.fn(),
  findPropertyRecordsByTitleOrSlug: vi.fn(),
  updateProperty: vi.fn(),
  insertProperty: vi.fn(),
  deletePropertyById: vi.fn(),
  invalidateCmsBundle: vi.fn(async () => ({ sharedCachePurged: true })),
  recordHistoricalSlug: vi.fn(async () => {}),
  recordSystemEvent: vi.fn(async () => ({ ok: true })),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getUser: async (token) =>
        token === "valid-token"
          ? { data: { user: { id: mocks.userId } }, error: null }
          : { data: { user: null }, error: { message: "Invalid token" } },
    },
  }),
}));

vi.mock("@/lib/supabaseAdmin", () => ({
  get supabaseAdmin() {
    return mocks.adminClient;
  },
}));

vi.mock("@/lib/featureFlags", () => ({
  isGlobalReadOnly: async () => mocks.readOnly,
}));

vi.mock("@/lib/airtable", () => ({
  fetchPropertyRecordById: mocks.fetchPropertyRecordById,
  findPropertyRecordsByTitleOrSlug: mocks.findPropertyRecordsByTitleOrSlug,
  updateProperty: mocks.updateProperty,
  insertProperty: mocks.insertProperty,
  deletePropertyById: mocks.deletePropertyById,
  isAirtableRecordNotFoundError: (err) => err?.code === "AIRTABLE_RECORD_NOT_FOUND",
  isAirtableAmbiguousRecordError: (err) => err?.code === "AIRTABLE_AMBIGUOUS_RECORD",
  isAirtableRecordConflictError: (err) => err?.code === "AIRTABLE_RECORD_CONFLICT",
}));

vi.mock("@/lib/cmsCache", () => ({ invalidateCmsBundle: mocks.invalidateCmsBundle }));
vi.mock("@/lib/propertyRedirects", () => ({ recordHistoricalSlug: mocks.recordHistoricalSlug }));
vi.mock("@/lib/systemEvents", () => ({ recordSystemEvent: mocks.recordSystemEvent }));
vi.mock("@/lib/serverMonetizationGate", () => ({
  evaluateServerMonetizationGate: async () => ({ isPilotZeroPaywall: false }),
}));

const { POST: publishPOST } = await import("@/app/api/dashboard/publish/route");
const { GET: recoveryGET, POST: recoveryPOST } = await import("@/app/api/dashboard/publication-recovery/route");

const priorEnv = {
  apiKey: process.env.AIRTABLE_API_KEY,
  baseId: process.env.AIRTABLE_BASE_ID,
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
  supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
};

function createHarness(initialListings = [], initialHold = null) {
  const properties = new Map(initialListings.map((row) => [row.id, {
    owner_id: mocks.userId,
    slug: null,
    canonical_slug: null,
    publication_external_record_id: null,
    publication_sync_state: null,
    publication_sync_attempt_id: null,
    details: {},
    ...row,
  }]));
  const holds = new Map();
  if (initialHold) holds.set(initialHold.owner_id, { ...initialHold });
  let failNextPropertyUpdate = false;

  const client = {
    async rpc(name, input) {
      const current = holds.get(input.p_owner);
      if (name === "begin_owner_publication") {
        if (current) {
          const expiredChecking =
            current.kind === "owner" &&
            current.state === "checking" &&
            Date.parse(current.deadline_at) <= Date.now();
          if (!expiredChecking) {
            const held =
              current.state === "reconciliation_required" ||
              (current.state === "writing" && Date.parse(current.deadline_at) <= Date.now());
            return { data: held ? "reconciliation_required" : "busy", error: null };
          }
        }
        holds.set(input.p_owner, {
          owner_id: input.p_owner,
          attempt_id: input.p_attempt,
          property_id: input.p_property,
          swap_property_id: input.p_swap || null,
          state: "checking",
          kind: "owner",
          claim_id: null,
          stage: null,
          external_record_id: null,
          external_slug: null,
          swap_external_record_id: null,
          deadline_at: new Date(Date.now() + 120_000).toISOString(),
          updated_at: new Date().toISOString(),
        });
        return { data: "reserved", error: null };
      }
      if (name === "update_owner_publication_attempt") {
        if (!current || current.attempt_id !== input.p_attempt || current.kind !== "owner") {
          return { data: false, error: null };
        }
        if (input.p_action === "release") {
          holds.delete(input.p_owner);
          return { data: true, error: null };
        }
        holds.set(input.p_owner, {
          ...current,
          state: input.p_action === "hold" ? "reconciliation_required" : "writing",
          stage: input.p_stage || current.stage,
          external_record_id: input.p_record_id || current.external_record_id,
          external_slug: input.p_slug || current.external_slug,
          swap_external_record_id: input.p_swap_record_id || current.swap_external_record_id,
          updated_at: new Date().toISOString(),
        });
        return { data: true, error: null };
      }
      return { data: null, error: { code: "PGRST202" } };
    },
    from(table) {
      if (table === "owner_publication_attempts") {
        return {
          select: () => {
            const preds = [];
            const query = {
              eq: (k, v) => { preds.push((r) => r[k] === v); return query; },
              maybeSingle: async () => ({
                data: [...holds.values()].find((r) => preds.every((p) => p(r))) || null,
                error: null,
              }),
            };
            return query;
          },
          delete: () => {
            const preds = [];
            const execute = async () => {
              const row = [...holds.values()].find((r) => preds.every((p) => p(r)));
              if (!row) return { data: null, error: null };
              holds.delete(row.owner_id);
              return { data: row, error: null };
            };
            const query = {
              eq: (k, v) => { preds.push((r) => r[k] === v); return query; },
              select: () => query,
              maybeSingle: execute,
            };
            return query;
          },
        };
      }
      if (table === "user_profiles") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { subscription_tier: "solar", role: "owner", active_roles: ["owner"] },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "properties") {
        return {
          select: () => {
            const preds = [];
            const run = () => ({
              data: [...properties.values()].filter((r) => preds.every((p) => p(r))).map((r) => ({ ...r })),
              error: null,
            });
            const query = {
              eq: (k, v) => { preds.push((r) => r[k] === v); return query; },
              neq: (k, v) => { preds.push((r) => r[k] !== v); return query; },
              not: (k) => { preds.push((r) => r[k] != null); return query; },
              limit: () => query,
              single: async () => ({ ...run(), data: run().data[0] || null }),
              maybeSingle: async () => ({ ...run(), data: run().data[0] || null }),
              then: (res, rej) => Promise.resolve(run()).then(res, rej),
            };
            return query;
          },
          update: (patch) => {
            const preds = [];
            const apply = async () => {
              const row = [...properties.values()].find((r) => preds.every((p) => p(r)));
              if (!row || failNextPropertyUpdate) {
                failNextPropertyUpdate = false;
                return { data: null, error: { message: "Simulated property update failure" } };
              }
              const next = { ...row, ...patch };
              properties.set(next.id, next);
              return { data: next, error: null };
            };
            const query = {
              eq: (k, v) => { preds.push((r) => r[k] === v); return query; },
              is: (k) => { preds.push((r) => r[k] == null); return query; },
              filter: (k, _op, v) => { preds.push((r) => JSON.stringify(r[k]) === v); return query; },
              select: () => query,
              maybeSingle: apply,
              then: (res, rej) => apply().then(res, rej),
            };
            return query;
          },
        };
      }
      if (["property_slug_history", "property_slug_redirects", "property_units"].includes(table)) {
        const chain = {
          select: () => chain,
          eq: () => chain,
          order: () => chain,
          limit: async () => ({ data: [], error: null }),
          then: (res, rej) => Promise.resolve({ data: [], error: null }).then(res, rej),
        };
        return chain;
      }
      if (table === "property_lifecycle_events") {
        return { upsert: async () => ({ error: null }), insert: async () => ({ error: null }) };
      }
      return {};
    },
  };

  mocks.adminClient = client;
  return {
    properties,
    holds,
    failNextUpdate: () => { failNextPropertyUpdate = true; },
  };
}

function authedRequest(url, method = "POST", body = undefined, ipSuffix = 20) {
  return new Request(url, {
    method,
    headers: {
      Authorization: "Bearer valid-token",
      "x-forwarded-for": `198.51.100.${ipSuffix}`,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

describe("A-422 — owner publication lock self-recovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.userId = "owner-a422";
    mocks.readOnly = false;
    process.env.AIRTABLE_API_KEY = "keyTest";
    process.env.AIRTABLE_BASE_ID = "appTest";
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://placeholder.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "placeholder-anon";
    mocks.deletePropertyById.mockImplementation(async (_k, _b, id) => ({ id, deleted: true }));
    mocks.updateProperty.mockImplementation(async (_k, _b, slug, payload) => ({
      id: payload.airtable_record_id,
      fields: { Slug: slug, Approved_For_ScoutIt: payload.approved_for_scoutit },
    }));
  });

  afterEach(() => {
    for (const [k, envKey] of [
      ["apiKey", "AIRTABLE_API_KEY"],
      ["baseId", "AIRTABLE_BASE_ID"],
      ["supabaseUrl", "NEXT_PUBLIC_SUPABASE_URL"],
      ["supabaseAnonKey", "NEXT_PUBLIC_SUPABASE_ANON_KEY"],
    ]) {
      if (priorEnv[k] === undefined) delete process.env[envKey];
      else process.env[envKey] = priorEnv[k];
    }
  });

  it("recovers from a failed Airtable insert when Airtable has no matching record, then allows clean publish", async () => {
    const { properties, holds } = createHarness([{
      id: "self-rec-1",
      title: "Self Recover Loft",
      location: "BGC, Taguig",
      type: "residential",
      space_category: "residential",
      pipeline_status: "draft",
      lifecycle_state: "draft",
    }]);

    mocks.insertProperty.mockRejectedValueOnce(new Error("Transient Airtable 502"));
    const failed = await publishPOST(
      authedRequest("https://www.scoutit.space/api/dashboard/publish", "POST", {
        submissionId: "self-rec-1",
        listerRelationship: "owner",
        ownerSovereigntyAgreed: true,
      }, 21),
    );
    expect(failed.status).toBe(502);
    expect(holds.get(mocks.userId)?.state).toBe("reconciliation_required");

    const getRes = await recoveryGET(authedRequest("https://www.scoutit.space/api/dashboard/publication-recovery", "GET", undefined, 21));
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("Cache-Control")).toBe("private, no-store");
    expect((await getRes.json()).hold).toMatchObject({
      propertyId: "self-rec-1",
      state: "reconciliation_required",
      canSelfRecover: true,
    });

    mocks.findPropertyRecordsByTitleOrSlug.mockResolvedValueOnce([]);
    const recoverRes = await recoveryPOST(authedRequest("https://www.scoutit.space/api/dashboard/publication-recovery", "POST", undefined, 21));
    expect(recoverRes.status).toBe(200);
    expect(await recoverRes.json()).toMatchObject({ ok: true, recovered: true, action: "verified_no_orphan" });
    expect(holds.size).toBe(0);

    mocks.insertProperty.mockResolvedValueOnce({
      id: "recSelfRecover1",
      fields: { Slug: "self-recover-loft", Approved_For_ScoutIt: false },
    });
    const retryPublish = await publishPOST(
      authedRequest("https://www.scoutit.space/api/dashboard/publish", "POST", {
        submissionId: "self-rec-1",
        listerRelationship: "owner",
        ownerSovereigntyAgreed: true,
      }, 21),
    );
    expect(retryPublish.status).toBe(200);
    expect(properties.get("self-rec-1")).toMatchObject({
      pipeline_status: "approved",
      canonical_slug: "self-recover-loft",
      publication_external_record_id: "recSelfRecover1",
    });
  });

  it("compensates an activated Airtable record when Supabase write-back failed, preventing duplicate records on republish", async () => {
    const { properties, holds, failNextUpdate } = createHarness([{
      id: "self-rec-2",
      title: "Compensate Villa",
      location: "Makati",
      type: "residential",
      space_category: "residential",
      pipeline_status: "draft",
      lifecycle_state: "draft",
    }]);

    mocks.insertProperty.mockResolvedValueOnce({
      id: "recOrphanActivated",
      fields: { Slug: "compensate-villa", Approved_For_ScoutIt: false },
    });
    failNextUpdate();

    const failed = await publishPOST(
      authedRequest("https://www.scoutit.space/api/dashboard/publish", "POST", {
        submissionId: "self-rec-2",
        listerRelationship: "owner",
        ownerSovereigntyAgreed: true,
      }, 22),
    );
    expect(failed.status).toBe(500);
    expect(holds.get(mocks.userId)).toMatchObject({
      state: "reconciliation_required",
      external_record_id: "recOrphanActivated",
    });

    mocks.fetchPropertyRecordById.mockResolvedValueOnce({
      id: "recOrphanActivated",
      fields: { Slug: "compensate-villa", Approved_For_ScoutIt: true },
    });

    const recoverRes = await recoveryPOST(authedRequest("https://www.scoutit.space/api/dashboard/publication-recovery", "POST", undefined, 22));
    expect(recoverRes.status).toBe(200);
    expect(await recoverRes.json()).toMatchObject({ ok: true, action: "compensated_uncommitted_publish" });
    expect(mocks.updateProperty).toHaveBeenLastCalledWith("keyTest", "appTest", "compensate-villa", {
      approved_for_scoutit: false,
      airtable_record_id: "recOrphanActivated",
    });
    expect(mocks.deletePropertyById).toHaveBeenCalledWith("keyTest", "appTest", "recOrphanActivated");

    mocks.insertProperty.mockResolvedValueOnce({
      id: "recCleanPublish2",
      fields: { Slug: "compensate-villa", Approved_For_ScoutIt: false },
    });
    const publishAfter = await publishPOST(
      authedRequest("https://www.scoutit.space/api/dashboard/publish", "POST", {
        submissionId: "self-rec-2",
        listerRelationship: "owner",
        ownerSovereigntyAgreed: true,
      }, 22),
    );
    expect(publishAfter.status).toBe(200);
    expect(properties.get("self-rec-2").canonical_slug).toBe("compensate-villa");
  });

  it("refuses self-recovery for claim holds, live active writes, or unlinked Airtable matches", async () => {
    createHarness(
      [{ id: "claim-prop", title: "Claimed Tower", pipeline_status: "draft" }],
      {
        owner_id: mocks.userId,
        attempt_id: "11111111-1111-4111-8111-111111111111",
        property_id: "claim-prop",
        state: "reconciliation_required",
        kind: "claim",
        claim_id: "22222222-2222-4222-8222-222222222222",
        deadline_at: new Date(Date.now() - 60_000).toISOString(),
        updated_at: new Date().toISOString(),
      },
    );

    const claimRes = await recoveryPOST(authedRequest("https://www.scoutit.space/api/dashboard/publication-recovery", "POST", undefined, 23));
    expect(claimRes.status).toBe(409);
    expect(await claimRes.json()).toMatchObject({ status: "staff_review_required", reason: "claim_hold" });

    const { holds } = createHarness(
      [{ id: "live-write", title: "Live Write", pipeline_status: "draft" }],
      {
        owner_id: mocks.userId,
        attempt_id: "33333333-3333-4333-8333-333333333333",
        property_id: "live-write",
        state: "writing",
        kind: "owner",
        stage: "publish_public",
        deadline_at: new Date(Date.now() + 90_000).toISOString(),
        updated_at: new Date().toISOString(),
      },
    );
    const inProgress = await recoveryPOST(authedRequest("https://www.scoutit.space/api/dashboard/publication-recovery", "POST", undefined, 24));
    expect(inProgress.status).toBe(409);
    expect(await inProgress.json()).toMatchObject({ status: "in_progress" });
    expect(holds.size).toBe(1);

    holds.set(mocks.userId, {
      ...holds.get(mocks.userId),
      state: "reconciliation_required",
      deadline_at: new Date(Date.now() - 10_000).toISOString(),
    });
    mocks.findPropertyRecordsByTitleOrSlug.mockResolvedValueOnce([{ id: "recExisting", fields: { Slug: "live-write" } }]);
    const duplicateGuard = await recoveryPOST(authedRequest("https://www.scoutit.space/api/dashboard/publication-recovery", "POST", undefined, 25));
    expect(duplicateGuard.status).toBe(409);
    expect(await duplicateGuard.json()).toMatchObject({ status: "staff_review_required", reason: "possible_unlinked_record" });
    expect(holds.size).toBe(1);
  });

  it("handles auth, global read-only, Airtable outage, and Retry sync UI wiring", async () => {
    const unauth = await recoveryGET(new Request("https://www.scoutit.space/api/dashboard/publication-recovery"));
    expect(unauth.status).toBe(401);

    mocks.readOnly = true;
    const ro = await recoveryPOST(authedRequest("https://www.scoutit.space/api/dashboard/publication-recovery", "POST", undefined, 26));
    expect(ro.status).toBe(423);
    mocks.readOnly = false;

    createHarness(
      [{ id: "outage-prop", title: "Outage Tower", pipeline_status: "draft" }],
      {
        owner_id: mocks.userId,
        attempt_id: "44444444-4444-4444-8444-444444444444",
        property_id: "outage-prop",
        state: "reconciliation_required",
        kind: "owner",
        stage: "publish_public",
        external_record_id: "recOutage1",
        deadline_at: new Date(Date.now() - 10_000).toISOString(),
        updated_at: new Date().toISOString(),
      },
    );
    mocks.fetchPropertyRecordById.mockRejectedValueOnce(new Error("Airtable 503"));
    const unavailable = await recoveryPOST(authedRequest("https://www.scoutit.space/api/dashboard/publication-recovery", "POST", undefined, 27));
    expect(unavailable.status).toBe(503);

    expect(ownerEditFailureMessage({ code: "PUBLICATION_RECONCILIATION_REQUIRED" })).toContain("Retry sync");
    const ownerModeSrc = readFileSync(join(process.cwd(), "src/components/dashboard/OwnerMode.js"), "utf8");
    expect(ownerModeSrc).toContain("recoverPublicationHold");
    expect(ownerModeSrc).toContain("Retry sync");
  });
});
