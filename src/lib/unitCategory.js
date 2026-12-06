// A-154 Pillar 2 — unit-category vocabulary. One module owns the set of
// identities a child space may carry, distinct from the parent building's
// single SpaceCategory (owner decision 2026-09-18: "main property has one
// identity but units shall be able to have different unit identity").
//
// Pure constants + predicates, no UI and no imports — the schema columns
// (unit_category, listing_purpose on property_units) land via migration
// O-004 item 8; this module is the contract the build codes against so the
// vocabulary cannot drift per call site (Standing Rule 14: the test is part
// of the change).

export const UNIT_CATEGORIES = Object.freeze([
  "residential_lease",
  "residential_sale",
  "str",
  "commercial_flex",
  "fastfood",
  "restaurant",
  "cafe",
  "retail",
  "kiosk",
  "services",
  "entertainment",
]);

export const LISTING_PURPOSES = Object.freeze([
  "lease",
  "sale",
  "short_stay",
  "flex",
]);

export const LISTING_PURPOSE_LABELS = Object.freeze({
  lease: "For Lease",
  sale: "For Sale",
  short_stay: "Short Stay",
  flex: "Flex",
});

export const UNIT_CATEGORY_LABELS = Object.freeze({
  residential_lease: "Residential lease",
  residential_sale: "Residential sale",
  str: "Short-term rental",
  commercial_flex: "Commercial flex",
  fastfood: "Fast Food / Quick Service",
  restaurant: "Restaurant / Dining",
  cafe: "Café / Beverage",
  retail: "Retail Store",
  kiosk: "Kiosk / Pop-up",
  services: "Services / Clinic",
  entertainment: "Entertainment / Leisure",
});

export const UNIT_SECTORS = Object.freeze({
  food_and_dining: Object.freeze({
    label: "Food & Dining",
    categories: Object.freeze(["fastfood", "restaurant", "cafe"]),
  }),
  retail_and_shopping: Object.freeze({
    label: "Retail & Shopping",
    categories: Object.freeze(["retail", "kiosk"]),
  }),
  services_and_wellness: Object.freeze({
    label: "Services & Wellness",
    categories: Object.freeze(["services", "commercial_flex"]),
  }),
  entertainment_and_leisure: Object.freeze({
    label: "Entertainment & Leisure",
    categories: Object.freeze(["entertainment"]),
  }),
  residential: Object.freeze({
    label: "Residential & Living",
    categories: Object.freeze(["residential_lease", "residential_sale", "str"]),
  }),
});

export function isUnitCategory(value) {
  return UNIT_CATEGORIES.includes(value);
}

export function isStrCategory(value) {
  return value === "str";
}

export function unitCategoryLabel(value) {
  return UNIT_CATEGORY_LABELS[value] ?? null;
}

export function listingPurposeLabel(value) {
  return LISTING_PURPOSE_LABELS[value] ?? null;
}

// STR nightly figures must never fall into the asset-sale PRICE_BANDS
// (DirectoryClient Entry/Mid/Premium/Trophy); this predicate is the seam
// Pillar 5's adaptive bands switch on.
export function usesNightlyPricing(unitCategory) {
  return unitCategory === "str";
}

// A-154 Pillar 5: Adaptive price bands (internal PHP limits for qualitative filtering)
export const ASSET_PRICE_BANDS = Object.freeze([
  { label: "Entry",   min: 0,        max: 1000000 },
  { label: "Mid",     min: 1000000,  max: 10000000 },
  { label: "Premium", min: 10000000, max: 50000000 },
  { label: "Trophy",  min: 50000000, max: Infinity },
]);

export const STR_PRICE_BANDS = Object.freeze([
  { label: "Under ₱3,000 / night", min: 0,     max: 3000 },
  { label: "₱3,000 – ₱6,000 / night", min: 3000,  max: 6000 },
  { label: "₱6,000 – ₱12,000 / night", min: 6000, max: 12000 },
  { label: "₱12,000+ / night", min: 12000, max: Infinity },
]);

export const LEASE_PRICE_BANDS = Object.freeze([
  { label: "Under ₱50k / mo", min: 0,      max: 50000 },
  { label: "₱50k – ₱100k / mo", min: 50000,  max: 100000 },
  { label: "₱100k – ₱250k / mo", min: 100000, max: 250000 },
  { label: "₱250k+ / mo", min: 250000, max: Infinity },
]);

/**
 * Returns the adaptive price bands based on selected sectors.
 * STR filter -> nightly rates; Residential lease -> monthly rent; otherwise asset sales.
 */
export function getAdaptivePriceBands(sectors = []) {
  if (!Array.isArray(sectors) || sectors.length === 0) return ASSET_PRICE_BANDS;
  if (sectors.includes("STR")) return STR_PRICE_BANDS;
  if (sectors.includes("Residential")) return LEASE_PRICE_BANDS;
  return ASSET_PRICE_BANDS;
}

const FOOD_CATEGORIES = new Set(["fastfood", "restaurant", "cafe"]);
const RETAIL_CATEGORIES = new Set(["retail", "kiosk"]);
const COMMERCIAL_UNIT_CATEGORIES = new Set([
  "office",
  "commercial_flex",
  "retail",
  "kiosk",
  "fastfood",
  "restaurant",
  "cafe",
  "services",
  "entertainment",
]);

function normalizeSectorName(sector) {
  return sector === "Venues/Events" ? "Venues" : sector;
}

function unitCategoryMatchesSector(rawUnitCategory, sector) {
  const uCat = String(rawUnitCategory || "").toLowerCase();
  if (!uCat) return false;
  const sec = normalizeSectorName(sector);
  if (sec === "STR") return uCat === "str" || uCat === "short_term_rental";
  if (sec === "Residential") return uCat.includes("residential") || uCat === "lease" || uCat === "sale";
  if (sec === "Commercial") return uCat.includes("commercial") || COMMERCIAL_UNIT_CATEGORIES.has(uCat);
  if (sec === "Food & Dining" || sec === "Dining" || sec === "F&B" || sec === "Restaurants") return FOOD_CATEGORIES.has(uCat);
  if (sec === "Retail & Shopping" || sec === "Retail" || sec === "Shopping") return RETAIL_CATEGORIES.has(uCat);
  if (sec === "Venues") return uCat === "entertainment" || uCat.includes("venue");
  if (sec === "Hospitality") return uCat === "str" || uCat.includes("hospitality");
  return uCat === sec.toLowerCase();
}

/**
 * Multi-Category matching predicate (A-154 Pillar 5).
 * Matches parent property category, active_offerings array, or child units_inventory categories.
 */
export function matchesPropertyCategory(property, selectedSectors = []) {
  if (!selectedSectors || selectedSectors.length === 0) return true;
  if (!property) return false;

  const mapped = selectedSectors.map(normalizeSectorName);
  const pCat = property.spaceCategory || "";
  const offerings = Array.isArray(property.active_offerings)
    ? property.active_offerings
    : (Array.isArray(property.Active_Offerings) ? property.Active_Offerings : []);

  const units = Array.isArray(property.units_inventory) ? property.units_inventory : [];

  return mapped.some((sec) => {
    // 1. Direct parent SpaceCategory match
    if (pCat === sec) return true;
    // 2. Airtable Active_Offerings multi-select match
    if (offerings.includes(sec)) return true;
    // 3. Child unit inventory category match
    return units.some((u) => unitCategoryMatchesSector(u?.unit_category || u?.unitCategory, sec));
  });
}

/**
 * Unit-level category predicate for mixed-use Buildings vs Suites & Stays views.
 * Uses the child unit's explicit unit_category when set; otherwise inherits
 * the parent building's primary spaceCategory.
 */
export function matchesUnitCategory(unit, parentProperty, selectedSectors = []) {
  if (!selectedSectors || selectedSectors.length === 0) return true;
  if (!unit && !parentProperty) return false;

  const explicitUnitCategory = unit?.unit_category || unit?.unitCategory || "";
  if (explicitUnitCategory) {
    return selectedSectors.some((sec) => unitCategoryMatchesSector(explicitUnitCategory, sec));
  }

  const pCat = parentProperty?.spaceCategory || "";
  if (!pCat) return false;
  return selectedSectors.map(normalizeSectorName).includes(pCat);
}

