import { readFileSync } from "node:fs";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { isAuthorizedDealParticipant } from "../dealParty";

const mocks = vi.hoisted(() => ({
  resolveUserId: vi.fn(),
  isRoutedDealRecipient: vi.fn(),
  notifyUser: vi.fn(),
  logActivity: vi.fn(),
  assertAdultEligibility: vi.fn(),
  checkBlockGuard: vi.fn(),
  checkReceiverGate: vi.fn(),
  ensureConnectBalancesWallet: vi.fn(),
  getSession: vi.fn(),
  dealSelectResult: null,
  dealUpdateCalls: [],
  drrDeleteFilters: [],
  callerProfileTier: "cluster",
  spendAtomicArgs: null,
}));

vi.mock("@/lib/serverAuth", () => ({
  resolveUserId: (...args) => mocks.resolveUserId(...args),
  assertAdultEligibility: (...args) => mocks.assertAdultEligibility(...args),
}));

vi.mock("@/lib/dealParty", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    isRoutedDealRecipient: (...args) => mocks.isRoutedDealRecipient(...args),
  };
});

vi.mock("@/lib/notifications", () => ({
  notifyUser: (...args) => mocks.notifyUser(...args),
}));

vi.mock("@/lib/crmActivity", () => ({
  logActivity: (...args) => mocks.logActivity(...args),
}));

vi.mock("@/lib/eligibility", () => ({
  assertAdultEligibility: (...args) => mocks.assertAdultEligibility(...args),
}));

vi.mock("@/lib/connectBlocks", () => ({
  checkBlockGuard: (...args) => mocks.checkBlockGuard(...args),
  anyBlockedStrict: vi.fn(async () => ({ blocked: false })),
}));

vi.mock("@/lib/connectGates", () => ({
  checkReceiverGate: (...args) => mocks.checkReceiverGate(...args),
}));

vi.mock("@/lib/connectsWallet", () => ({
  ensureConnectBalancesWallet: (...args) => mocks.ensureConnectBalancesWallet(...args),
}));

vi.mock("@/lib/authClient", () => ({
  getSession: (...args) => mocks.getSession(...args),
}));

vi.mock("@/lib/supabaseAdmin", () => ({
  supabaseAdmin: {
    from: vi.fn((table) => {
      if (table === "deals") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              single: vi.fn(async () => ({ data: mocks.dealSelectResult, error: null })),
            })),
          })),
          update: vi.fn((patch) => {
            mocks.dealUpdateCalls.push(patch);
            return {
              eq: vi.fn(async () => ({ error: null })),
            };
          }),
          insert: vi.fn(() => ({
            select: vi.fn(() => ({
              single: vi.fn(async () => ({
                data: { id: "deal-new-1", status: "pending" },
                error: null,
              })),
            })),
          })),
        };
      }
      if (table === "deal_routing_recipients") {
        return {
          delete: vi.fn(() => {
            const filters = {};
            const chain = {
              eq: vi.fn((col, val) => {
                filters[col] = val;
                return chain;
              }),
              neq: vi.fn(async (col, val) => {
                filters[`neq_${col}`] = val;
                mocks.drrDeleteFilters.push(filters);
                return { error: null };
              }),
            };
            return chain;
          }),
        };
      }
      if (table === "deal_messages") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              order: vi.fn(async () => ({ data: [], error: null })),
            })),
          })),
          insert: vi.fn(() => ({
            select: vi.fn(() => ({
              single: vi.fn(async () => ({ data: { id: "msg-1" }, error: null })),
            })),
          })),
        };
      }
      if (table === "deal_handshakes") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: vi.fn(async () => ({ data: null, error: null })),
              })),
            })),
          })),
        };
      }
      if (table === "properties") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              single: vi.fn(async () => ({
                data: {
                  id: "11111111-1111-4111-8111-111111111111",
                  title: "One Tower",
                  slug: "one-tower",
                  owner_id: "owner-1",
                  lifecycle_state: "live",
                  pipeline_status: "approved",
                },
                error: null,
              })),
            })),
          })),
        };
      }
      if (table === "property_broker_representations") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                eq: vi.fn(() => ({
                  maybeSingle: vi.fn(async () => ({ data: { id: "rep-1", status: "active" }, error: null })),
                })),
              })),
            })),
          })),
        };
      }
      if (table === "user_profiles") {
        return {
          select: vi.fn((cols) => ({
            eq: vi.fn((_col, id) => ({
              maybeSingle: vi.fn(async () => {
                if (String(cols).includes("subscription_tier")) {
                  return { data: { subscription_tier: mocks.callerProfileTier }, error: null };
                }
                return {
                  data: {
                    id,
                    role: "owner",
                    active_roles: ["owner"],
                    is_shadowbanned: false,
                    archived_at: null,
                  },
                  error: null,
                };
              }),
            })),
          })),
        };
      }
      return {
        select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle: vi.fn(async () => ({ data: null, error: null })) })) })),
      };
    }),
    rpc: vi.fn(async (_name, args) => {
      mocks.spendAtomicArgs = args;
      return { data: [{ success: true }], error: null };
    }),
  },
}));

describe("A-416: Pilot Safety Fixes & Staged O-004 Prep", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.dealUpdateCalls = [];
    mocks.drrDeleteFilters = [];
    mocks.callerProfileTier = "cluster";
    mocks.spendAtomicArgs = null;
    mocks.isRoutedDealRecipient.mockResolvedValue(false);
    mocks.assertAdultEligibility.mockResolvedValue(true);
    mocks.checkBlockGuard.mockResolvedValue({ ok: true, blocked: false });
    mocks.checkReceiverGate.mockResolvedValue({ ok: true });
    mocks.ensureConnectBalancesWallet.mockResolvedValue(undefined);
    mocks.notifyUser.mockResolvedValue(undefined);
    mocks.logActivity.mockResolvedValue(undefined);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("isAuthorizedDealParticipant blocks property owner on open_gate_inbound unless routed recipient", () => {
    const openGateOperatorDeal = {
      buyer_id: "buyer-1",
      broker_id: null,
      open_gate_inbound: true,
      properties: { owner_id: "owner-1" },
    };

    expect(isAuthorizedDealParticipant(openGateOperatorDeal, "owner-1", false)).toBe(false);
    expect(isAuthorizedDealParticipant(openGateOperatorDeal, "buyer-1", false)).toBe(true);
    expect(isAuthorizedDealParticipant(openGateOperatorDeal, "operator-1", true)).toBe(true);

    const standardDeal = { ...openGateOperatorDeal, open_gate_inbound: false };
    expect(isAuthorizedDealParticipant(standardDeal, "owner-1", false)).toBe(true);
  });

  it("blocks property owner with 403 on GET/POST messages, GET attachments, and GET export for operator Open Gate deals", async () => {
    mocks.resolveUserId.mockResolvedValue("owner-1");
    mocks.isRoutedDealRecipient.mockResolvedValue(false);
    mocks.dealSelectResult = {
      id: "deal-og-1",
      status: "accepted",
      property_id: "prop-1",
      buyer_id: "buyer-1",
      broker_id: null,
      open_gate_inbound: true,
      properties: { id: "prop-1", title: "Tower", owner_id: "owner-1" },
    };

    const messagesMod = await import("@/app/api/deals/[id]/messages/route");
    const attachmentsMod = await import("@/app/api/deals/[id]/attachments/route");
    const exportMod = await import("@/app/api/deals/[id]/export/route");

    const getMsg = await messagesMod.GET(new Request("https://scoutit.space/api/deals/deal-og-1/messages"), {
      params: Promise.resolve({ id: "deal-og-1" }),
    });
    expect(getMsg.status).toBe(403);

    const postMsg = await messagesMod.POST(
      new Request("https://scoutit.space/api/deals/deal-og-1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: "Checking operator thread" }),
      }),
      { params: Promise.resolve({ id: "deal-og-1" }) }
    );
    expect(postMsg.status).toBe(403);

    const getAttach = await attachmentsMod.GET(
      new Request("https://scoutit.space/api/deals/deal-og-1/attachments?path=deal-og-1/file.pdf"),
      { params: Promise.resolve({ id: "deal-og-1" }) }
    );
    expect(getAttach.status).toBe(403);

    const getExport = await exportMod.GET(
      new Request("https://scoutit.space/api/deals/deal-og-1/export"),
      { params: Promise.resolve({ id: "deal-og-1" }) }
    );
    expect(getExport.status).toBe(403);
  });

  it("PATCH /api/deals/[id] assigns accepting routed broker and prunes losing brokers from deal_routing_recipients", async () => {
    mocks.resolveUserId.mockResolvedValue("broker-2");
    mocks.isRoutedDealRecipient.mockResolvedValue(true);
    mocks.dealSelectResult = {
      status: "pending",
      closed_at: null,
      property_id: "prop-1",
      buyer_id: "buyer-1",
      broker_id: "broker-1",
      properties: { owner_id: "owner-1" },
    };

    const { PATCH } = await import("@/app/api/deals/[id]/route");
    const res = await PATCH(
      new Request("https://scoutit.space/api/deals/deal-1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "accepted" }),
      }),
      { params: Promise.resolve({ id: "deal-1" }) }
    );

    expect(res.status).toBe(200);
    expect(mocks.dealUpdateCalls[0]).toMatchObject({ status: "accepted", broker_id: "broker-2" });
    expect(mocks.drrDeleteFilters).toEqual([
      { deal_id: "deal-1", recipient_type: "broker", neq_recipient_id: "broker-2" },
    ]);
  });

  it("POST /api/deals passes caller's real subscription_tier instead of hardcoded starry", async () => {
    mocks.resolveUserId.mockResolvedValue("owner-1");
    mocks.callerProfileTier = "cluster";

    const { POST } = await import("@/app/api/deals/route");
    const res = await POST(
      new Request("https://scoutit.space/api/deals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          propertyId: "11111111-1111-4111-8111-111111111111",
          otherPartyEmail: "22222222-2222-4222-8222-222222222222",
          initialMessage: "Hello",
        }),
      })
    );

    expect(res.status).toBe(200);
    expect(mocks.ensureConnectBalancesWallet).toHaveBeenCalledWith(expect.anything(), "owner-1", "owner", "cluster");
    expect(mocks.spendAtomicArgs).toMatchObject({ p_user_id: "owner-1", p_tier: "cluster" });
  });

  it("requestLeadExportAudit attaches Bearer token from getSession when accessToken is not provided", async () => {
    mocks.getSession.mockResolvedValue({ data: { session: { access_token: "tok-abc" } } });
    const fetchSpy = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ success: true, authorized: true }),
    }));
    globalThis.fetch = fetchSpy;

    const { requestLeadExportAudit } = await import("@/lib/leadExport");
    const result = await requestLeadExportAudit({
      leadIds: ["11111111-1111-4111-8111-111111111111"],
      format: "csv",
    });

    expect(result.ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/leads/export-audit",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer tok-abc" }),
      })
    );
  });

  it("enforces OwnerMode memoization, PropertyUpdateHub fetch tracking, CRM export audit gates, and staged O-004 SQL contracts", () => {
    const ownerMode = readFileSync("src/components/dashboard/OwnerMode.js", "utf8");
    expect(ownerMode).toContain("const myListings = useMemo(");

    const hub = readFileSync("src/components/dashboard/PropertyUpdateHub.js", "utf8");
    expect(hub).toContain("fetchedUnitPropIdsRef");
    expect(hub).toContain("listingIdsKey");
    expect(hub).toContain("new AbortController()");

    const crmPage = readFileSync("src/app/dashboard/crm/page.js", "utf8");
    expect(crmPage).toContain("requestLeadExportAudit({ leadIds, format: \"csv\" })");
    expect(crmPage).toContain("hasValidLeadExportReceipt(receipt, leadIds.length, \"csv\")");

    const slideOver = readFileSync("src/components/dashboard/crm/DealFileSlideOver.js", "utf8");
    expect(slideOver).toContain("format: \"vcard\"");
    expect(slideOver).toContain("hasValidLeadExportReceipt(receipt, 1, \"vcard\")");

    const brokerMode = readFileSync("src/components/dashboard/BrokerMode.js", "utf8");
    expect(brokerMode).toMatch(/<LeadExportButton[\s\S]*?id:\s*deal\.id/);

    const inquiriesRoute = readFileSync("src/app/api/inquiries/route.js", "utf8");
    expect(inquiriesRoute).not.toContain('.eq("email"');
    expect(inquiriesRoute).toContain("resolveUserId(req)");

    const dealsUpdateRoute = readFileSync("src/app/api/dashboard/deals/update/route.js", "utf8");
    expect(dealsUpdateRoute).toContain("shouldAssignAcceptedRoutedBroker");
    expect(dealsUpdateRoute).toContain('deal_routing_recipients');

    const sql = readFileSync("supabase/migrations/20261207000001_pilot_safety_prep_roles_and_holds.sql", "utf8");
    for (const role of ["'admin'", "'staff'", "'mc_enterprise'", "'enterprise'", "'operator'", "'broker'", "'salesperson'"]) {
      expect(sql).toContain(role);
    }
    expect(sql).toContain("'claim-documents'");
    expect(sql).toContain("4194304");
    expect(sql).toContain("attempt.kind IN ('owner', 'claim')");
    expect(sql).toContain("Unbound draft/off-market hold");
    expect(sql).toContain("TO service_role");
  });
});
