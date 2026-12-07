import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (relPath) => readFileSync(resolve(process.cwd(), relPath), "utf8");

describe("Floorplan-to-3D Vault Pipeline", () => {
  const ORIGINAL_ENV = { ...process.env };

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.restoreAllMocks();
    vi.resetModules();
  });

  describe("floorplanSchema validation & wall derivation", () => {
    it("normalizes walls, rooms, openings, bounds, and preset materials", async () => {
      const { validateAndNormalizeFloorplan, presetToDefaultMaterials } = await import("@/lib/spatial/floorplanSchema");

      expect(presetToDefaultMaterials("tropical_luxury")).toEqual({
        flooring: "oak",
        partitions: "slatted_timber",
        lighting: "twilight",
      });

      const res = validateAndNormalizeFloorplan(
        {
          ceilingHeight: 3.1,
          walls: [
            { id: "w1", start: [0, 0], end: [6, 0], kind: "exterior" },
            { id: "w2", start: [6, 0], end: [6, 5], kind: "exterior" },
            { id: "w3", start: [6, 5], end: [0, 5], kind: "exterior" },
            { id: "w4", start: [0, 5], end: [0, 0], kind: "exterior" },
          ],
          rooms: [{ id: "r1", name: "Studio", polygon: [[0, 0], [6, 0], [6, 5], [0, 5]] }],
          openings: [{ id: "d1", type: "door", wallId: "w4", offset: 1.5, width: 0.9, height: 2.1 }],
        },
        { stylePreset: "modern_executive", providerId: "gemini_free", sourceFileName: "unit-12a.png" }
      );

      expect(res.ok).toBe(true);
      expect(res.plan.totalSqm).toBe(30);
      expect(res.plan.bounds).toEqual({
        minX: 0,
        maxX: 6,
        minY: 0,
        maxY: 5,
        width: 6,
        depth: 5,
        centerX: 3,
        centerY: 2.5,
      });
      expect(res.plan.materialConfig).toEqual({
        flooring: "concrete",
        partitions: "bronze_aluminum",
        lighting: "daylight",
      });
      expect(res.plan.openings).toHaveLength(1);
    });

    it("derives exterior and partition walls when walls array is omitted", async () => {
      const { validateAndNormalizeFloorplan } = await import("@/lib/spatial/floorplanSchema");

      const res = validateAndNormalizeFloorplan({
        rooms: [
          { id: "r1", name: "Living", polygon: [[0, 0], [4, 0], [4, 5], [0, 5]] },
          { id: "r2", name: "Bedroom", polygon: [[4, 0], [8, 0], [8, 5], [4, 5]] },
        ],
      });

      expect(res.ok).toBe(true);
      expect(res.plan.walls.length).toBeGreaterThanOrEqual(7);
      expect(res.plan.walls.some((w) => w.kind === "partition")).toBe(true);
      expect(res.plan.totalSqm).toBe(40);
    });

    it("rejects empty or invalid payloads", async () => {
      const { validateAndNormalizeFloorplan } = await import("@/lib/spatial/floorplanSchema");
      expect(validateAndNormalizeFloorplan(null).ok).toBe(false);
      expect(validateAndNormalizeFloorplan({ walls: [], rooms: [] }).ok).toBe(false);
    });
  });

  describe("Plug-and-play provider adapter", () => {
    it("defaults to gemini_free and falls back safely when advanced credentials are absent", async () => {
      delete process.env.SPATIAL_3D_PROVIDER;
      delete process.env.SPATIAL_3D_ADVANCED_API_URL;
      delete process.env.SPATIAL_3D_ADVANCED_API_KEY;

      const { resolveFloorplanProvider, SPATIAL_3D_PROVIDER_IDS } = await import("@/lib/spatial/floorplanProviders");
      expect(resolveFloorplanProvider()).toBe(SPATIAL_3D_PROVIDER_IDS.GEMINI_FREE);
      expect(resolveFloorplanProvider({ preferredProvider: "external_cv_webhook" })).toBe(
        SPATIAL_3D_PROVIDER_IDS.GEMINI_FREE
      );
    });

    it("switches to external_cv_webhook when configured and normalizes response", async () => {
      process.env.SPATIAL_3D_PROVIDER = "external_cv_webhook";
      process.env.SPATIAL_3D_ADVANCED_API_URL = "https://spatial-api.example.com/v1/convert";
      process.env.SPATIAL_3D_ADVANCED_API_KEY = "secret-test-key";

      const { generateFloorplan3DFromFile, SPATIAL_3D_PROVIDER_IDS } = await import("@/lib/spatial/floorplanProviders");

      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          modelId: "cv-pro-v2",
          glbUrl: "https://cdn.example.com/model.glb",
          plan: {
            ceilingHeight: 3.0,
            walls: [
              { id: "w1", start: [0, 0], end: [5, 0], kind: "exterior" },
              { id: "w2", start: [5, 0], end: [5, 4], kind: "exterior" },
              { id: "w3", start: [5, 4], end: [0, 4], kind: "exterior" },
              { id: "w4", start: [0, 4], end: [0, 0], kind: "exterior" },
            ],
            rooms: [{ id: "r1", name: "Executive Office", polygon: [[0, 0], [5, 0], [5, 4], [0, 4]] }],
          },
        }),
      });

      const out = await generateFloorplan3DFromFile({
        base64Data: Buffer.from("fake-png").toString("base64"),
        mimeType: "image/png",
        stylePreset: "modern_executive",
        sourceFileName: "office.png",
        fetchImpl: mockFetch,
      });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(out.ok).toBe(true);
      expect(out.provider.id).toBe(SPATIAL_3D_PROVIDER_IDS.ADVANCED_API);
      expect(out.plan.glbUrl).toBe("https://cdn.example.com/model.glb");
      expect(out.plan.totalSqm).toBe(20);
    });

    it("parses Gemini Vision response into the same canonical schema", async () => {
      delete process.env.SPATIAL_3D_PROVIDER;
      const { generateFloorplan3DFromFile, SPATIAL_3D_PROVIDER_IDS } = await import("@/lib/spatial/floorplanProviders");

      const mockAi = {
        models: {
          generateContent: vi.fn().mockResolvedValue({
            modelVersion: "gemini-flash-latest",
            text: JSON.stringify({
              ceilingHeight: 2.8,
              walls: [
                { id: "w1", start: [0, 0], end: [7, 0], kind: "exterior" },
                { id: "w2", start: [7, 0], end: [7, 6], kind: "exterior" },
                { id: "w3", start: [7, 6], end: [0, 6], kind: "exterior" },
                { id: "w4", start: [0, 6], end: [0, 0], kind: "exterior" },
              ],
              rooms: [{ id: "r1", name: "Main Hall", polygon: [[0, 0], [7, 0], [7, 6], [0, 6]] }],
              openings: [{ id: "d1", type: "door", wallId: "w1", offset: 2.0, width: 1.0, height: 2.1 }],
            }),
          }),
        },
      };

      const out = await generateFloorplan3DFromFile({
        base64Data: Buffer.from("fake-image").toString("base64"),
        mimeType: "image/jpeg",
        stylePreset: "minimalist_organic",
        aiClient: mockAi,
      });

      expect(out.ok).toBe(true);
      expect(out.provider.id).toBe(SPATIAL_3D_PROVIDER_IDS.GEMINI_FREE);
      expect(out.plan.totalSqm).toBe(42);
    });
  });

  describe("POST /api/spatial/floorplan-to-3d auth, billing & persistence", () => {
    let resolveUserIdMock;
    let resolveServerTierMock;
    let generateMock;
    let rpcMock;
    let updateEqMock;
    let supabaseAdminMock;

    beforeEach(() => {
      vi.resetModules();
      resolveUserIdMock = vi.fn().mockResolvedValue("owner-1");
      resolveServerTierMock = vi.fn().mockResolvedValue({ tier: "starry", freeMode: false });
      generateMock = vi.fn().mockResolvedValue({
        ok: true,
        provider: { id: "gemini_free", modelId: "gemini-flash-latest" },
        plan: {
          schemaVersion: "1.0",
          provenance: "schematic_from_floorplan",
          providerId: "gemini_free",
          modelId: "gemini-flash-latest",
          unit: "m",
          ceilingHeight: 2.9,
          stylePreset: "minimalist_organic",
          materialConfig: { flooring: "travertine", partitions: "fluted_glass", lighting: "daylight" },
          bounds: { minX: 0, maxX: 6, minY: 0, maxY: 5, width: 6, depth: 5, centerX: 3, centerY: 2.5 },
          totalSqm: 30,
          walls: [
            { id: "w1", start: [0, 0], end: [6, 0], thickness: 0.2, kind: "exterior" },
            { id: "w2", start: [6, 0], end: [6, 5], thickness: 0.2, kind: "exterior" },
            { id: "w3", start: [6, 5], end: [0, 5], thickness: 0.2, kind: "exterior" },
            { id: "w4", start: [0, 5], end: [0, 0], thickness: 0.2, kind: "exterior" },
          ],
          rooms: [{ id: "r1", name: "Main", sqm: 30, polygon: [[0, 0], [6, 0], [6, 5], [0, 5]] }],
          openings: [],
        },
      });
      rpcMock = vi.fn().mockResolvedValue({ data: [{ success: true }], error: null });
      updateEqMock = vi.fn().mockResolvedValue({ error: null });

      supabaseAdminMock = {
        rpc: rpcMock,
        from: vi.fn((table) => {
          if (table === "properties") {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { id: "prop-1", owner_id: "owner-1", details: { existing: true } },
                    error: null,
                  }),
                }),
              }),
              update: () => ({
                eq: updateEqMock,
              }),
            };
          }
          if (table === "user_connect_wallets") {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { granted_balance: 5, purchased_balance: 0, reward_balance: 0 },
                    error: null,
                  }),
                }),
              }),
            };
          }
          return {
            select: () => ({
              eq: () => ({
                gte: async () => ({ count: 0, error: null }),
              }),
            }),
          };
        }),
      };

      vi.doMock("@/lib/serverAuth", () => ({
        resolveUserId: resolveUserIdMock,
        resolveServerTier: resolveServerTierMock,
      }));
      vi.doMock("@/lib/supabaseAdmin", () => ({
        supabaseAdmin: supabaseAdminMock,
      }));
      vi.doMock("@/lib/spatial/floorplanProviders", () => ({
        generateFloorplan3DFromFile: generateMock,
        getFloorplanProviderStatus: () => ({ id: "gemini_free", label: "ScoutIt Vision", advancedConfigured: false }),
      }));
    });

    it("returns 401 when unauthenticated", async () => {
      resolveUserIdMock.mockResolvedValueOnce(null);
      const { POST } = await import("@/app/api/spatial/floorplan-to-3d/route");
      const req = new Request("https://www.scoutit.space/api/spatial/floorplan-to-3d", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.1" },
        body: JSON.stringify({}),
      });
      const res = await POST(req);
      expect(res.status).toBe(401);
    });

    it("returns 400 on unsupported MIME type", async () => {
      const { POST } = await import("@/app/api/spatial/floorplan-to-3d/route");
      const req = new Request("https://www.scoutit.space/api/spatial/floorplan-to-3d", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.2" },
        body: JSON.stringify({
          mimeType: "text/plain",
          fileBase64: Buffer.from("abc").toString("base64"),
        }),
      });
      const res = await POST(req);
      expect(res.status).toBe(400);
    });

    it("returns 402 when Starry user has insufficient Connects and freeMode is off", async () => {
      supabaseAdminMock.from = vi.fn((table) => {
        if (table === "user_connect_wallets") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { granted_balance: 1, purchased_balance: 0, reward_balance: 0 },
                  error: null,
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              gte: async () => ({ count: 0, error: null }),
              maybeSingle: async () => ({ data: { id: "prop-1", owner_id: "owner-1", details: {} }, error: null }),
            }),
          }),
        };
      });

      const { POST } = await import("@/app/api/spatial/floorplan-to-3d/route");
      const req = new Request("https://www.scoutit.space/api/spatial/floorplan-to-3d", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.3" },
        body: JSON.stringify({
          propertyId: "prop-1",
          mimeType: "image/png",
          fileBase64: Buffer.from("png-bytes").toString("base64"),
          stylePreset: "minimalist_organic",
        }),
      });
      const res = await POST(req);
      expect(res.status).toBe(402);
    });

    it("spends 3 Connects and auto-refunds if AI provider fails", async () => {
      generateMock.mockRejectedValueOnce(Object.assign(new Error("Upstream failed"), { status: 503 }));
      const { POST } = await import("@/app/api/spatial/floorplan-to-3d/route");
      const req = new Request("https://www.scoutit.space/api/spatial/floorplan-to-3d", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.4" },
        body: JSON.stringify({
          propertyId: "prop-1",
          mimeType: "image/png",
          fileBase64: Buffer.from("png-bytes").toString("base64"),
          stylePreset: "minimalist_organic",
        }),
      });
      const res = await POST(req);
      expect(res.status).toBe(503);
      expect(rpcMock).toHaveBeenCalledWith("spend_connects_atomic", expect.objectContaining({ p_amount: 3 }));
      expect(rpcMock).toHaveBeenCalledWith("refund_connects_system_error", expect.objectContaining({ p_amount: 3 }));
    });

    it("returns 200 with canonical plan and persists to properties.details when saveToProperty is true", async () => {
      const { POST } = await import("@/app/api/spatial/floorplan-to-3d/route");
      const req = new Request("https://www.scoutit.space/api/spatial/floorplan-to-3d", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.5" },
        body: JSON.stringify({
          propertyId: "prop-1",
          mimeType: "image/png",
          fileBase64: Buffer.from("png-bytes").toString("base64"),
          stylePreset: "minimalist_organic",
          saveToProperty: true,
        }),
      });
      const res = await POST(req);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);
      expect(body.saved).toBe(true);
      expect(body.billing.connectsSpent).toBe(3);
      expect(updateEqMock).toHaveBeenCalledWith("id", "prop-1");
    });
  });

  describe("Design debt & antislop contracts on 3D floorplan UI", () => {
    it("contains zero raw #e8ae3c hex, zero emojis, and zero em dashes", () => {
      const EMOJI_RE = /[🌀-🫿☀-➿⬀-⯿️]/u;
      const files = [
        "src/lib/spatial/floorplanSchema.js",
        "src/lib/spatial/floorplanProviders.js",
        "src/app/api/spatial/floorplan-to-3d/route.js",
        "src/components/property/Floorplan3DViewer.js",
        "src/components/dashboard/SpatialStudioRequestModal.js",
        "src/components/property/SpatialVaultWidget.js",
      ];
      for (const rel of files) {
        const src = read(rel).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*/gm, "");
        expect(src, `${rel} raw hex`).not.toMatch(/#e8ae3c/i);
        expect(src, `${rel} emoji`).not.toMatch(EMOJI_RE);
        expect(src, `${rel} em dash`).not.toContain("\u2014");
      }
    });
  });
});
