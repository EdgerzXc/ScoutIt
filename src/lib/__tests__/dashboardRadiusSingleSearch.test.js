import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { catalogueInRadius } from "@/lib/dashboardListings";

const root = process.cwd();
const buyer = readFileSync(join(root, "src/components/dashboard/BuyerMode.js"), "utf8");
const broker = readFileSync(join(root, "src/components/dashboard/BrokerMode.js"), "utf8");
const ctx = readFileSync(join(root, "src/context/DashboardContext.js"), "utf8");

function mountBlock(src) {
  // The mount effect is the one with an empty dep array that sets the centre.
  const m = src.match(/useEffect\(\(\) => \{\s*setRadarCenter\(DEFAULT_MAP_CENTER\);([\s\S]*?)\},\s*\[\]\);/);
  expect(m, "mount effect setting the centre must exist").toBeTruthy();
  return m[1];
}

describe("dashboard radius filtering stays within the open map", () => {
  it.each([
    ["BuyerMode", buyer],
    ["BrokerMode", broker],
  ])("%s mount effect sets the centre but does not search", (_name, src) => {
    expect(mountBlock(src)).not.toContain("searchByRadius");
  });

  it.each([
    ["BuyerMode", buyer],
    ["BrokerMode", broker],
  ])("%s filters only while the map is open", (_name, src) => {
    expect(src).toMatch(/if \(!showMap \|\| !radarCenter\) return;\s*searchByRadius\(radius, radarCenter\[0\], radarCenter\[1\]\);\s*return \(\) => searchByRadius\("any"\);/);
    expect(src).not.toContain("searchByRadius(val, radarCenter");
  });

  it("does not query or replace the owner's inventory when the radius changes", () => {
    const radiusSearch = ctx.slice(ctx.indexOf("const searchByRadius = useCallback("), ctx.indexOf("// Provider export: getCurrentTier:"));
    expect(radiusSearch).toContain("setRadarRadius(");
    expect(radiusSearch).not.toMatch(/supabase|fetch\(|setPrivateListings\(/);
    const visibleListings = ctx.slice(ctx.indexOf("const listings = useMemo"), ctx.indexOf("const [pitches"));
    expect(visibleListings).toMatch(/\.\.\.catalogue,\s*\.\.\.privateListings\.filter\(/);
  });

  it("filters the public catalogue by coordinates without changing its source records", () => {
    const near = { id: "near", coordinates: "POINT(121.0215 14.5547)" };
    const far = { id: "far", coordinates: "POINT(123.8854 10.3157)" };
    const unlocated = { id: "unlocated", coordinates: null };
    const source = [near, far, unlocated];
    expect(catalogueInRadius(source, { radiusKm: 5, centerLng: 121.0215, centerLat: 14.5547 })).toEqual([near]);
    expect(source).toEqual([near, far, unlocated]);
  });
});
