import { describe, it, expect, vi, beforeEach } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { canAccessDashboardWorkspace } from "@/lib/dashboardModes";
import { deckNeighbors, deckOrderForRole, isPipelineRole } from "@/lib/workspaceDeck";
import { DEFAULT_LISTINGS_VALUE } from "@/context/ListingsContext";
import { EMOJI_RE, stripCode } from "../../../scripts/guard-design-debt.mjs";
import { GET as getWalletRoute } from "@/app/api/wallet/route";
import * as serverAuth from "@/lib/serverAuth";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

vi.mock("@/lib/serverAuth", () => ({
  resolveUserId: vi.fn(),
}));

vi.mock("@/lib/supabaseAdmin", () => ({
  supabaseAdmin: { from: vi.fn() },
}));

const read = (relPath) => readFileSync(resolve(process.cwd(), relPath), "utf8");

describe("Workspace Shell Hardening (Batches B.4, B.5, C.1, D)", () => {
  it("removes orphan WorkspaceLensBar and polishes DashboardLayout and BottomNav chrome", () => {
    expect(existsSync(resolve(process.cwd(), "src/components/dashboard/WorkspaceLensBar.js"))).toBe(false);

    const layoutSrc = read("src/components/dashboard/DashboardLayout.js");
    expect(layoutSrc).toContain('mc_enterprise: "Enterprise Preview"');
    expect(layoutSrc).toContain("min-h-11");
    expect(layoutSrc).not.toContain("min-h-[36px]");
    expect(layoutSrc).not.toContain("animate-pulse");
    expect(layoutSrc).toContain('href="/dashboard"');
    expect(layoutSrc).toContain('title="Back to Workspace"');

    const bottomNavSrc = read("src/components/layout/BottomNav.js");
    expect(bottomNavSrc).toContain('canAccessDashboardWorkspace("all", activeUserRoles)');
    expect(bottomNavSrc).not.toContain("activeUserRoles.length >= 3");
    expect(bottomNavSrc).toContain("Enterprise Console (Preview)");
    expect(bottomNavSrc).not.toContain("Enterprise Mission Control");
    expect(bottomNavSrc).not.toContain('"superuser"');
  });

  it("unlocks 'all' unified workspace for 2+ held lenses and guards non-pipeline CRM access", () => {
    expect(canAccessDashboardWorkspace("all", ["buyer"])).toBe(false);
    expect(canAccessDashboardWorkspace("all", ["buyer", "owner"])).toBe(true);
    expect(canAccessDashboardWorkspace("all", ["buyer", "photographer"])).toBe(true);
    expect(canAccessDashboardWorkspace("all", ["buyer", "operator"])).toBe(true);

    expect(isPipelineRole(["mc_enterprise"])).toBe(true);
    expect(deckOrderForRole("mc_enterprise")).toEqual(["crm", "workspace", "inbox", "calendar"]);
    expect(deckOrderForRole("buyer")).toEqual(["workspace", "inbox"]);
    expect(deckNeighbors("calendar", "buyer")).toEqual({
      leftHref: null,
      rightHref: "/dashboard/inbox",
    });

    const commandBarSrc = read("src/components/dashboard/WorkspaceCommandBar.js");
    expect(commandBarSrc).toContain("heldRoles");
    expect(commandBarSrc).toContain('mode === "all"');
    expect(commandBarSrc).toContain("let isPipeline = false;");
    expect(commandBarSrc).not.toContain("mode ? isPipelineRole([mode]) : true");

    const dashboardSrc = read("src/app/dashboard/page.js");
    expect(dashboardSrc).toContain("const isRoleUnlocked = (opt) => canAccessDashboardWorkspace(opt.id, heldRoles);");
    expect(dashboardSrc).toContain("scoutit:workspace-changed");
  });

  it("hardens UnifiedOverviewMode with error recovery, retry, and held-role card filtering", () => {
    const src = read("src/components/dashboard/UnifiedOverviewMode.js");
    expect(src).toContain("fetchUnifiedDeals");
    expect(src).toContain("readVersionRef");
    expect(src).toContain("dealsError");
    expect(src).toContain('role="alert"');
    expect(src).toContain("onClick={fetchUnifiedDeals}");
    expect(src).toContain("normalizeDashboardModes(heldRoles)");
    expect(src).toContain("FOR YOUR OPERATOR LENS");
    expect(src).toContain("Operator Units");
    expect(src).toContain("Creator Studio");
    expect(src).toContain("heldModes.includes(\"owner\")");
    expect(src).toContain("heldModes.includes(\"broker\")");
    expect(src).toContain("heldModes.includes(\"buyer\")");
    expect(src).toContain("heldModes.includes(\"operator\")");
    expect(src).toContain("heldModes.includes(\"provider\")");
  });

  it("hardens /dashboard/open-gate and provides route layout metadata", () => {
    const layoutSrc = read("src/app/dashboard/open-gate/layout.js");
    expect(layoutSrc).toContain('title: "Open Gate"');

    const pageSrc = read("src/app/dashboard/open-gate/page.js");
    expect(pageSrc).not.toContain(".catch(() => [])");
    expect(pageSrc).toContain("loadError");
    expect(pageSrc).toContain("toggleError");
    expect(pageSrc).toContain("dealsError");
    expect(pageSrc).toContain("dealsLoading");
    expect(pageSrc).toContain("active={null}");
    expect(pageSrc).not.toContain("CRM ({deals.length})");
    expect(pageSrc).not.toContain("Deal Inbox");
    expect(pageSrc).toContain("fetchOpenGateState");
    expect(pageSrc).toContain("fetchOpenGateDeals");
  });

  it("hardens /dashboard/calendar with Suspense, persisted lens resolution, and clean header", () => {
    const src = read("src/app/dashboard/calendar/page.js");
    expect(src).toContain("<Suspense");
    expect(src).toContain("Loading calendar...");
    expect(src).toContain("resolveActiveWorkspaceSelection");
    expect(src).toContain('deckNeighbors("calendar", activeMode)');
    expect(src).toContain('"admin"');
    expect(src).toContain('"staff"');
    expect(src).not.toContain("<ArrowLeft");
  });

  it("hardens ProviderMode with explicit feedError retry and non-active service guard", () => {
    const src = read("src/components/dashboard/ProviderMode.js");
    expect(src).toContain("feedError");
    expect(src).toContain("useCallback");
    expect(src).toContain("if (!isActiveService)");
    expect(src).toContain("data?.data");
    expect(src).toContain('role="alert"');
    expect(src).toContain("onClick={fetchQuests}");
    expect(src).toContain("scoutit:open-waitlist");
    expect(src).toContain("/stratosphere?view=radar");
  });

  it("exposes CMS intel and walletBreakdown consistently across contexts and ConnectsBreakdown", () => {
    expect(Array.isArray(DEFAULT_LISTINGS_VALUE.intel)).toBe(true);

    const ctxSrc = read("src/context/DashboardContext.js");
    const defaultBlockMatch = ctxSrc.match(/DEFAULT_CONTEXT_VALUE\s*=\s*\{([\s\S]*?)\};/);
    expect(defaultBlockMatch).not.toBeNull();
    expect(defaultBlockMatch[1]).toContain("intel: []");
    expect(defaultBlockMatch[1]).toContain("connects: 1");
    expect(defaultBlockMatch[1]).toContain("walletBreakdown: null");

    expect(ctxSrc).toContain("setIntel(airtableIntel)");
    expect(ctxSrc).toContain("setWalletBreakdown");
    expect(ctxSrc).toContain('queryRole = normalizedTarget === "all" ? "all" : localState.role');
    expect(ctxSrc).toContain("applyConnectsSpendBalance");

    const breakdownSrc = read("src/components/dashboard/ConnectsBreakdown.js");
    expect(breakdownSrc).toContain("useDashboard");
    expect(breakdownSrc).toContain("walletBreakdown");
  });

  it("enforces antislop design hygiene across non-baseline modified files", () => {
    const nonBaselineFiles = [
      "src/components/dashboard/DashboardLayout.js",
      "src/components/dashboard/WorkspaceCommandBar.js",
      "src/components/dashboard/UnifiedOverviewMode.js",
      "src/app/dashboard/open-gate/page.js",
      "src/app/dashboard/open-gate/layout.js",
      "src/app/dashboard/calendar/page.js",
    ];
    for (const file of nonBaselineFiles) {
      const stripped = stripCode(read(file));
      expect(stripped, `${file} must not contain raw hex`).not.toMatch(/#[0-9a-f]{3,8}/i);
      expect(stripped, `${file} must not contain sub-12px text`).not.toMatch(/text-\[(?:[0-9]|10|11)px\]/);
      expect(EMOJI_RE.test(stripped), `${file} must not contain decorative emojis`).toBe(false);
    }
  });

  describe("GET /api/wallet legacy connect_balances fallback", () => {
    beforeEach(() => {
      vi.clearAllMocks();
      vi.spyOn(serverAuth, "resolveUserId").mockResolvedValue("usr_legacy_1");
    });

    it("falls back to connect_balances.total_balance when user_connect_wallets query errors", async () => {
      supabaseAdmin.from = vi.fn().mockImplementation((table) => {
        if (table === "user_profiles") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: () =>
                  Promise.resolve({ data: { role: "owner", active_roles: ["owner"], subscription_tier: "starry" } }),
              }),
            }),
          };
        }
        if (table === "user_connect_wallets") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: () =>
                    Promise.resolve({
                      data: null,
                      error: { code: "42P01", message: 'relation "user_connect_wallets" does not exist' },
                    }),
                }),
              }),
            }),
          };
        }
        if (table === "connect_balances") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: () =>
                  Promise.resolve({
                    data: {
                      total_balance: 9,
                      granted_balance: 1,
                      purchased_balance: 5,
                      earned_balance: 3,
                      last_granted_reset: "2026-12-01",
                    },
                    error: null,
                  }),
              }),
            }),
          };
        }
        return {};
      });

      const req = new Request("https://www.scoutit.space/api/wallet?role=owner");
      const res = await getWalletRoute(req);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(json.balance).toBe(9);
      expect(json.granted).toBe(1);
      expect(json.purchased).toBe(5);
      expect(json.reward).toBe(3);
      expect(json.source).toBe("connect_balances");
    });
  });
});
