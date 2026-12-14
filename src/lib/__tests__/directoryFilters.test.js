import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  directoryPhotoSrcSet,
  parsePriceAmount,
  formatCompactPhp,
  getCandidatePrices,
  getPropertyFloorSqm,
  getUnitFloorSqm,
  getPropertyCapacity,
  matchesListingPurposes,
  sortDirectoryBuildings,
  sortDirectoryUnits,
} from "../directoryFilters";

const root = process.cwd();
const readSource = (relPath) => fs.readFileSync(path.join(root, relPath), "utf8");

describe("directoryFilters utilities", () => {
  it("offers smaller directory photo widths without enlarging or altering cropped and provider-owned sources", () => {
    const source = "https://images.unsplash.com/photo-123?w=800&fit=crop";
    expect(directoryPhotoSrcSet(source)).toBe(
      "https://images.unsplash.com/photo-123?w=480&fit=crop 480w, https://images.unsplash.com/photo-123?w=720&fit=crop 720w, https://images.unsplash.com/photo-123?w=800&fit=crop 800w",
    );
    expect(directoryPhotoSrcSet(source + "&h=500")).toBeUndefined();
    expect(directoryPhotoSrcSet("https://storage.example.com/signature.jpg")).toBeUndefined();
  });

  it("uses each unit's recorded area and sorts Most Units by parent inventory", () => {
    const smaller = { unit: { size: "750 sqm" }, parent: { floor_sqm: 1500, units_inventory: [{}] } };
    const larger = { unit: { floor_sqm: 1500 }, parent: { units_inventory: [{}, {}] } };
    expect(getUnitFloorSqm(smaller.unit)).toBe(750);
    expect(getUnitFloorSqm(larger.unit)).toBe(1500);
    expect(getUnitFloorSqm({ size: 0 })).toBeNull();
    expect(sortDirectoryUnits([smaller, larger], "units_desc")).toEqual([larger, smaller]);
  });

  it("parses PHP strings with currency symbols, commas, and k/m/b suffixes", () => {
    expect(parsePriceAmount("50k")).toBe(50_000);
    expect(parsePriceAmount("₱15M")).toBe(15_000_000);
    expect(parsePriceAmount("1.5B")).toBe(1_500_000_000);
    expect(parsePriceAmount("Php 850/sqm/mo")).toBe(850);
    expect(parsePriceAmount("2,500,000")).toBe(2_500_000);
    expect(parsePriceAmount("")).toBeNull();
    expect(parsePriceAmount("Negotiable")).toBeNull();
  });

  it("formats compact PHP chip labels cleanly", () => {
    expect(formatCompactPhp(50_000)).toBe("₱50k");
    expect(formatCompactPhp(5_000_000)).toBe("₱5M");
    expect(formatCompactPhp(1_500_000_000)).toBe("₱1.5B");
    expect(formatCompactPhp(850)).toBe("₱850");
  });

  it("extracts candidate prices, floor area, and guest capacity cleanly", () => {
    const property = {
      listed_price: "Php 120,000/mo",
      floor_sqm: 0,
      seating_capacity: "120 seats",
      standing_capacity: "200 pax",
      units_inventory: [
        { price: "45k", size: 85, listing_purpose: "lease" },
        { price: "60k", size: 110, details: { nightly_rate: 4500 } },
      ],
    };

    expect(getCandidatePrices(property)).toEqual([120_000, 45_000, 4_500]);
    expect(getPropertyFloorSqm(property)).toBe(110);
    expect(getPropertyCapacity(property)).toBe(200);
  });

  it("matches listing purposes from unit purposes, rate strings, or STR category", () => {
    expect(matchesListingPurposes({ listed_price: "Php 75k/mo" }, ["lease"])).toBe(true);
    expect(matchesListingPurposes({ listed_price: "Php 75k/mo" }, ["sale"])).toBe(false);
    expect(matchesListingPurposes({ spaceCategory: "STR" }, ["short_stay"])).toBe(true);
    expect(
      matchesListingPurposes({ units_inventory: [{ listing_purpose: "flex" }] }, ["flex"])
    ).toBe(true);
  });

  it("sorts buildings by floor area with unknown sqm items pushed to the end", () => {
    const items = [
      { id: "unknown", title: "Unknown Tower", floor_sqm: null },
      { id: "small", title: "Small Suite", floor_sqm: 90 },
      { id: "large", title: "Large Tower", floor_sqm: 1500 },
    ];

    expect(sortDirectoryBuildings(items, "area_desc").map((x) => x.id)).toEqual([
      "large",
      "small",
      "unknown",
    ]);
    expect(sortDirectoryBuildings(items, "area_asc").map((x) => x.id)).toEqual([
      "small",
      "large",
      "unknown",
    ]);
    expect(sortDirectoryBuildings(items, "title_asc").map((x) => x.id)).toEqual([
      "large",
      "small",
      "unknown",
    ]);
  });

  it("wires custom Price Range, Size, Deal Type, and Sort controls in DirectoryClient without exposing card prices", () => {
    const src = readSource("src/app/property/DirectoryClient.js");
    expect(src).toContain("Price Range");
    expect(src).toContain("Min ₱");
    expect(src).toContain("Max ₱");
    expect(src).toContain("Deal Type");
    expect(src).toContain("Size (sqm)");
    expect(src).toContain("directory-sort-select");
    expect(src).toContain("Price intentionally omitted on cards");
  });
});
