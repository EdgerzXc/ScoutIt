import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPropertyEditCoalescer } from "@/lib/propertyEditCoalescer";
import { ownerEditFailureMessage } from "@/lib/ownerEditFeedback";

const mocks = vi.hoisted(() => ({
  userId: "owner-a423",
  client: null,
  insertProperty: vi.fn(),
  updateProperty: vi.fn(),
  deletePropertyById: vi.fn(),
  fetchPropertyRecordById: vi.fn(),
  findPropertyRecordsByTitleOrSlug: vi.fn(),
  invalidateCmsBundle: vi.fn(async () => ({ sharedCachePurged: true })),
  recordHistoricalSlug: vi.fn(async () => {}),
  recordSystemEvent: vi.fn(async () => ({ ok: true })),
  notifyAttachedBrokers: vi.fn(async () => {}),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: (_url, key) => {
    if (key === "service-role-key") return mocks.client;
    return {
      auth: {
        getUser: async (token) =>
          token === "valid-token"
            ? { data: { user: { id: mocks.userId } }, error: null }
            : { data: { user: null }, error: { message: "Invalid token" } },
      },
    };
  },
}));

vi.mock("@/lib/supabaseAdmin", () => ({
  get supabaseAdmin() {
    return mocks.client;
  },
}));

vi.mock("@/lib/airtable", () => ({
  insertProperty: mocks.insertProperty,
  updateProperty: mocks.updateProperty,
  deletePropertyById: mocks.deletePropertyById,
  fetchPropertyRecordById: mocks.fetchPropertyRecordById,
  findPropertyRecordsByTitleOrSlug: mocks.findPropertyRecordsByTitleOrSlug,
  isAirtableRecordNotFoundError: (err) => err?.code === "AIRTABLE_RECORD_NOT_FOUND",
  isAirtableAmbiguousRecordError: (err) => err?.code === "AIRTABLE_AMBIGUOUS_RECORD",
  isAirtableRecordConflictError: (err) => err?.code === "AIRTABLE_RECORD_CONFLICT",
}));

vi.mock("@/lib/cmsCache", () => ({ invalidateCmsBundle: mocks.invalidateCmsBundle }));
vi.mock("@/lib/propertyRedirects", () => ({ recordHistoricalSlug: mocks.recordHistoricalSlug }));
vi.mock("@/lib/systemEvents", () => ({ recordSystemEvent: mocks.recordSystemEvent }));
vi.mock("@/lib/notifications", () => ({ notifyAttachedBrokers: mocks.notifyAttachedBrokers }));
vi.mock("@/lib/serverMonetizationGate", () => ({
  evaluateServerMonetizationGate: async () => ({ isPilotZeroPaywall: false }),
}));

const { POST: publishPOST } = await import("@/app/api/dashboard/publish/route");
const { POST: updatePOST } = await import("@/app/api/dashboard/update/route");
const { GET: recoveryGET, POST: recoveryPOST } = await import("@/app/api/dashboard/publication-recovery/route");

const priorEnv = {
  apiKey: process.env.AIRTABLE_API_KEY,
  baseId: process.env.AIRTABLE_BASE_ID,
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
  supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
};

function createPerPropertyHarness(initialListings = [], initialHolds = []) {
  const properties = new Map(
    initialListings.map((row) => [
      row.id,
      {
        owner_id: mocks.userId,
        slug: null,
        canonical_slug: null,
        publication_external_record_id: null,
        publication_sync_state: null,
        publication_sync_attempt_id: null,
        publication_sync_started_at: null,
        publication_sync_error: null,
        pipeline_status: "draft",
        lifecycle_state: "draft",
        moderation_status: null,
        archived_at: null,
        withdrawn_at: null,
        permanently_removed_at: null,
        quietly_open_to_offers: false,
        canonical_slug_locked_at: null,
        published_at: null,
        last_verified_date: null,
        coordinates: null,
        space_category: "Commercial",
        type: "Office",
        price: 100_000,
        description: "Baseline description",
        media_link: null,
        location: "BGC, Taguig",
        updated_at: "2026-12-14T00:00:00.000Z",
        details: {},
        ...row,
      },
    ]),
  );

  // Keyed by `${owner_id}:${property_id}` matching A-423's composite PK.
  const holds = new Map();
  for (const h of initialHolds) {
    holds.set(`${h.owner_id}:${h.property_id}`, { ...h });
  }
  const lifecycleEvents = [];
  let revCounter = 1;

  const findHoldByAttempt = (ownerId, attemptId) => {
    for (const row of holds.values()) {
      if (row.owner_id === ownerId && row.attempt_id === attemptId) return row;
    }
    return null;
  };

  const client = {
    async rpc(name, input) {
      if (name === "begin_owner_publication") {
        const key = `${input.p_owner}:${input.p_property}`;
        if (!properties.has(input.p_property)) return { data: "not_found", error: null };

        for (const existing of holds.values()) {
          if (existing.owner_id !== input.p_owner) continue;
          if (existing.kind === "claim") {
            const held =
              existing.state === "reconciliation_required" ||
              (existing.state === "writing" && Date.parse(existing.deadline_at) <= Date.now());
            return { data: held ? "reconciliation_required" : "busy", error: null };
          }
          if (
            existing.property_id !== input.p_property &&
            (existing.swap_property_id === input.p_property ||
              (input.p_swap && (existing.property_id === input.p_swap || existing.swap_property_id === input.p_swap)))
          ) {
            return { data: "busy", error: null };
          }
        }

        const current = holds.get(key);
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

        holds.set(key, {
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
        const current = findHoldByAttempt(input.p_owner, input.p_attempt);
        if (!current || current.kind !== "owner") return { data: false, error: null };
        const key = `${current.owner_id}:${current.property_id}`;
        if (input.p_action === "release") {
          holds.delete(key);
          return { data: true, error: null };
        }
        holds.set(key, {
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
            const run = () => ({
              data: [...holds.values()].filter((r) => preds.every((p) => p(r))).map((r) => ({ ...r })),
              error: null,
            });
            const query = {
              eq: (k, v) => {
                preds.push((r) => r[k] === v);
                return query;
              },
              order: (col, opts = {}) => {
                const exec = () => {
                  const sorted = run().data.sort((a, b) => {
                    const left = String(a[col] || "");
                    const right = String(b[col] || "");
                    return opts.ascending === false ? right.localeCompare(left) : left.localeCompare(right);
                  });
                  return { data: sorted, error: null };
                };
                return {
                  then: (res, rej) => Promise.resolve(exec()).then(res, rej),
                };
              },
              maybeSingle: async () => ({
                data: run().data[0] || null,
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
              holds.delete(`${row.owner_id}:${row.property_id}`);
              return { data: row, error: null };
            };
            const query = {
              eq: (k, v) => {
                preds.push((r) => r[k] === v);
                return query;
              },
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
                data: { subscription_tier: "cluster", role: "owner", active_roles: ["owner"] },
                error: null,
              }),
            }),
          }),
        };
      }

      if (table === "property_slug_redirects" || table === "property_slug_history") {
        const query = {
          select: () => query,
          eq: () => query,
          limit: () => query,
          then: (res, rej) => Promise.resolve({ data: [], error: null }).then(res, rej),
        };
        return query;
      }

      if (table === "property_units") {
        const query = {
          select: () => query,
          eq: () => query,
          order: () => query,
          then: (res, rej) => Promise.resolve({ data: [], error: null }).then(res, rej),
        };
        return query;
      }

      if (table === "property_lifecycle_events") {
        return {
          upsert: async () => ({ error: null }),
          insert: (payload) => {
            const id = `evt-${lifecycleEvents.length + 1}`;
            lifecycleEvents.push({ id, ...payload });
            return {
              select: () => ({
                single: async () => ({ data: { id }, error: null }),
              }),
              then: (res, rej) => Promise.resolve({ data: { id }, error: null }).then(res, rej),
            };
          },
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
              eq: (k, v) => {
                preds.push((r) => r[k] === v);
                return query;
              },
              neq: (k, v) => {
                preds.push((r) => r[k] !== v);
                return query;
              },
              not: (k) => {
                preds.push((r) => r[k] != null);
                return query;
              },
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
              if (!row) return { data: null, error: null };
              const next = {
                ...row,
                ...patch,
                updated_at: `2026-12-14T00:00:0${revCounter++}.000Z`,
              };
              properties.set(next.id, next);
              return { data: { ...next }, error: null };
            };
            const query = {
              eq: (k, v) => {
                preds.push((r) => (k === "details" ? JSON.stringify(r[k]) === v : r[k] === v));
                return query;
              },
              is: (k) => {
                preds.push((r) => r[k] == null);
                return query;
              },
              filter: (k, _op, v) => {
                preds.push((r) => JSON.stringify(r[k]) === v);
                return query;
              },
              select: () => query,
              single: apply,
              maybeSingle: apply,
              then: (res, rej) => apply().then(res, rej),
            };
            return query;
          },
        };
      }

      throw new Error(`Unexpected table ${table}`);
    },
  };

  return { client, properties, holds };
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.AIRTABLE_API_KEY = "test-airtable-key";
  process.env.AIRTABLE_BASE_ID = "appTestBase123";
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://placeholder.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
});

afterEach(() => {
  process.env.AIRTABLE_API_KEY = priorEnv.apiKey;
  process.env.AIRTABLE_BASE_ID = priorEnv.baseId;
  process.env.NEXT_PUBLIC_SUPABASE_URL = priorEnv.supabaseUrl;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = priorEnv.supabaseAnonKey;
  process.env.SUPABASE_SERVICE_ROLE_KEY = priorEnv.serviceRoleKey;
});

describe("A-423 — Per-property publication lock, conflict guard, and edit coalescing", () => {
  it("publishes two different properties of the same owner in parallel without blocking each other", async () => {
    const harness = createPerPropertyHarness([
      { id: "prop-alpha", title: "Alpha Tower", details: {} },
      { id: "prop-beta", title: "Beta Square", details: {} },
    ]);
    mocks.client = harness.client;

    const airtableCalls = [];
    mocks.insertProperty.mockImplementation(async (_k, _b, payload) => {
      airtableCalls.push(`insert:${payload.title}`);
      // Keep both in-flight simultaneously so single-key owner_id locking would collide with 409 busy.
      await new Promise((r) => setTimeout(r, 25));
      const slug = payload.title === "Alpha Tower" ? "alpha-tower" : "beta-square";
      const id = payload.title === "Alpha Tower" ? "recAlpha111" : "recBeta222";
      return { id, fields: { Slug: slug } };
    });
    mocks.updateProperty.mockImplementation(async (_k, _b, slug, payload) => {
      airtableCalls.push(`activate:${payload.airtable_record_id}`);
      return {
        id: payload.airtable_record_id,
        fields: { Slug: slug, Approved_For_ScoutIt: true },
      };
    });

    const makeReq = (submissionId, ipSuffix) =>
      new Request("https://www.scoutit.space/api/dashboard/publish", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer valid-token",
          "x-forwarded-for": `198.51.100.${ipSuffix}`,
        },
        body: JSON.stringify({
          submissionId,
          listerRelationship: "owner",
          ownerSovereigntyAgreed: true,
        }),
      });

    const [resA, resB] = await Promise.all([publishPOST(makeReq("prop-alpha", 31)), publishPOST(makeReq("prop-beta", 32))]);
    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);
    expect(harness.holds.size).toBe(0);
    expect(harness.properties.get("prop-alpha").canonical_slug).toBe("alpha-tower");
    expect(harness.properties.get("prop-beta").canonical_slug).toBe("beta-square");
    expect(airtableCalls).toHaveLength(4);
  });

  it("detects same-property stale edits cleanly (409 OWNER_EDIT_CONFLICT) with only one Airtable write", async () => {
    const harness = createPerPropertyHarness([
      {
        id: "prop-shared",
        title: "Shared Building",
        canonical_slug: "shared-building",
        slug: "shared-building",
        publication_external_record_id: "recShared1",
        pipeline_status: "approved",
        lifecycle_state: "live",
        updated_at: "2026-12-14T10:00:00.000Z",
        details: { photos: [] },
      },
    ]);
    mocks.client = harness.client;
    mocks.updateProperty.mockResolvedValue({
      id: "recShared1",
      fields: { Slug: "shared-building", Approved_For_ScoutIt: true },
    });

    const editReq = (location, expectedUpdatedAt) =>
      new Request("http://localhost/api/dashboard/update", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer valid-token",
        },
        body: JSON.stringify({
          submissionId: "prop-shared",
          expectedUpdatedAt,
          data: { location },
        }),
      });

    const res1 = await updatePOST(editReq("Makati CBD", "2026-12-14T10:00:00.000Z"));
    const json1 = await res1.json();
    expect(res1.status).toBe(200);
    expect(json1.success).toBe(true);
    expect(json1.updatedAt).toBeTruthy();

    // Second caller attempts to save against the stale timestamp and is rejected before any Airtable call.
    const res2 = await updatePOST(editReq("Ortigas Center", "2026-12-14T10:00:00.000Z"));
    const json2 = await res2.json();
    expect(res2.status).toBe(409);
    expect(json2.code).toBe("OWNER_EDIT_CONFLICT");
    expect(json2.conflict).toBe(true);
    expect(ownerEditFailureMessage(json2)).toContain("Someone else updated this space");
    expect(mocks.updateProperty).toHaveBeenCalledTimes(1);
    expect(harness.properties.get("prop-shared").location).toBe("Makati CBD");
  });

  it("coalesces rapid successive edits per property into a single Airtable sync without blocking sibling properties", async () => {
    const commits = [];
    const coalescer = createPropertyEditCoalescer({
      delayMs: 25,
      commit: async (propertyId, patch) => {
        commits.push({ propertyId, patch });
        return { ok: true, updatedAt: `v-${commits.length}` };
      },
    });

    const editsA = [
      coalescer.schedule("prop-a", { price: 50_000, details: { price: 50_000 } }),
      coalescer.schedule("prop-a", { details: { parking_slots: 12 } }),
      coalescer.schedule("prop-a", { price: 55_000, details: { price: 55_000 } }),
      coalescer.schedule("prop-a", { sqm: 120, details: { sqm: 120 } }),
      coalescer.schedule("prop-a", { details: { contact_number: "09171234567" } }),
    ];
    const editB = coalescer.schedule("prop-b", { price: 80_000, details: { price: 80_000 } });

    const results = await Promise.all([...editsA, editB]);
    expect(results).toEqual([true, true, true, true, true, true]);
    expect(commits).toHaveLength(2);
    expect(commits.find((c) => c.propertyId === "prop-a")?.patch).toEqual({
      price: 55_000,
      sqm: 120,
      details: {
        price: 55_000,
        parking_slots: 12,
        sqm: 120,
        contact_number: "09171234567",
      },
    });
    expect(commits.find((c) => c.propertyId === "prop-b")?.patch).toEqual({
      price: 80_000,
      details: { price: 80_000 },
    });
    coalescer.dispose();
  });

  it("recovers one held property via /api/dashboard/publication-recovery without disturbing sibling property holds", async () => {
    const harness = createPerPropertyHarness(
      [
        { id: "prop-held-1", title: "Held Property 1" },
        { id: "prop-held-2", title: "Held Property 2" },
      ],
      [
        {
          owner_id: mocks.userId,
          attempt_id: "att-held-1",
          property_id: "prop-held-1",
          state: "reconciliation_required",
          kind: "owner",
          stage: "publish_public",
          external_record_id: null,
          deadline_at: "2026-12-14T00:00:00.000Z",
          updated_at: "2026-12-14T01:00:00.000Z",
        },
        {
          owner_id: mocks.userId,
          attempt_id: "att-held-2",
          property_id: "prop-held-2",
          state: "reconciliation_required",
          kind: "owner",
          stage: "publish_public",
          external_record_id: null,
          deadline_at: "2026-12-14T00:00:00.000Z",
          updated_at: "2026-12-14T02:00:00.000Z",
        },
      ],
    );
    mocks.client = harness.client;
    mocks.findPropertyRecordsByTitleOrSlug.mockResolvedValue([]);

    const getRes = await recoveryGET(
      new Request("http://localhost/api/dashboard/publication-recovery", {
        headers: { Authorization: "Bearer valid-token" },
      }),
    );
    const getJson = await getRes.json();
    expect(getRes.status).toBe(200);
    expect(getJson.holds).toHaveLength(2);

    const postRes = await recoveryPOST(
      new Request("http://localhost/api/dashboard/publication-recovery", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer valid-token",
        },
        body: JSON.stringify({ propertyId: "prop-held-1" }),
      }),
    );
    const postJson = await postRes.json();
    expect(postRes.status).toBe(200);
    expect(postJson.recovered).toBe(true);
    expect(postJson.propertyId).toBe("prop-held-1");
    expect(postJson.holds).toHaveLength(1);
    expect(postJson.holds[0].propertyId).toBe("prop-held-2");
  });

  it("stages the additive O-004 per-property lock migration safely with service_role-only grants", () => {
    const sql = readFileSync(
      join(process.cwd(), "supabase/migrations/20261214000001_per_property_publication_lock.sql"),
      "utf8",
    );
    expect(sql).toContain("PRIMARY KEY (owner_id, property_id)");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.begin_owner_publication");
    expect(sql).toContain("ON CONFLICT (owner_id, property_id)");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.review_property_claim");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.apply_unit_delegation");
    expect(sql).toContain("AND a.property_id = v_property_id");
    expect(sql).toContain("FROM PUBLIC, anon, authenticated");
    expect(sql).toContain("TO service_role");
  });
});
