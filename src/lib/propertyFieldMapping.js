// ═══════════════════════════════════════════════════════════════
// PROPERTY FIELD MAPPING — editor details → Airtable field names
//
// ⚠️⚠️  THIS FILE IS VENDORED INTO TWO PROJECTS. ⚠️⚠️
//        src/lib/propertyFieldMapping.js                  (main app)
//        mission-control/src/lib/propertyFieldMapping.js  (staff app)
//
// They are SEPARATE Next.js deployments and cannot import across project
// roots, so the file is duplicated on purpose. `propertyFieldMapping.drift.test.js`
// hashes both copies and FAILS if they differ — edit one, copy to the other.
//
// WHY THIS EXISTS (finding W3, 2026-07-30)
// The staff app had its own 140-line Airtable client whose listingFields()
// wrote SIX fields: Title, Location, SpaceTypography, SpaceCategory,
// Approved_For_ScoutIt, Units_JSON, Photos. The main app wrote ~90.
//
// So a staff publish left rent, GLA, building grade, seating capacity, room
// count and every other category spec STALE in Airtable — silently. It is a
// PATCH, so nothing was erased; the values simply stopped tracking Supabase,
// with no error and a listing that still looked published.
//
// Extracting the mapping here and vendoring it means both write paths emit the
// same ~90 fields from the same code.
// ═══════════════════════════════════════════════════════════════

import { EDITOR_DETAIL_ALIASES, resolveDetailKey } from "./detailKeyAliases";
import { categoryKeyFor } from "./propertyFieldRegistry";
import { deriveNumericTwins } from "./numericTwins";

export function toBool(val) {
  if (typeof val === "boolean") return val;
  if (typeof val === "number") return val !== 0 && !Number.isNaN(val);
  if (typeof val === "string") {
    const norm = val.trim().toLowerCase();
    if (
      !norm ||
      [
        "false",
        "no",
        "0",
        "none",
        "n/a",
        "na",
        "null",
        "undefined",
        "not eligible",
        "not available",
        "unchecked",
        "off",
      ].includes(norm)
    ) {
      return false;
    }
    return true;
  }
  return Boolean(val);
}

const FALLBACK_PRICE_FIELD_BY_CATEGORY = {
  residential: { camel: "price", aliases: ["RS_Price", "price"] },
  commercial: { camel: "rentPerSqm", aliases: ["CM_Rent_Per_Sqm", "rentPerSqm"] },
  restaurants: { camel: "rstRent", aliases: ["RST_Rent", "RST_Rent_Per_Month", "rstRent"] },
  restaurant: { camel: "rstRent", aliases: ["RST_Rent", "RST_Rent_Per_Month", "rstRent"] },
  hospitality: { camel: "listedPrice", aliases: ["Listed_Price", "listedPrice"] },
  str: { camel: "nightlyRate", aliases: ["STR_Nightly_Rate", "nightlyRate"] },
  "short-term": { camel: "nightlyRate", aliases: ["STR_Nightly_Rate", "nightlyRate"] },
  venues: { camel: "rentalRate", aliases: ["VEN_Rental_Rate", "rentalRate"] },
  venue: { camel: "rentalRate", aliases: ["VEN_Rental_Rate", "rentalRate"] },
  "venues/events": { camel: "rentalRate", aliases: ["VEN_Rental_Rate", "rentalRate"] },
};

/**
 * Seeds the canonical vertical price key in `details` from top-level `price`
 * when a CSV or AI draft supplied top-level `price` without populating the
 * vertical-specific detail key. Preserves explicit detail values when present.
 */
export function withFallbackVerticalPrice(details, price, category = null) {
  const hasTopPrice =
    price !== undefined && price !== null && String(price).trim() !== "";
  if (!hasTopPrice) return details;

  const base = details && typeof details === "object" ? { ...details } : {};
  const normCat = typeof category === "string" ? category.trim().toLowerCase() : "";
  const spec = FALLBACK_PRICE_FIELD_BY_CATEGORY[normCat];
  if (!spec) return base;

  const categoryKey = categoryKeyFor(category);
  const alreadyHasPrice = Object.entries(base).some(([key, value]) =>
    value != null && String(value).trim() !== "" &&
    (spec.aliases.includes(key) || spec.aliases.includes(resolveDetailKey(key, categoryKey))));
  if (!alreadyHasPrice) {
    base[spec.camel] = normCat === "commercial" ? String(price).trim() : price;
  }
  return base;
}

export function mergePropertySectionDetails(current, changes, category = null) {
  const merged = { ...current, ...changes };
  const categoryKey = categoryKeyFor(category);
  for (const [key, value] of Object.entries(changes)) {
    const canonical = resolveDetailKey(key, categoryKey);
    if (!Object.hasOwn(EDITOR_DETAIL_ALIASES, canonical)) continue;
    for (const existingKey of Object.keys(merged)) {
      if (resolveDetailKey(existingKey, categoryKey) === canonical) merged[existingKey] = value;
    }
  }
  return merged;
}

export function reverseMapCategoryFields(details, category = null) {
  const map = {};
  if (!details) return map;

  // Normalize editor-sourced keys onto the camelCase keys read below. Only
  // fills a camelCase key when it isn't already present, so any existing
  // camelCase writer keeps precedence and nothing regresses.
  const aliased = { ...details };
  for (const editorKey in EDITOR_DETAIL_ALIASES) {
    const camelKey = EDITOR_DETAIL_ALIASES[editorKey];
    if (aliased[editorKey] !== undefined && aliased[camelKey] === undefined) {
      aliased[camelKey] = aliased[editorKey];
    }
  }
  const categoryKey = categoryKeyFor(category);
  for (const [key, value] of Object.entries(details)) {
    const canonical = resolveDetailKey(key, categoryKey);
    if (!Object.hasOwn(EDITOR_DETAIL_ALIASES, canonical)) continue;
    const writerKey = EDITOR_DETAIL_ALIASES[canonical];
    if (aliased[writerKey] === undefined) aliased[writerKey] = value;
  }
  details = aliased;

  // Comma-safe numeric coercion — an owner typing "25,000" must not become null.
  const toNum = (v) => {
    const n = Number(String(v).replace(/[,\s]/g, ""));
    return Number.isFinite(n) && String(v).trim() !== "" ? n : null;
  };

  const cleanStr = (v) => (typeof v === "string" ? v.trim() : v);

  // Preserve descriptive text options while gracefully handling legacy booleans.
  const textOrLegacyBool = (v) => {
    if (typeof v === "boolean") return v;
    if (typeof v === "string") return v.trim();
    return v;
  };

  // A-146: ambiguous camelCase keys shared across categories (capRate →
  // CM+HOSP, power → RST+VEN) wrote EVERY matching column, so a hospitality
  // row polluted commercial filter columns and vice versa. A known category
  // scopes the write; unknown or unscoped callers keep the legacy both-write
  // so nothing that used to land stops landing.
  const WRITER_CATEGORIES = {
    commercial: "commercial",
    residential: "residential",
    str: "str",
    "short-term": "str",
    restaurant: "restaurants",
    restaurants: "restaurants",
    hospitality: "hospitality",
    venue: "venues",
    venues: "venues",
    "venues/events": "venues",
  };
  const writerCategory =
    typeof category === "string" ? WRITER_CATEGORIES[category.trim().toLowerCase()] || null : null;
  const scopedTo = (...names) => !writerCategory || names.includes(writerCategory);

  // Shared
  if (details.beds !== undefined) map.Beds = toNum(details.beds);
  if (details.baths !== undefined) map.Baths = toNum(details.baths);
  if (details.floor_sqm !== undefined) map.FloorSqm = toNum(details.floor_sqm);
  if (details.lot_sqm !== undefined) map.LotSqm = toNum(details.lot_sqm);
  if (details.parking !== undefined) map.Parking = toNum(details.parking);
  if (details.furnishing !== undefined) map.Furnishing = cleanStr(details.furnishing);
  if (details.titleStatus !== undefined) map.TitleStatus = cleanStr(details.titleStatus);
  if (details.amenities !== undefined) {
    // Airtable Amenities is multipleSelects -> needs an array; typecast:true on
    // the write auto-creates any option the owner typed that doesn't exist yet.
    map.Amenities = Array.isArray(details.amenities)
      ? details.amenities.map(cleanStr).filter(Boolean)
      : String(details.amenities).split(",").map((s) => s.trim()).filter(Boolean);
  }
  if (details.enhanced_photos !== undefined || details.enhancedPhotos !== undefined) {
    const ep = details.enhanced_photos || details.enhancedPhotos;
    const urls = Array.isArray(ep)
      ? ep.map(cleanStr).filter(Boolean)
      : typeof ep === "string" && ep.trim()
        ? [ep.trim()]
        : [];
    if (urls.length) map.Enhanced_Photos = urls.join(",");
  }

  // Commercial
  if (details.rentPerSqm !== undefined) map.CM_Rent_Per_Sqm = cleanStr(details.rentPerSqm);
  if (details.totalGLA !== undefined) map.CM_Total_GLA = toNum(details.totalGLA);
  if (details.floorPlate !== undefined) map.CM_Floor_Plate_Sqm = cleanStr(details.floorPlate);
  if (details.buildingGrade !== undefined) map.CM_Building_Grade = cleanStr(details.buildingGrade);
  if (details.handOver !== undefined) map.CM_Hand_Over_Condition = cleanStr(details.handOver);
  if (details.availability !== undefined) map.CM_Availability_Status = cleanStr(details.availability);
  if (details.minLeaseTerm !== undefined) map.CM_Min_Lease_Term = details.minLeaseTerm;
  if (details.certification !== undefined) map.CM_Certification = details.certification;
  if (details.peza !== undefined) map.CM_PEZA = toBool(details.peza);
  if (details.camc !== undefined) map.CM_CAMC_Per_Sqm = details.camc;
  if (details.acCharges !== undefined) map.CM_AC_Charges = details.acCharges;
  if (details.acSystem !== undefined) map.CM_AC_System = details.acSystem;
  if (details.reservedParking !== undefined) map.CM_Reserved_Parking = details.reservedParking;
  if (details.escalation !== undefined) map.CM_Escalation_Rate = details.escalation;
  if (details.fitOut !== undefined) map.CM_Fit_Out_Allowance = details.fitOut;
  if (details.rentFree !== undefined) map.CM_Rent_Free_Period = details.rentFree;
  if (details.parkingRatio !== undefined) map.CM_Parking_Ratio = details.parkingRatio;
  if (details.backupPower !== undefined) map.CM_Backup_Power = details.backupPower;
  if (details.floorLoading !== undefined) map.CM_Floor_Loading = details.floorLoading;
  if (details.internet !== undefined) map.CM_Internet_Providers = details.internet;
  if (details.availableUnits !== undefined) map.CM_Available_Units_Summary = details.availableUnits;

  // Keep the filterable numbers in step with the display strings above.
  // Without this, editing "Php 850/sqm/mo" to "Php 1,200/sqm/mo" updated the
  // page but left CM_Rent_From at 850, so the listing kept matching a
  // "under ₱1,000" filter. See numericTwins.js for the parsing traps.
  Object.assign(map, deriveNumericTwins(details));
  if (details.towersZones !== undefined) map.CM_Towers_Zones = details.towersZones;
  if (details.capRate !== undefined && scopedTo("commercial")) map.CM_Cap_Rate = toNum(details.capRate);
  if (details.noi !== undefined) map.CM_NOI = toNum(details.noi);
  if (details.listedPrice !== undefined) map.Listed_Price = details.listedPrice;

  // Residential
  if (details.price !== undefined) map.RS_Price = toNum(details.price);
  if (details.floorLevel !== undefined) map.RS_Floor_Level = details.floorLevel;
  if (details.view !== undefined) map.RS_View = details.view;
  if (details.assocDues !== undefined) map.RS_Assoc_Dues = toNum(details.assocDues);
  if (details.turnoverDate !== undefined) map.RS_Turnover_Date = details.turnoverDate;
  if (details.studio !== undefined) map.RS_Studio_Flag = toBool(details.studio);
  if (details.petPolicy !== undefined) map.RS_Pet_Policy = details.petPolicy;
  if (details.pricePerSqm !== undefined) map.RS_Price_Per_Sqm = toNum(details.pricePerSqm);
  if (details.paymentTerms !== undefined) map.RS_Payment_Terms = details.paymentTerms;

  // STR
  if (details.nightlyRate !== undefined) map.STR_Nightly_Rate = toNum(details.nightlyRate);
  if (details.maxGuests !== undefined) map.STR_Max_Guests = toNum(details.maxGuests);
  if (details.rating !== undefined) map.STR_Avg_Rating = toNum(details.rating);
  if (details.bedrooms !== undefined) map.Beds = toNum(details.bedrooms);
  if (details.bathrooms !== undefined) map.Baths = toNum(details.bathrooms);
  if (details.minStay !== undefined) map.STR_Min_Stay_Nights = toNum(details.minStay);
  if (details.checkInOut !== undefined) map.STR_Check_In_Out = details.checkInOut;
  if (details.weekendRate !== undefined) map.STR_Weekend_Rate = toNum(details.weekendRate);
  if (details.bedConfig !== undefined) map.STR_Bed_Config = details.bedConfig;
  if (details.selfCheckIn !== undefined) map.STR_Self_Check_In = toBool(details.selfCheckIn);
  if (details.houseRules !== undefined) map.STR_House_Rules = details.houseRules;
  if (details.cancellation !== undefined) map.STR_Cancellation_Policy = details.cancellation;
  if (details.permit !== undefined) map.STR_Permit_Accreditation = details.permit;
  if (details.wifiSpeed !== undefined) map.STR_WiFi_Speed = details.wifiSpeed;
  if (details.cleaningFee !== undefined) map.STR_Cleaning_Fee = toNum(details.cleaningFee);

  // Restaurant
  if (details.floorArea !== undefined) map.FloorSqm = toNum(details.floorArea);
  if (details.seating !== undefined) map.RST_Seating_Capacity = toNum(details.seating);
  if (details.kitchen !== undefined) map.RST_Kitchen_Condition = details.kitchen;
  if (details.footTraffic !== undefined) map.RST_Foot_Traffic = details.footTraffic;
  if (details.frontage !== undefined) map.RST_Frontage = details.frontage;
  if (details.indoorOutdoor !== undefined) map.Indoor_Outdoor = details.indoorOutdoor;
  if (details.previousUse !== undefined) map.RST_Previous_Use = details.previousUse;
  if (details.hoodExhaust !== undefined) map.RST_Hood_Exhaust = toBool(details.hoodExhaust);
  if (details.greaseTrap !== undefined) map.RST_Grease_Trap = toBool(details.greaseTrap);
  if (details.gasLine !== undefined) map.RST_Gas_Line = toBool(details.gasLine);
  if (details.power !== undefined && scopedTo("restaurants")) map.RST_Power_Capacity = details.power;
  if (details.delivery !== undefined) map.RST_Delivery_Access = textOrLegacyBool(details.delivery);
  if (details.liquor !== undefined) map.RST_Liquor_License = textOrLegacyBool(details.liquor);
  if (details.zoning !== undefined) map.RST_FB_Zoning_Permit = details.zoning;
  if (details.ceiling !== undefined) map.CeilingHeight = details.ceiling;
  if (details.turnover !== undefined) map.RST_Turnover_Condition = details.turnover;
  // parking already mapped above; scope Guest_Parking strictly to restaurant/venue verticals
  if (details.parking !== undefined && scopedTo("restaurants", "venues")) map.Guest_Parking = details.parking;
  if (details.rstRent !== undefined) map.RST_Rent = toNum(details.rstRent);
  if (details.rstDues !== undefined) map.RST_Dues_CUSA = toNum(details.rstDues);

  // Hospitality
  if (details.rooms !== undefined) map.HOSP_Room_Count = toNum(details.rooms);
  if (details.stars !== undefined) map.HOSP_Star_Rating = toNum(details.stars);
  if (details.operator !== undefined) map.HOSP_Operator_Brand = details.operator;
  if (details.roomTypes !== undefined) map.HOSP_Room_Types = details.roomTypes;
  if (details.fbOutlets !== undefined) map.HOSP_FB_Outlets = toNum(details.fbOutlets);
  if (details.functionRooms !== undefined) map.HOSP_Function_Rooms = toNum(details.functionRooms);
  if (details.yearRenovated !== undefined) map.HOSP_Year_Built_Renovated = details.yearRenovated;
  if (details.adr !== undefined) map.HOSP_ADR = toNum(details.adr);
  if (details.occupancy !== undefined) map.HOSP_Occupancy_Rate = toNum(details.occupancy);
  if (details.revpar !== undefined) map.HOSP_RevPAR = toNum(details.revpar);
  if (details.capRate !== undefined && scopedTo("hospitality")) map.HOSP_Cap_Rate = toNum(details.capRate);
  if (details.gfa !== undefined) map.HOSP_GFA = toNum(details.gfa);
  if (details.landArea !== undefined) map.HOSP_Land_Area = toNum(details.landArea);

  // Venue
  if (details.seated !== undefined) map.VEN_Capacity_Seated = toNum(details.seated);
  if (details.standing !== undefined) map.VEN_Capacity_Standing = toNum(details.standing);
  if (details.floorArea !== undefined && map.FloorSqm === undefined) map.FloorSqm = toNum(details.floorArea);
  if (details.rentalRate !== undefined) map.VEN_Rental_Rate = toNum(details.rentalRate);
  if (details.minHours !== undefined) map.VEN_Min_Booking_Hours = toNum(details.minHours);
  if (details.aircon !== undefined) map.VEN_Air_Conditioning = textOrLegacyBool(details.aircon);
  if (details.catering !== undefined) map.VEN_Catering_Policy = details.catering;
  if (details.layouts !== undefined) map.VEN_Layout_Configs = details.layouts;
  else if (details.layout !== undefined && scopedTo("venues")) map.VEN_Layout_Configs = details.layout;
  if (details.av !== undefined) map.VEN_AV_Equipment = details.av;
  if (details.power !== undefined && scopedTo("venues")) map.VEN_Power_Capacity = details.power;
  if (details.accessibility !== undefined) map.VEN_Accessibility = details.accessibility;
  if (details.noiseCurfew !== undefined) map.VEN_Noise_Curfew = details.noiseCurfew;
  if (details.venRateBasis !== undefined) map.VEN_Rate_Basis = details.venRateBasis;

  return map;
}
