import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/dashboard/publish/route";

const mocks = vi.hoisted(() => ({
  userId: "owner-saga-1",
  from: vi.fn(),
  updateProperty: vi.fn(),
  insertProperty: vi.fn(),
  deletePropertyById: vi.fn(),
  invalidateCmsBundle: vi.fn(async () => ({ sharedCachePurged: true })),
  recordHistoricalSlug: vi.fn(async () => {}),
  recordSystemEvent: vi.fn(async () => ({ ok: true })),
  rpc: vi.fn(),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: mocks.userId } } }) } }),
}));
vi.mock("@/lib/supabaseAdmin", () => ({ supabaseAdmin: { from: mocks.from, rpc: mocks.rpc } }));
vi.mock("@/lib/airtable", () => ({
  updateProperty: mocks.updateProperty,
  insertProperty: mocks.insertProperty,
  deletePropertyById: mocks.deletePropertyById,
  isAirtableRecordNotFoundError: (err) => err?.code === "AIRTABLE_RECORD_NOT_FOUND",
  isAirtableAmbiguousRecordError: (err) => err?.code === "AIRTABLE_AMBIGUOUS_RECORD",
  isAirtableRecordConflictError: (err) => err?.code === "AIRTABLE_RECORD_CONFLICT",
}));
vi.mock("@/lib/featureFlags", () => ({ isGlobalReadOnly: async () => false }));
vi.mock("@/lib/cmsCache", () => ({ invalidateCmsBundle: mocks.invalidateCmsBundle }));
vi.mock("@/lib/propertyRedirects", () => ({ recordHistoricalSlug: mocks.recordHistoricalSlug }));
vi.mock("@/lib/systemEvents", () => ({ recordSystemEvent: mocks.recordSystemEvent }));
vi.mock("@/lib/serverMonetizationGate", () => ({
  evaluateServerMonetizationGate: async () => ({ isPilotZeroPaywall: false }),
}));

const priorEnv = {
  apiKey: process.env.AIRTABLE_API_KEY,
  baseId: process.env.AIRTABLE_BASE_ID,
};

function setupSagaDatabase({ propertyId, ownerId, title, failUpdate = false }) {
  mocks.userId = ownerId;
  const rows = new Map([[
    propertyId,
    {
      id: propertyId,
      owner_id: ownerId,
      title,
      location: "Makati",
      type: "residential",
      space_category: "residential",
      pipeline_status: "draft",
      lifecycle_state: "draft",
      slug: null,
      canonical_slug: null,
      publication_external_record_id: null,
      publication_sync_state: null,
      publication_sync_attempt_id: null,
      details: {},
    },
  ]]);

  mocks.from.mockImplementation((table) => {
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
          const predicates = [];
          const run = () => ({
            data: [...rows.values()].filter((row) => predicates.every((fn) => fn(row))).map((r) => ({ ...r })),
            error: null,
          });
          const query = {
            eq: (k, v) => { predicates.push((r) => r[k] === v); return query; },
            neq: (k, v) => { predicates.push((r) => r[k] !== v); return query; },
            not: (k) => { predicates.push((r) => r[k] != null); return query; },
            limit: () => query,
            single: async () => ({ ...run(), data: run().data[0] || null }),
            maybeSingle: async () => ({ ...run(), data: run().data[0] || null }),
            then: (resolve, reject) => Promise.resolve(run()).then(resolve, reject),
          };
          return query;
        },
        update: (patch) => {
          const predicates = [];
          const apply = async () => {
            const match = [...rows.values()].find((row) => predicates.every((fn) => fn(row)));
            if (!match || failUpdate) return { data: null, error: { message: "Simulated update failure" } };
            const next = { ...match, ...patch };
            rows.set(next.id, next);
            return { data: next, error: null };
          };
          const query = {
            eq: (k, v) => { predicates.push((r) => r[k] === v); return query; },
            is: (k) => { predicates.push((r) => r[k] == null); return query; },
            filter: (k, _op, v) => { predicates.push((r) => JSON.stringify(r[k]) === v); return query; },
            select: () => query,
            maybeSingle: apply,
            then: (resolve, reject) => apply().then(resolve, reject),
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
        then: (resolve, reject) => Promise.resolve({ data: [], error: null }).then(resolve, reject),
      };
      return chain;
    }
    if (table === "property_lifecycle_events") {
      return { upsert: async () => ({ error: null }), insert: async () => ({ error: null }) };
    }
    return {};
  });

  return rows;
}

function sendPublish(propertyId, ipSuffix) {
  return POST(new Request("https://www.scoutit.space/api/dashboard/publish", {
    method: "POST",
    headers: {
      Authorization: "Bearer fixture",
      "x-forwarded-for": `198.51.100.${ipSuffix}`,
    },
    body: JSON.stringify({
      submissionId: propertyId,
      listerRelationship: "owner",
      ownerSovereigntyAgreed: true,
    }),
  }));
}

describe("A-421 — publish saga failure points hold safely without duplicate Airtable writes", () => {
  const attempts = new Map();
  const rpcLog = [];

  beforeEach(() => {
    vi.clearAllMocks();
    attempts.clear();
    rpcLog.length = 0;
    process.env.AIRTABLE_API_KEY = "keyTest";
    process.env.AIRTABLE_BASE_ID = "appTest";

    mocks.rpc.mockImplementation(async (name, input) => {
      rpcLog.push({ name, input });
      const current = attempts.get(input.p_owner);
      if (name === "begin_owner_publication") {
        if (current) return { data: current.held ? "reconciliation_required" : "busy" };
        attempts.set(input.p_owner, { id: input.p_attempt, held: false });
        return { data: "reserved" };
      }
      if (current?.id !== input.p_attempt) return { data: false };
      if (input.p_action === "release") attempts.delete(input.p_owner);
      if (input.p_action === "hold") current.held = true;
      return { data: true };
    });
  });

  afterEach(() => {
    for (const [k, envKey] of [["apiKey", "AIRTABLE_API_KEY"], ["baseId", "AIRTABLE_BASE_ID"]]) {
      if (priorEnv[k] === undefined) delete process.env[envKey];
      else process.env[envKey] = priorEnv[k];
    }
  });

  it("1. Airtable create fails: holds the account, leaves draft unmutated, and blocks blind retry", async () => {
    const id = "draft-saga-1";
    const rows = setupSagaDatabase({ propertyId: id, ownerId: "owner-saga-1", title: "Saga Create Fail" });
    mocks.insertProperty.mockRejectedValueOnce(new Error("Airtable timeout"));

    const res = await sendPublish(id, 11);
    expect(res.status).toBe(502);
    expect(rows.get(id).pipeline_status).toBe("draft");
    expect(rows.get(id).canonical_slug).toBeNull();
    expect(rpcLog.at(-1)).toMatchObject({
      name: "update_owner_publication_attempt",
      input: expect.objectContaining({ p_action: "hold", p_stage: "publish_public" }),
    });

    const retry = await sendPublish(id, 11);
    expect(retry.status).toBe(409);
    expect(await retry.json()).toMatchObject({ code: "PUBLICATION_RECONCILIATION_REQUIRED" });
    expect(mocks.insertProperty).toHaveBeenCalledTimes(1);
  });

  it("2. Slug read-back fails after insert: preserves the created Airtable recordId on the hold and blocks duplicate create", async () => {
    const id = "draft-saga-2";
    const rows = setupSagaDatabase({ propertyId: id, ownerId: "owner-saga-2", title: "Saga Slug Readback Fail" });
    mocks.insertProperty.mockResolvedValueOnce({ id: "recNoSlug", fields: {} });

    const res = await sendPublish(id, 12);
    expect(res.status).toBe(502);
    expect(rows.get(id).pipeline_status).toBe("draft");
    expect(rpcLog.at(-1)).toMatchObject({
      name: "update_owner_publication_attempt",
      input: expect.objectContaining({
        p_action: "hold",
        p_record_id: "recNoSlug",
        p_stage: "publish_public",
      }),
    });

    const retry = await sendPublish(id, 12);
    expect(retry.status).toBe(409);
    expect(await retry.json()).toMatchObject({ code: "PUBLICATION_RECONCILIATION_REQUIRED" });
    expect(mocks.insertProperty).toHaveBeenCalledTimes(1);
  });

  it("3. Activation PATCH fails after private insert: checkpoints recordId and slug on the hold", async () => {
    const id = "draft-saga-3";
    const rows = setupSagaDatabase({ propertyId: id, ownerId: "owner-saga-3", title: "Saga Activation Fail" });
    mocks.insertProperty.mockResolvedValueOnce({
      id: "recStageOne",
      fields: { Slug: "saga-activation-fail", Approved_For_ScoutIt: false },
    });
    mocks.updateProperty.mockRejectedValueOnce(new Error("Activation failed"));

    const res = await sendPublish(id, 13);
    expect(res.status).toBe(502);
    expect(rows.get(id).pipeline_status).toBe("draft");
    expect(rpcLog.at(-1)).toMatchObject({
      name: "update_owner_publication_attempt",
      input: expect.objectContaining({
        p_action: "hold",
        p_record_id: "recStageOne",
        p_slug: "saga-activation-fail",
      }),
    });

    const retry = await sendPublish(id, 13);
    expect(retry.status).toBe(409);
    expect(mocks.insertProperty).toHaveBeenCalledTimes(1);
  });

  it("4. Supabase write-back fails after activation: returns non-retryable reconciliation error with checkpointed IDs", async () => {
    const id = "draft-saga-4";
    const rows = setupSagaDatabase({
      propertyId: id,
      ownerId: "owner-saga-4",
      title: "Saga Supabase Fail",
      failUpdate: true,
    });
    mocks.insertProperty.mockResolvedValueOnce({
      id: "recActivated",
      fields: { Slug: "saga-supabase-fail", Approved_For_ScoutIt: false },
    });
    mocks.updateProperty.mockResolvedValueOnce({
      id: "recActivated",
      fields: { Slug: "saga-supabase-fail", Approved_For_ScoutIt: true },
    });

    const res = await sendPublish(id, 14);
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({
      code: "PUBLICATION_RECONCILIATION_REQUIRED",
      reconciliationRequired: true,
      retryable: false,
    });
    expect(rows.get(id).pipeline_status).toBe("draft");
    expect(rpcLog.at(-1)).toMatchObject({
      name: "update_owner_publication_attempt",
      input: expect.objectContaining({
        p_action: "hold",
        p_stage: "publish_private",
        p_record_id: "recActivated",
        p_slug: "saga-supabase-fail",
      }),
    });

    const retry = await sendPublish(id, 14);
    expect(retry.status).toBe(409);
    expect(mocks.insertProperty).toHaveBeenCalledTimes(1);
  });
});
