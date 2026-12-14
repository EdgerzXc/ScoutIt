/**
 * Pure filter, parser, and sort helpers for the Space Directory (`/property`).
 *
 * All functions are side-effect free and used both client-side and in Vitest.
 * Compliance note: internal numeric prices power range filters only and are
 * never displayed on directory cards (asking prices live in "Your Move").
 */

const SUFFIX_MULTIPLIERS = {
  k: 1_000,
  m: 1_000_000,
  b: 1_000_000_000,
};

/**
 * Parses numeric or string PHP amounts including shorthand suffixes (50k, 15M, 1.5B).
 * E.g. "Php 850/sqm/mo" -> 850, "₱50k" -> 50000, "15M" -> 15000000.
 *
 * @param {number|string|null|undefined} raw
 * @returns {number|null}
 */
export function parsePriceAmount(raw) {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw >= 0 ? raw : null;
  }

  const cleaned = String(raw).replace(/,/g, "").trim();
  if (!cleaned) return null;

  const match = cleaned.match(/(\d+(?:\.\d+)?)(?:\s*([kmb])(?=$|[^a-z]))?/i);
  if (!match) return null;

  const base = Number(match[1]);
  if (!Number.isFinite(base) || base < 0) return null;

  const suffix = match[2] ? match[2].toLowerCase() : "";
  const mult = SUFFIX_MULTIPLIERS[suffix] || 1;
  const result = base * mult;
  return Number.isFinite(result) ? result : null;
}

/**
 * Parses user-typed numeric filter bounds (price or floor area).
 *
 * @param {number|string|null|undefined} raw
 * @returns {number|null}
 */
export function parseNumericInput(raw) {
  return parsePriceAmount(raw);
}

/**
 * Formats a compact PHP label for active filter chips ("₱50k", "₱5M", "₱1.5B").
 *
 * @param {number} value
 * @returns {string}
 */
export function formatCompactPhp(value) {
  if (!Number.isFinite(value) || value < 0) return "";
  const trimZero = (numStr) => numStr.replace(/\.0$/, "");
  if (value >= 1_000_000_000) {
    return `₱${trimZero((value / 1_000_000_000).toFixed(1))}B`;
  }
  if (value >= 1_000_000) {
    return `₱${trimZero((value / 1_000_000).toFixed(1))}M`;
  }
  if (value >= 1_000) {
    return `₱${trimZero((value / 1_000).toFixed(1))}k`;
  }
  return `₱${Math.round(value)}`;
}

/**
 * Collects all comparable numeric prices for a property (parent listed price
 * plus matching child units' rates).
 *
 * @param {object} property
 * @param {string[]} [selectedSectors]
 * @param {Function|null} [matchesUnitCategoryFn]
 * @returns {number[]}
 */
export function getCandidatePrices(property, selectedSectors = [], matchesUnitCategoryFn = null) {
  if (!property) return [];
  const prices = [];
  const pPrice = parsePriceAmount(property.listed_price);
  if (pPrice !== null) prices.push(pPrice);

  const units = Array.isArray(property.units_inventory) ? property.units_inventory : [];
  for (const unit of units) {
    if (
      Array.isArray(selectedSectors) &&
      selectedSectors.length > 0 &&
      typeof matchesUnitCategoryFn === "function" &&
      !matchesUnitCategoryFn(unit, property, selectedSectors)
    ) {
      continue;
    }
    const unitPrice = parsePriceAmount(unit?.details?.nightly_rate) ?? parsePriceAmount(unit?.price);
    if (unitPrice !== null) prices.push(unitPrice);
  }
  return prices;
}

/**
 * Extracts floor area in sqm from a property or its largest unit.
 *
 * @param {object} property
 * @returns {number|null}
 */
export function getPropertyFloorSqm(property) {
  if (!property) return null;
  const direct = parsePriceAmount(property.floor_sqm);
  if (direct !== null && direct > 0) return direct;

  const units = Array.isArray(property.units_inventory) ? property.units_inventory : [];
  let maxUnitSqm = null;
  for (const unit of units) {
    const val = getUnitFloorSqm(unit);
    if (val !== null) {
      maxUnitSqm = maxUnitSqm === null ? val : Math.max(maxUnitSqm, val);
    }
  }
  return maxUnitSqm;
}

export function getUnitFloorSqm(unit) {
  const area = parsePriceAmount(unit?.size ?? unit?.floor_sqm);
  return area > 0 ? area : null;
}

export function directoryPhotoSrcSet(source) {
  if (typeof source !== "string" || !source.startsWith("https://images.unsplash.com/") || !URL.canParse(source)) {
    return undefined;
  }
  const url = new URL(source);
  if (url.searchParams.has("h")) return undefined;

  const originalWidth = Number(url.searchParams.get("w"));
  const maxWidth = originalWidth > 0 ? Math.min(originalWidth, 1440) : 1440;
  if (maxWidth <= 480) return undefined;

  return [...[480, 720, 1080].filter((width) => width < maxWidth), maxWidth]
    .map((width) => {
      url.searchParams.set("w", width);
      return `${url.href} ${width}w`;
    })
    .join(", ");
}

/**
 * Extracts maximum seating, standing, or room hosting capacity as a positive integer.
 *
 * @param {object} property
 * @returns {number|null}
 */
export function getPropertyCapacity(property) {
  if (!property) return null;
  const rawFields = [
    property.seating_capacity,
    property.standing_capacity,
    property.hosting_capacity,
  ];
  let maxCap = null;
  for (const raw of rawFields) {
    if (raw === null || raw === undefined || raw === "") continue;
    const match = String(raw).replace(/,/g, "").match(/\d+/);
    if (!match) continue;
    const parsed = Number(match[0]);
    if (Number.isFinite(parsed) && parsed > 0) {
      maxCap = maxCap === null ? parsed : Math.max(maxCap, parsed);
    }
  }
  return maxCap;
}

/**
 * Infers listing deal purposes ("lease" | "sale" | "short_stay" | "flex") from
 * unit purposes, active offerings, price string cadence, or category.
 *
 * @param {object} property
 * @param {string[]} [selectedPurposes]
 * @returns {boolean}
 */
export function matchesListingPurposes(property, selectedPurposes = []) {
  if (!Array.isArray(selectedPurposes) || selectedPurposes.length === 0) return true;
  if (!property) return false;

  const detected = new Set();
  const addPurpose = (raw) => {
    const val = String(raw || "").toLowerCase().trim();
    if (!val) return;
    if (val === "lease" || val.includes("lease") || val.includes("rent") || val.includes("/mo")) {
      detected.add("lease");
    }
    if (val === "sale" || val.includes("sale") || val.includes("buy")) {
      detected.add("sale");
    }
    if (val === "short_stay" || val.includes("short") || val.includes("night") || val === "str") {
      detected.add("short_stay");
    }
    if (val === "flex" || val.includes("flex") || val.includes("cowork")) {
      detected.add("flex");
    }
  };

  const units = Array.isArray(property.units_inventory) ? property.units_inventory : [];
  for (const u of units) {
    addPurpose(u?.listing_purpose || u?.listingPurpose);
    addPurpose(u?.unit_category || u?.unitCategory);
  }

  const offerings = Array.isArray(property.active_offerings) ? property.active_offerings : [];
  for (const off of offerings) {
    addPurpose(off);
  }

  addPurpose(property.price_status);
  addPurpose(property.listed_price);

  if (String(property.spaceCategory || "").toUpperCase() === "STR") {
    detected.add("short_stay");
  }

  // When a commercial or residential parent has a high total price and no /mo cue, infer sale.
  const priceText = String(property.listed_price || "").toLowerCase();
  const parsed = parsePriceAmount(property.listed_price);
  if (parsed !== null && parsed >= 2_000_000 && !priceText.includes("/mo") && !priceText.includes("night")) {
    detected.add("sale");
  }

  if (detected.size === 0) return false;
  return selectedPurposes.some((p) => detected.has(p));
}

export const SIZE_PRESETS = Object.freeze([
  { id: "under_100", label: "< 100 sqm", min: "", max: "100" },
  { id: "100_500", label: "100-500", min: "100", max: "500" },
  { id: "500_plus", label: "500+ sqm", min: "500", max: "" },
]);

export const SORT_OPTIONS = Object.freeze([
  { value: "default", label: "Recommended" },
  { value: "area_desc", label: "Largest Area" },
  { value: "area_asc", label: "Smallest Area" },
  { value: "units_desc", label: "Most Units" },
  { value: "title_asc", label: "Name (A-Z)" },
]);

/**
 * Non-mutating sort of directory building cards. Unknown areas sort last.
 *
 * @param {Array<object>} items
 * @param {string} sortBy
 * @returns {Array<object>}
 */
export function sortDirectoryBuildings(items = [], sortBy = "default") {
  const list = [...items];
  if (sortBy === "area_desc") {
    return list.sort((a, b) => {
      const sa = getPropertyFloorSqm(a);
      const sb = getPropertyFloorSqm(b);
      if (sa === null && sb === null) return 0;
      if (sa === null) return 1;
      if (sb === null) return -1;
      return sb - sa;
    });
  }
  if (sortBy === "area_asc") {
    return list.sort((a, b) => {
      const sa = getPropertyFloorSqm(a);
      const sb = getPropertyFloorSqm(b);
      if (sa === null && sb === null) return 0;
      if (sa === null) return 1;
      if (sb === null) return -1;
      return sa - sb;
    });
  }
  if (sortBy === "units_desc") {
    return list.sort((a, b) => (b.units_inventory?.length || 0) - (a.units_inventory?.length || 0));
  }
  if (sortBy === "title_asc") {
    return list.sort((a, b) => String(a.title || "").localeCompare(String(b.title || "")));
  }
  return list;
}

/**
 * Non-mutating sort of flattened unit entries (`{ parent, unit, id }`).
 *
 * @param {Array<object>} entries
 * @param {string} sortBy
 * @returns {Array<object>}
 */
export function sortDirectoryUnits(entries = [], sortBy = "default") {
  const list = [...entries];
  const getUnitSqm = (entry) => getUnitFloorSqm(entry?.unit);
  const getUnitTitle = (entry) => entry?.unit?.name || entry?.parent?.title || "";

  if (sortBy === "area_desc") {
    return list.sort((a, b) => {
      const sa = getUnitSqm(a);
      const sb = getUnitSqm(b);
      if (sa === null && sb === null) return 0;
      if (sa === null) return 1;
      if (sb === null) return -1;
      return sb - sa;
    });
  }
  if (sortBy === "area_asc") {
    return list.sort((a, b) => {
      const sa = getUnitSqm(a);
      const sb = getUnitSqm(b);
      if (sa === null && sb === null) return 0;
      if (sa === null) return 1;
      if (sb === null) return -1;
      return sa - sb;
    });
  }
  if (sortBy === "title_asc") {
    return list.sort((a, b) => String(getUnitTitle(a)).localeCompare(String(getUnitTitle(b))));
  }
  if (sortBy === "units_desc") {
    return list.sort((a, b) => (b.parent.units_inventory?.length || 0) - (a.parent.units_inventory?.length || 0));
  }
  return list;
}
