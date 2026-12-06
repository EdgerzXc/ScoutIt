import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

const DEAL_UUID = "60000000-0000-4000-8000-000000000001";
const PROP_UUID = "30000000-0000-4000-8000-000000000001";
const UNIT_UUID = "40000000-0000-4000-8000-000000000001";

const state = vi.hoisted(() => ({
  unitWrites: [],
  dealUpdates: [],
  rpcCalls: [],
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "owner-1" } }, error: null }),
    },
  }),
}));

vi.mock("@/lib/serverAuth", () => ({
  resolveUserId: async () => "owner-1",
}));

vi.mock("@/lib/unitsSync", () => ({
  syncPropertyUnitsToAirtable: vi.fn(async () => ({ ok: true })),
}));

vi.mock("@/lib/notifications", () => ({
  notifyAttachedBrokers: vi.fn(async () => true),
  notifyUser: vi.fn(async () => true),
}));

vi.mock("@/lib/crmActivity", () => ({
  logActivity: vi.fn(async () => true),
}));

vi.mock("@/lib/supabaseAdmin", () => ({
  supabaseAdmin: {
    rpc: async (name, args) => {
      state.rpcCalls.push([name, args]);
      if (name === "begin_owner_publication") return { data: "reserved" };
      if (name === "update_owner_publication_attempt") return { data: true };
      if (name === "apply_unit_delegation") {
        return { error: { message: "simulated atomic delegation RPC unavailability" } };
      }
      return { data: null, error: null };
    },
    from: (table) => {
      if (table === "user_profiles") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: "op-1",
                  role: "operator",
                  active_roles: ["operator"],
                  provider_type: null,
                  subscription_tier: "starry",
                },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "user_connect_wallets") {
        const currentMonth = new Date().toISOString().slice(0, 7);
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { id: "w-owner", user_id: "owner-1", role: "owner", granted_balance: 1, granted_month: currentMonth },
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      if (table === "user_connect_accounts") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { purchased_balance: 2, reward_balance: 0 },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "connect_balances") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { user_id: "owner-1" }, error: null }),
            }),
          }),
        };
      }
      if (table === "deals") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: DEAL_UUID, property_id: PROP_UUID, buyer_id: "op-1", unit_id: null, status: "pending", pitch_message: "Operate" },
                error: null,
              }),
            }),
          }),
          update: (payload) => ({
            eq: async () => {
              state.dealUpdates.push(payload);
              return { error: { message: "simulated deal write failure" } };
            },
          }),
        };
      }
      if (table === "properties") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: PROP_UUID,
                  owner_id: "owner-1",
                  slug: "tower-1",
                  canonical_slug: "tower-1",
                  publication_external_record_id: "recTower1",
                  title: "Tower 1",
                  pipeline_status: "approved",
                  lifecycle_state: "live",
                  publication_sync_state: null,
                  publication_sync_attempt_id: null,
                  publication_sync_started_at: null,
                  publication_sync_error: null,
                },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "property_units") {
        return {
          select: () => ({
            eq: () => ({
              order: async () => ({
                data: [{ id: UNIT_UUID, property_id: PROP_UUID, operator_id: null, updated_at: "2026-12-01T00:00:00.000Z" }],
                error: null,
              }),
            }),
          }),
          update: (payload) => {
            state.unitWrites.push(payload);
            return { error: null };
          },
        };
      }
      if (table === "crm_activity_log") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  eq: () => ({
                    limit: async () => ({ data: [{ id: "act-1" }], error: null }),
                  }),
                }),
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
      };
    },
  },
}));

const { GET: getWallet } = await import("@/app/api/wallet/route");
const { POST: delegateUnits } = await import("@/app/api/dashboard/units/delegate/route");

beforeEach(() => {
  state.unitWrites = [];
  state.dealUpdates = [];
  state.rpcCalls = [];
});

describe("Connects, Claims & Property Handoff logic fixes", () => {
  it("resolves GET /api/wallet?role=operator to the owner wallet matching /api/deals/initiate", async () => {
    const res = await getWallet(new Request("https://www.scoutit.space/api/wallet?role=operator"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.role).toBe("owner");
    expect(body.balance).toBe(3);
  });

  it("does not emit broken /dashboard/inventory?claim= route in /claim/[token]", () => {
    const claimPage = fs.readFileSync(path.resolve("src/app/claim/[token]/page.js"), "utf8");
    expect(claimPage).not.toContain("/dashboard/inventory?");
    expect(claimPage).toContain("/property/${encodeURIComponent(publicSlug)}?claim=1");
  });

  it("migrates all 4 remaining Connects spend callers to spend_connects_atomic", () => {
    for (const rel of [
      "src/app/api/dashboard/invite/route.js",
      "src/app/api/community/signals/[id]/connect/route.js",
      "src/app/api/v1/questit/raise/route.js",
      "src/lib/serverSpatialStudio.js",
    ]) {
      const src = fs.readFileSync(path.resolve(rel), "utf8");
      expect(src, `${rel} must call spend_connects_atomic`).toContain("spend_connects_atomic");
      expect(src, `${rel} must not call legacy spend_connects`).not.toMatch(/\.rpc\(\s*['"]spend_connects['"]/);
    }
  });

  it("delegates atomically through apply_unit_delegation and fails closed with zero direct unit or deal writes when unavailable", async () => {
    const origUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const origKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const origAirtableKey = process.env.AIRTABLE_API_KEY;
    const origAirtableBase = process.env.AIRTABLE_BASE_ID;
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-test-key";
    process.env.AIRTABLE_API_KEY = "test-airtable-key";
    process.env.AIRTABLE_BASE_ID = "appTest";
    try {
      const res = await delegateUnits(
        new Request("https://www.scoutit.space/api/dashboard/units/delegate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer valid-token",
          },
          body: JSON.stringify({ dealId: DEAL_UUID, unitIds: [UNIT_UUID], action: "accept" }),
        })
      );
      expect(res.status).toBe(503);
      expect(state.unitWrites).toHaveLength(0);
      expect(state.dealUpdates).toHaveLength(0);
      expect(state.rpcCalls.some(([name]) => name === "apply_unit_delegation")).toBe(true);
    } finally {
      process.env.NEXT_PUBLIC_SUPABASE_URL = origUrl;
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = origKey;
      process.env.AIRTABLE_API_KEY = origAirtableKey;
      process.env.AIRTABLE_BASE_ID = origAirtableBase;
    }
  });
});
