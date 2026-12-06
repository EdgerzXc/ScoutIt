import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { featureFilter, validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { buildPoiFilter } from "@/components/maps/lenses/location";
import { resolveVectorBasemap } from "@/components/maps/basemapVector";

const read = (p) => readFileSync(join(process.cwd(), p), "utf8");

describe("A-414 & Step 1 Verification Sweep", () => {
  it("PrivacyNotice links both /terms and /privacy in new tabs", () => {
    const src = read("src/components/ui/PrivacyNotice.js");
    expect(src).toContain('PRIVACY_POLICY_PATH = "/privacy"');
    expect(src).toContain('TERMS_OF_SERVICE_PATH = "/terms"');
    expect(src).toContain("Terms of Service");
    expect(src).toContain("Privacy Policy");
  });

  it("all additional public forms include PrivacyNotice or both /terms and /privacy links", () => {
    const formNoticeFiles = [
      "src/app/onboarding/page.js",
      "src/app/reset-password/PasswordRecoveryForm.js",
      "src/components/property/OperatorRequestModal.js",
      "src/components/connection/ConnectionPortal.js",
      "src/components/connection/ServiceConnectionPortal.js",
      "src/app/off-market/page.js",
      "src/components/property/PropertyFAQSection.js",
      "src/components/ui/FloatingToolbox.js",
      "src/components/property/SpatialStudioRevisionModal.js",
    ];
    for (const file of formNoticeFiles) {
      const src = read(file);
      expect(src, file).toContain("<PrivacyNotice");
    }

    const claimPanel = read("src/components/property/ClaimPropertyPanel.js");
    expect(claimPanel).toContain('href="/privacy"');
    expect(claimPanel).toContain('href="/terms"');
  });

  it("pricing pages omit fabricated strikethrough originalPrice, Most Popular badges, and &apos; literal bugs", () => {
    const pricingFiles = [
      "src/app/pricing/seeker/page.js",
      "src/app/pricing/broker/page.js",
      "src/app/pricing/owner/page.js",
      "src/app/pricing/creator/page.js",
      "src/app/pricing/bundles/page.js",
    ];
    for (const file of pricingFiles) {
      const src = read(file);
      expect(src, file).not.toContain("originalPrice:");
      expect(src, file).not.toContain("Most Popular");
      expect(src, file).not.toContain("Best Value");
    }
    const explainer = read("src/components/pricing/ConnectsExplainer.js");
    expect(explainer).not.toContain("doesn&apos;t");
  });

  it("intel SVG fallbacks carry no fabricated telemetry or certification text overlays", () => {
    const svgs = [
      "public/assets/intel-geometric-capital.svg",
      "public/assets/intel-spatial-grid.svg",
      "public/assets/intel-str-coastal.svg",
      "public/assets/intel-tower-mesh.svg",
    ];
    for (const svg of svgs) {
      const src = read(svg);
      expect(src, svg).not.toContain("<text");
      expect(src, svg).not.toContain("PEZA CERTIFIED");
      expect(src, svg).not.toContain("YIELD RATIO");
      expect(src, svg).not.toContain("512,000 / DAY");
      expect(src, svg).not.toContain("91.4%");
    }
  });

  it("UnitMasterPage uses CSS grid fallback instead of missing /grid-pattern.svg and removes dead picsum.photos", () => {
    const unitPage = read("src/components/property/UnitMasterPage.js");
    expect(unitPage).not.toContain("/grid-pattern.svg");
    expect(read("next.config.mjs")).not.toContain("picsum.photos");
    expect(read("src/lib/propertyMedia.js")).not.toContain("picsum.photos");
  });

  it("resolveVectorBasemap supports both legacy carto and CARTO Protomaps vector sources", () => {
    const protomapsMap = {
      getSource: (id) => (id === "carto" ? undefined : {}),
      getStyle: () => ({
        sources: { protomaps: { type: "vector" } },
        layers: [
          { source: "protomaps", "source-layer": "buildings" },
          { source: "protomaps", "source-layer": "pois" },
        ],
      }),
    };
    const resolvedProto = resolveVectorBasemap(protomapsMap);
    expect(resolvedProto.sourceId).toBe("protomaps");
    expect(resolvedProto.buildingLayer).toBe("buildings");
    expect(resolvedProto.poiLayer).toBe("pois");

    const cartoMap = {
      getSource: (id) => (id === "carto" ? { type: "vector" } : undefined),
      getStyle: () => ({
        sources: { carto: { type: "vector" } },
        layers: [
          { source: "carto", "source-layer": "building" },
          { source: "carto", "source-layer": "poi" },
        ],
      }),
    };
    const resolvedCarto = resolveVectorBasemap(cartoMap);
    expect(resolvedCarto.sourceId).toBe("carto");
    expect(resolvedCarto.buildingLayer).toBe("building");
    expect(resolvedCarto.poiLayer).toBe("poi");

    expect(resolveVectorBasemap({ getSource: () => undefined, getStyle: () => ({ sources: {} }) })).toBeNull();
  });

  it("buildPoiFilter accepts both OpenMapTiles class and Protomaps kind properties", () => {
    const reach = {
      type: "Polygon",
      coordinates: [[[-10, -10], [10, -10], [10, 10], [-10, 10], [-10, -10]]],
    };
    const errors = validateStyleMin({
      version: 8,
      sources: { protomaps: { type: "vector", tiles: ["https://example.com/{z}/{x}/{y}.mvt"] } },
      layers: [
        {
          id: "pois",
          type: "circle",
          source: "protomaps",
          "source-layer": "pois",
          filter: buildPoiFilter("social", reach),
        },
      ],
    });
    expect(errors).toEqual([]);

    const socialPredicates = ["all", ...buildPoiFilter("social", reach).slice(1, -1)];
    const f = featureFilter(socialPredicates, "filter");
    expect(
      f.filter({ zoom: 16 }, { type: 1, properties: { kind: "restaurant", name: "BGC Bistro" }, geometry: [[{ x: 0, y: 0 }]] })
    ).toBe(true);
    expect(
      f.filter({ zoom: 16 }, { type: 1, properties: { class: "restaurant", name: "Makati Bistro" }, geometry: [[{ x: 0, y: 0 }]] })
    ).toBe(true);
    expect(
      f.filter({ zoom: 16 }, { type: 1, properties: { kind: "pharmacy", name: "Pharmacy" }, geometry: [[{ x: 0, y: 0 }]] })
    ).toBe(false);
    expect(
      f.filter({ zoom: 16 }, { type: 1, properties: { kind: "gate", name: "Service Gate" }, geometry: [[{ x: 0, y: 0 }]] })
    ).toBe(false);

    const noNoiseOnly = ["all", ...buildPoiFilter(null, reach).slice(1, -1)];
    const fn = featureFilter(noNoiseOnly, "filter");
    expect(
      fn.filter({ zoom: 16 }, { type: 1, properties: { kind: "bollard", name: "Bollard" }, geometry: [[{ x: 0, y: 0 }]] })
    ).toBe(false);
  });
});
