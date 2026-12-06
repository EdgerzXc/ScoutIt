import { describe, expect, it, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { MASTER_FLOW_NODES, MASTER_FLOW_EDGES } from "@/data/masterFlowGraphData";
import { INCIDENT_SCENARIOS } from "@/lib/flow/incidentScenarios.server";
import { BROWSER_JOURNEYS } from "@/lib/flow/generateBrowserJourneys";
import { PUBLIC_JOURNEYS } from "@/lib/journeyGuides";
import routes from "@/data/flow/browserFlowRoutes.json";
import { browserFlowRoutes } from "../../../scripts/build-browser-flow.mjs";
import { createFlowNodeResolver } from "@/lib/flow/createFlowNodeResolver";

const { gate } = vi.hoisted(() => ({ gate: vi.fn() }));
vi.mock("@/lib/adminGuard", () => ({ requireAdmin: gate }));
const { GET } = await import("@/app/api/admin/flow/route");
const request = new Request("https://www.scoutit.space/api/admin/flow");

describe("public guide loading", () => {
  const toolbox = readFileSync("src/components/ui/FloatingToolbox.js", "utf8");
  it("retains server-derived role selection and the help lifecycle", () => {
    expect(toolbox).toContain('fetch("/api/profile/me/role")');
    expect(toolbox).toContain("scoutit_journey_guide_v1");
  });
  it("keeps the public guide lazy and excludes static graph imports", () => {
    expect(toolbox).not.toMatch(/^\s*import\s.*journeyGuides/m);
    expect(toolbox).not.toContain("masterFlowGraphData");
    expect(toolbox).not.toMatch(/^\s*import\s*\{[^}]*guideForVerifiedRole/m);
    expect(toolbox).toContain('import("@/lib/journeyGuides")');
    expect(toolbox).toMatch(/if \(!role\)[\s\S]{0,120}setVerifiedJourney\(null\)/);
  });
  it("passes only the authorized response into the viewer", () => {
    const page = readFileSync("src/app/admin/flow/page.js", "utf8");
    expect(page).toContain("useStaffFlow()");
    expect(page).toContain('status === "ready"');
    expect(page).toContain("<MasterFlowGraph nodes={data.nodes} edges={data.edges} scenarios={data.scenarios}");
  });
});

describe("staff flow data authorization", () => {
  beforeEach(() => { gate.mockReset(); });

  it.each([401, 403, 503])("returns %i without graph or scenarios when the staff gate denies access", async (status) => {
    gate.mockResolvedValue({ error: "Denied", status });
    const response = await GET(request);
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ error: "Denied" });
    expect(gate).toHaveBeenCalledWith(request, { label: "ADMIN FLOW", minTier: 1, requireAal2: true });
  });

  it("fails closed without leaking the provider error when verification throws", async () => {
    gate.mockRejectedValue(new Error("private provider diagnostic"));
    const response = await GET(request);
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ error: "Could not load the system flow map." });
  });

  it("delivers the unchanged graph and incident scenarios only after successful authorization", async () => {
    gate.mockResolvedValue({ userId: "staff" });
    const response = await GET(request);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ nodes: MASTER_FLOW_NODES, edges: MASTER_FLOW_EDGES, scenarios: INCIDENT_SCENARIOS });
  });
});

describe("public flow projection", () => {
  it("keeps the generated public steps equal to the current verified graph adapter", () => {
    expect(PUBLIC_JOURNEYS).toEqual(BROWSER_JOURNEYS);
    expect(routes).toEqual(browserFlowRoutes(MASTER_FLOW_NODES));
  });

  it("excludes internal fields, API routes and staff documents from browser telemetry", () => {
    const allowed = ["id", "canonicalId", "domain", "actorRoles", "route"];
    for (const route of routes) {
      expect(Object.keys(route).every((key) => allowed.includes(key))).toBe(true);
      if (route.route) expect(route.route).not.toMatch(/^\/(?:api|admin)(?:\/|$)/);
    }
    const resolver = createFlowNodeResolver(routes);
    expect(resolver.resolveFlowNode("/property/a-sample").nodeId).toBe("direct_slug");
    const publicNode = resolver.resolveFlowNode("/dashboard/inbox");
    expect(publicNode.nodeId).toBe("booking_modal");
    expect(publicNode.evidencePath).toBeNull();
    expect(publicNode.exceptions).toEqual([]);
    expect(publicNode.recovery).toEqual([]);
    expect(resolver.resolveFlowNode("/admin/flow")).toBeNull();
    expect(resolver.resolveFlowNode("/", "api_publish_listing").nodeId).toBe("api_publish_listing");
    expect(routes.some((node) => node.id === "rec_manual_approval_queue")).toBe(false);
  });
});
