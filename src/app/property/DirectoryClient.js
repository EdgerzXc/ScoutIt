"use client";

// `Suspense` deliberately NOT imported here — the boundary now lives in the
// SERVER shell (./page.js) so the crawler receives resolved markup. Putting one
// back in this file would recreate the client-only boundary that made /property
// serve "LOADING DIRECTORY LEDGER..." to Google. See page.js header.
import { useCallback, useState, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Building2, DoorOpen, MapPin, SlidersHorizontal, X, RotateCcw } from "lucide-react";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import ReactionButtons from "@/components/ui/ReactionButtons";
import InfoTip from "@/components/ui/InfoTip";
import { useModalDialog } from "@/components/ui/useModalDialog";
import ImagePlaceholder from "@/components/ui/ImagePlaceholder";
import ProvenanceBadge from "@/components/ui/ProvenanceBadge";
import dynamic from "next/dynamic";
const InteractiveRadiusMap = dynamic(() => import("@/components/property/InteractiveRadiusMap"), { 
  ssr: false, 
  loading: () => <div style={{ height: 400, background: "var(--surface)", display: "flex", alignItems: "center", justifyContent: "center" }}><span style={{ fontFamily: "var(--font-mono)", color: "var(--accent)" }}>LOADING RADAR...</span></div>
});

import AtmosphereBackground from "@/components/ui/AtmosphereBackground";
const ComparisonMatrix = dynamic(() => import("@/components/property/ComparisonMatrix"), { ssr: false });
import "./property.css";
import { formatCatalogErrorMessage, loadPublicCatalog } from "../../lib/cms/publicCatalog";
import { matchesPropertyCategory, matchesUnitCategory, getAdaptivePriceBands, unitCategoryLabel, LISTING_PURPOSES, LISTING_PURPOSE_LABELS } from "@/lib/unitCategory";
import {
  directoryPhotoSrcSet,
  parsePriceAmount,
  parseNumericInput,
  formatCompactPhp,
  getCandidatePrices,
  getPropertyFloorSqm,
  getUnitFloorSqm,
  getPropertyCapacity,
  matchesListingPurposes,
  SIZE_PRESETS,
  SORT_OPTIONS,
  sortDirectoryBuildings,
  sortDirectoryUnits,
} from "@/lib/directoryFilters";
import { isBuildingShell } from "@/lib/buildingShell";
import { useSimpleMode } from "@/hooks/useSimpleMode";
import { directorySecondaryCollapsed } from "@/lib/simpleModeSurfaces";
import SimpleDetail from "@/components/ui/SimpleDetail";

const DIRECTORY_PHOTO_SIZES = "(max-width: 768px) 94vw, (max-width: 900px) 45vw, 480px";

const DIRECTORY_AMBIENT_CONTEXT = Object.freeze({
  key: "directory:metro-manila",
  source: "property",
  latitude: 14.5492,
  longitude: 121.0494,
  shortName: "METRO MANILA",
});


// Carry the category-spec + price fields through the card mappers (the source
// objects have them; the old mappers cherry-picked them away). Spread into each
// card literal so cards can render category-aware specs + SOP §9 price.
function cardExtras(p) {
  return {
    listed_price:      p.listed_price || "",
    price_status:      p.price_status || "",
    price_verified_by: p.price_verified_by || "",
    cat:               p.cat || null,
    seating_capacity:  p.seating_capacity || "",
    standing_capacity: p.standing_capacity || "",
    hosting_capacity:  p.hosting_capacity || "",
    accommodations:    p.accommodations || "",
    kitchen_grade:     p.kitchen_grade || "",
    setup_grade:       p.setup_grade || "",
    units_inventory:   p.units_inventory || [],
    active_offerings:  p.active_offerings || p.Active_Offerings || [],
  };
}

// Single card mapper (replaces 4 near-duplicate inline literals). cat is the
// resolved SpaceCategory; fallbackHook keeps each call site's original copy.
function toCard(p, cat, fallbackHook) {
  return {
    id:            p.id ?? p.slug,
    slug:          p.slug || p.id,
    title:         p.title,
    city:          p.city || "",
    location:      p.location || "",
    spaceCategory: cat,
    tenure:        p.tenure || "",
    aestheticTag:  p.aestheticTag || null,
    beds:          p.beds,
    baths:         p.baths,
    floor_sqm:     p.floor_sqm,
    image:         (typeof (p.image || p.photos?.[0]) === "string" ? (p.image || p.photos?.[0]).trim() : ""),
    hook:          p.hook || fallbackHook,
    is_sample:     p.is_sample === true,
    is_building_shell: isBuildingShell(p),
    ...cardExtras(p),
  };
}

// COMPLIANCE: no price is shown on directory cards. All monetary values render
// ONLY in the property page's "Your Move" section (real-estate-law compliance).

// Category-appropriate card specs (offices show grade, restaurants seating,
// venues capacity, etc.) instead of residential beds/sqm for everything.
// NOTE: never push a monetary value here — money belongs only in "Your Move".
function getCardSpecBadges(p) {
  const cat = (p.spaceCategory || "").toLowerCase();
  const out = [];
  const sqm = p.floor_sqm > 0 ? `${p.floor_sqm} sqm` : null;
  if (cat.includes("commercial") || cat.includes("office") || cat.includes("retail")) {
    const c = p.cat?.commercial;
    // No rent on cards — money is "Your Move" only.
    if (c?.buildingGrade) out.push(c.buildingGrade);
    if (sqm) out.push(sqm);
  } else if (cat.includes("restaurant") || cat.includes("culinary")) {
    if (p.seating_capacity) out.push(`${p.seating_capacity} seats`);
    if (sqm) out.push(sqm);
  } else if (cat.includes("venue") || cat.includes("event")) {
    if (p.seating_capacity) out.push(String(p.seating_capacity));
    else if (p.standing_capacity) out.push(`${p.standing_capacity} pax`);
    if (sqm) out.push(sqm);
  } else if (cat.includes("hospitality")) {
    if (p.hosting_capacity) out.push(`${p.hosting_capacity} keys`);
    if (p.accommodations) out.push(String(p.accommodations));
  } else if (cat.includes("str")) {
    if (p.beds > 0) out.push(`${p.beds} BR`);
    if (p.accommodations) out.push(String(p.accommodations));
    if (sqm) out.push(sqm);
  } else {
    if (p.beds > 0) out.push(`${p.beds} Beds`);
    if (p.baths > 0) out.push(`${p.baths} Baths`);
    if (sqm) out.push(sqm);
  }
  return out;
}

// Internal-only: first number group in a price string ("Php 850/sqm/mo" → 850).
// Used solely to bucket a listing into a qualitative band. NEVER rendered —
// money is "Your Move" only (compliance).
function parsePrice(str) {
  return parsePriceAmount(str);
}

// Qualitative price bands. Thresholds (PHP) are internal filter logic; only the
// `label` is ever shown to users — no peso amounts appear in the UI (compliance).
const PRICE_BANDS = [
  { label: "Entry",   min: 0,        max: 1000000 },
  { label: "Mid",     min: 1000000,  max: 10000000 },
  { label: "Premium", min: 10000000, max: 50000000 },
  { label: "Trophy",  min: 50000000, max: Infinity },
];

// Fast category rail mapping (A-192)
const sectors = ["Residential", "Commercial", "STR", "Hospitality", "Restaurants", "Venues/Events"];
const FAST_CATEGORIES = [
  { label: "All Spaces", sector: null },
  { label: "Residences", sector: "Residential" },
  { label: "Offices", sector: "Commercial" },
  { label: "F&B & Retail", sector: "Restaurants" },
  { label: "Event Venues", sector: "Venues/Events" },
  { label: "STR & Stays", sector: "STR" },
  { label: "Hospitality", sector: "Hospitality" },
];

const DEFAULT_FILTERS = {
  selectedLocations: [], selectedAesthetics: [], searchQuery: "",
  radius: "any", centerLng: 121.0215, centerLat: 14.5547,
  selectedPriceBands: [], priceMinInput: "", priceMaxInput: "",
  selectedPurposes: [], sqmMinInput: "", sqmMaxInput: "", minCapacityInput: "",
  onlyWithUnits: false, onlyWithPhotos: false, selectedBuildingGrades: [], selectedBeds: [],
};

function readSector(type) {
  const key = type.toLowerCase();
  if (key === "venues" || key === "events") return "Venues/Events";
  return sectors.find((sector) => sector.toLowerCase() === key);
}

function useDirectoryFilters() {
  const params = useSearchParams();
  const selectedSectors = useMemo(() => (
    [...new Set(params.getAll("type").map(readSector).filter(Boolean))]
  ), [params]);
  const granularity = params.get("view") === "units" ? "units" : "buildings";
  const sortBy = SORT_OPTIONS.find(({ value }) => value === params.get("sort"))?.value ?? "default";
  const urlQuery = (params.get("q") || "").trim();
  const defaultWithUrl = useMemo(
    () => (urlQuery ? { ...DEFAULT_FILTERS, searchQuery: urlQuery } : DEFAULT_FILTERS),
    [urlQuery]
  );
  const [entryFilters, setFilters] = useState(null);
  const filters = entryFilters ?? defaultWithUrl;

  useEffect(() => {
    const saved = window.history.state?.scoutitDirectory;
    if (saved) {
      const hasSavedQuery = typeof saved.searchQuery === "string";
      const urlQueryChanged =
        typeof saved.urlQuery === "string" && saved.urlQuery !== urlQuery;
      setFilters({
        ...DEFAULT_FILTERS,
        ...saved,
        ...(urlQuery && (!hasSavedQuery || urlQueryChanged) ? { searchQuery: urlQuery } : {}),
      });
    } else {
      setFilters(defaultWithUrl);
    }
  }, [urlQuery, defaultWithUrl]);

  function updateFilters(patch) {
    const next = { ...filters, ...patch, urlQuery };
    setFilters(next);
    window.history.replaceState({ ...window.history.state, scoutitDirectory: next }, "");
  }

  function updateLink({ types = selectedSectors, view = granularity, sort = sortBy, clearQuery = false }, local = filters) {
    const url = new URL(window.location.href);
    for (const key of ["type", "view", "sort"]) url.searchParams.delete(key);
    if (clearQuery) url.searchParams.delete("q");
    for (const type of types) url.searchParams.append("type", type);
    if (view !== "buildings") url.searchParams.set("view", view);
    if (sort !== "default") url.searchParams.set("sort", sort);
    const syncedLocal = { ...local, urlQuery: clearQuery ? "" : urlQuery };
    setFilters(syncedLocal);
    window.history.replaceState({ scoutitDirectory: syncedLocal }, "", url);
  }

  function setSelectedSectors(types) {
    const bands = getAdaptivePriceBands(types);
    updateLink({ types }, {
      ...filters,
      selectedPriceBands: filters.selectedPriceBands.filter((label) => bands.some((band) => band.label === label)),
      selectedBuildingGrades: types.includes("Commercial") ? filters.selectedBuildingGrades : [],
      selectedBeds: types.includes("Residential") ? filters.selectedBeds : [],
      minCapacityInput: types.some(hasCapacity) ? filters.minCapacityInput : "",
    });
  }

  return {
    filters, filtersReady: entryFilters !== null, updateFilters, selectedSectors, setSelectedSectors, granularity, sortBy,
    setGranularity: (view) => updateLink({ view }),
    setSortBy: (sort) => updateLink({ sort }),
    resetAllFilters: () => updateLink({ types: [], sort: "default", clearQuery: true }, DEFAULT_FILTERS),
  };
}

function hasCapacity(sector) {
  return ["Restaurants", "Venues/Events", "Hospitality"].includes(sector);
}

// `initialProperties` is server-rendered by ./page.js and arrives already
// premium-stripped. Seeding state with it means the CRAWLER sees real cards in
// the first HTML response instead of "LOADING THE DIRECTORY..." — the second
// half of the 2026-08-08 fix. The useEffect below still runs and overwrites
// this with a live fetch, so radius/filter changes behave exactly as before.
function PropertyDirectoryContent({ initialProperties = [], initialIntel = [], initialCatalogUnavailable = false }) {
  const simple = useSimpleMode();
  const router = useRouter();
  const {
    filters, filtersReady, updateFilters, selectedSectors, setSelectedSectors, granularity,
    setGranularity, sortBy, setSortBy, resetAllFilters,
  } = useDirectoryFilters();
  const {
    selectedLocations, selectedAesthetics, searchQuery, radius, centerLng, centerLat,
    selectedPriceBands, priceMinInput, priceMaxInput, selectedPurposes, sqmMinInput, sqmMaxInput,
    minCapacityInput, onlyWithUnits, onlyWithPhotos, selectedBuildingGrades, selectedBeds,
  } = filters;

  // State
  // Mapped here rather than in page.js so `toCard` stays in this client module
  // — a server component importing it would drag the whole file server-side.
  // Same validity guard the fetch path uses, so server and client agree on
  // which records are renderable.
  const [rawProperties, setRawProperties] = useState(() =>
    initialProperties
      .filter((p) => p.title && p.slug && p.spaceCategory)
      .map((p) => toCard(p, p.spaceCategory || null, "Vetted dynamic listing brief."))
  );
  const [rawIntel, setRawIntel] = useState(() => initialIntel);
  const [fetchError, setFetchError] = useState(initialCatalogUnavailable);
  const [fetchErrorMessage, setFetchErrorMessage] = useState(() =>
    initialCatalogUnavailable ? formatCatalogErrorMessage({ status: 503 }) : ""
  );
  const [retryCount, setRetryCount] = useState(0);

  // 🔴 Start "loaded" whenever the server already handed us cards. Defaulting
  // to `true` unconditionally is what made a crawler see the loading state even
  // after the markup was server-rendered — the HTML shipped correct data and
  // then hid it behind a spinner in the very same response.
  const [loading, setLoading] = useState(
    !initialCatalogUnavailable && !initialProperties.some((p) => p.title && p.slug && p.spaceCategory)
  );

  // Mobile filter drawer (≤900px) — listings show first, filters on demand
  const [showMobileFilters, setShowMobileFilters] = useState(false);

  // Mobile category dropdown state (A-192 mobile reflow)
  const [isCategoryDropdownOpen, setIsCategoryDropdownOpen] = useState(false);
  const categoryDropdownRef = useRef(null);
  const categoryTriggerRef = useRef(null);

  function closeCategoryMenu() {
    setIsCategoryDropdownOpen(false);
    categoryTriggerRef.current?.focus({ preventScroll: true });
  }

  function navigateCategories(event) {
    const options = Array.from(event.currentTarget.querySelectorAll('[role="option"]'));
    const index = options.indexOf(event.target);
    const positions = {
      ArrowDown: Math.min(index + 1, options.length - 1),
      ArrowUp: Math.max(index - 1, 0),
      Home: 0,
      End: options.length - 1,
    };
    if (!Object.hasOwn(positions, event.key)) return;
    event.preventDefault();
    options[positions[event.key]].focus();
  }

  useEffect(() => {
    if (!isCategoryDropdownOpen) return;
    const menu = categoryDropdownRef.current;
    const selected = menu.querySelector('[role="option"][aria-selected="true"]');
    (selected ?? menu.querySelector('[role="option"]'))?.focus({ preventScroll: true });
    const handleClickOutside = (event) => {
      if (categoryDropdownRef.current && !categoryDropdownRef.current.contains(event.target)) {
        setIsCategoryDropdownOpen(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        closeCategoryMenu();
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("touchstart", handleClickOutside, { passive: true });
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isCategoryDropdownOpen]);

  const currentCategoryLabel = useMemo(() => {
    if (selectedSectors.length === 0) return "All Spaces";
    if (selectedSectors.length === 1) {
      const match = FAST_CATEGORIES.find((c) => c.sector === selectedSectors[0]);
      return match ? match.label : selectedSectors[0];
    }
    return `Custom (${selectedSectors.length})`;
  }, [selectedSectors]);

  // Proximity Radar State
  const [showMap, setShowMap] = useState(false);
  const activePriceBands = useMemo(() => getAdaptivePriceBands(selectedSectors), [selectedSectors]);

  // Collapsible panels state
  const [openFilters, setOpenFilters] = useState({
    sectors: true,
    prices: true,
    purpose: true,
    locations: true,
    size: false,
    quick: false,
    aesthetics: false,
    buildingGrades: true,
  });

  // Comparison Matrix State
  const [compareList, setCompareList] = useState([]);
  const [showMatrix, setShowMatrix] = useState(false);
  const compareTrayRef = useRef(null);
  const hasCompareSelection = compareList.length > 0;
  const compareLimitReached = compareList.length === 3;

  useEffect(() => {
    const tray = compareTrayRef.current;
    const drawer = document.querySelector(".bottom-nav-mobile-container");
    if (!hasCompareSelection || !tray || !drawer) return;
    const fitAboveDrawer = () => tray.style.setProperty("--compare-drawer-height", `${drawer.offsetHeight}px`);
    fitAboveDrawer();
    const observer = new ResizeObserver(fitAboveDrawer);
    observer.observe(drawer);
    return () => observer.disconnect();
  }, [hasCompareSelection]);

  const toggleCompare = (p) => {
    setCompareList(prev => {
      const exists = prev.find(item => item.id === p.id);
      if (exists) return prev.filter(item => item.id !== p.id);
      if (prev.length >= 3) return prev;
      return [...prev, p];
    });
  };

  const showCapacityFilter = selectedSectors.some(hasCapacity);

  const rawPriceMin = parseNumericInput(priceMinInput);
  const rawPriceMax = parseNumericInput(priceMaxInput);
  const [priceMin, priceMax] =
    rawPriceMin !== null && rawPriceMax !== null && rawPriceMin > rawPriceMax
      ? [rawPriceMax, rawPriceMin]
      : [rawPriceMin, rawPriceMax];

  const rawSqmMin = parseNumericInput(sqmMinInput);
  const rawSqmMax = parseNumericInput(sqmMaxInput);
  const [sqmMin, sqmMax] =
    rawSqmMin !== null && rawSqmMax !== null && rawSqmMin > rawSqmMax
      ? [rawSqmMax, rawSqmMin]
      : [rawSqmMin, rawSqmMax];

  const parsedMinCapacity = parseNumericInput(minCapacityInput);
  const minCapacity = showCapacityFilter ? parsedMinCapacity : null;

  const activeFilterCount = useMemo(() => {
    let count = 0;
    count += selectedSectors.length;
    count += selectedLocations.length;
    count += selectedAesthetics.length;
    count += selectedPriceBands.length;
    if (priceMin !== null || priceMax !== null) count += 1;
    count += selectedPurposes.length;
    if (sqmMin !== null || sqmMax !== null) count += 1;
    if (minCapacity !== null) count += 1;
    if (onlyWithUnits) count += 1;
    if (onlyWithPhotos) count += 1;
    count += selectedBuildingGrades.length;
    count += selectedBeds.length;
    if (radius && radius !== "any") count += 1;
    return count;
  }, [
    selectedSectors,
    selectedLocations,
    selectedAesthetics,
    selectedPriceBands,
    priceMin,
    priceMax,
    selectedPurposes,
    sqmMin,
    sqmMax,
    minCapacity,
    onlyWithUnits,
    onlyWithPhotos,
    selectedBuildingGrades,
    selectedBeds,
    radius,
  ]);

  const mobileFiltersRef = useRef(null);
  const closeMobileFilters = useCallback(() => setShowMobileFilters(false), []);
  useModalDialog(mobileFiltersRef, { active: showMobileFilters, onClose: closeMobileFilters });

  useEffect(() => {
    if (!showMobileFilters) return;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, [showMobileFilters]);

  const handleFastCategoryClick = (sector) => {
    if (!sector) {
      setSelectedSectors([]);
      return;
    }
    if (selectedSectors.length === 1 && selectedSectors[0] === sector) {
      setSelectedSectors([]);
    } else {
      setSelectedSectors([sector]);
    }
  };

  const isCategoryActive = (sector) => {
    if (!sector) return selectedSectors.length === 0;
    return selectedSectors.includes(sector);
  };

  // Load Airtable CMS data with mock fallback (now supports Supabase Radius)
  useEffect(() => {
    let cancelled = false;
    async function loadCMSData() {
      try {
        const data = await loadPublicCatalog({ radius, lng: centerLng, lat: centerLat });
        if (cancelled) return;
        setFetchError(false);
        setFetchErrorMessage("");

        // 1. Group and format properties
        const airtableProperties = data.properties || [];
        
        let mergedProperties = [];
        
        if (data.source === "radius") {
          // Strict Radius Search: Only show properties returned by the PostGIS query
          mergedProperties = airtableProperties.map(p =>
            toCard(p, p.spaceCategory || null, "Premium curated property briefing.")
          );
        } else {
          // Standard Load: Merge Airtable with Local Mock Fallback
          const baseProperties = [];

          mergedProperties = [...baseProperties];
          airtableProperties.forEach(p => {
            if (!p.title || !p.slug || !p.spaceCategory) return;
            if (!mergedProperties.some(x => x.slug === p.slug || x.id === p.id)) {
              mergedProperties.push(
                toCard(p, p.spaceCategory || null, "Vetted dynamic listing brief.")
              );
            }
          });
        }


        setRawProperties(mergedProperties);

        // 2. Load intel reports
        const airtableIntel = data.intel || [];
        const baseIntel = [];

        const mergedIntel = [...baseIntel];
        airtableIntel.forEach(item => {
          if (!mergedIntel.some(x => x.slug === item.slug)) {
            const catLower = (item.category || "").toLowerCase();
            let category = item.category || null;
            if (catLower === "hospitality") category = "Hospitality";
            if (catLower === "str") category = "STR";
            if (catLower === "culinary" || catLower === "restaurants") category = "Restaurants";
            if (catLower === "venues" || catLower === "events") category = "Venues";
            mergedIntel.unshift({
              slug: item.slug || item.id,
              title: item.title,
              category,
              date: item.date || null
            });
          }
        });

        setRawIntel(mergedIntel);
      } catch (err) {
        if (cancelled) return;
        console.error("[Directory] Failed to load catalog:", err);
        setFetchError(true);
        setFetchErrorMessage(formatCatalogErrorMessage(err));
        // Do not wipe properties if initial SSR cards are present
        setRawProperties(prev => (prev && prev.length > 0 ? prev : []));
        setRawIntel(prev => (prev && prev.length > 0 ? prev : []));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadCMSData();
    return () => {
      cancelled = true;
    };
  }, [radius, centerLng, centerLat, retryCount]);

  const toggleFilterSection = (section) => {
    setOpenFilters(prev => ({ ...prev, [section]: !prev[section] }));
  };

  const normalizeCity = (city) => {
    if (!city) return "";
    let c = city.trim();
    if (c.toLowerCase() === "pasay") return "Pasay City";
    if (c.toLowerCase() === "taguig") return "Taguig City";
    if (c.toLowerCase() === "makati") return "Makati City";
    if (c.toLowerCase() === "quezon") return "Quezon City";
    if (c.toLowerCase() === "paranaque" || c.toLowerCase() === "parañaque") return "Parañaque City";
    return c;
  };

  // Compile filter choices & live counts dynamically based on loaded property options
  const sectorCounts = useMemo(() => {
    const counts = {};
    for (const sec of sectors) {
      counts[sec] = rawProperties.filter((p) => !isBuildingShell(p) && matchesPropertyCategory(p, [sec])).length;
    }
    return counts;
  }, [rawProperties]);

  const locationCounts = useMemo(() => {
    const counts = {};
    for (const p of rawProperties) {
      if (isBuildingShell(p)) continue;
      const city = normalizeCity(p.city);
      if (!city) continue;
      counts[city] = (counts[city] || 0) + 1;
    }
    return counts;
  }, [rawProperties]);

  const locations = Object.keys(locationCounts).sort((a, b) => a.localeCompare(b));
  const aesthetics = Array.from(new Set(rawProperties.map(p => p.aestheticTag).filter(Boolean)));
  const buildingGrades = Array.from(new Set(rawProperties.filter(p => p.spaceCategory === "Commercial").map(p => p.cat?.commercial?.buildingGrade).filter(Boolean)));
  const bedOptions = ["1", "2", "3", "4+"];

  const handleCheckboxChange = (value, key) => {
    const values = key === "selectedSectors" ? selectedSectors : filters[key];
    const next = values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
    if (key === "selectedSectors") setSelectedSectors(next);
    else updateFilters({ [key]: next });
  };

  // Filter properties dynamically (memoized to avoid O(N*M) passes on unrelated state updates)
  const filteredProperties = useMemo(() => rawProperties.filter(p => {
    // Sector filter (multi-category aware: parent category, active offerings, or child units)
    if (selectedSectors.length > 0) {
      if (!matchesPropertyCategory(p, selectedSectors)) {
        return false;
      }
    }
    // Location filter
    if (selectedLocations.length > 0 && !selectedLocations.includes(normalizeCity(p.city))) {
      return false;
    }
    // Aesthetic filter
    if (selectedAesthetics.length > 0 && !selectedAesthetics.includes(p.aestheticTag)) {
      return false;
    }
    // Deal Type filter (Lease, Sale, Short Stay, Flex)
    if (selectedPurposes.length > 0 && !matchesListingPurposes(p, selectedPurposes)) {
      return false;
    }
    // Custom Price Range & Price Band presets
    if (selectedPriceBands.length > 0 || priceMin !== null || priceMax !== null) {
      const candidatePrices = getCandidatePrices(p, selectedSectors, matchesUnitCategory);
      if (candidatePrices.length === 0) return false;

      if (selectedPriceBands.length > 0) {
        const inBand = selectedPriceBands.some(label => {
          const band = activePriceBands.find(b => b.label === label);
          return band && candidatePrices.some((priceVal) => priceVal >= band.min && priceVal < band.max);
        });
        if (!inBand) return false;
      }

      if (priceMin !== null || priceMax !== null) {
        const inRange = candidatePrices.some((priceVal) => {
          if (priceMin !== null && priceVal < priceMin) return false;
          if (priceMax !== null && priceVal > priceMax) return false;
          return true;
        });
        if (!inRange) return false;
      }
    }
    // Floor Area (sqm) range
    if (granularity === "buildings" && (sqmMin !== null || sqmMax !== null)) {
      const sqm = getPropertyFloorSqm(p);
      if (sqm === null) return false;
      if (sqmMin !== null && sqm < sqmMin) return false;
      if (sqmMax !== null && sqm > sqmMax) return false;
    }
    // Capacity filter (Restaurants, Venues/Events, Hospitality)
    if (minCapacity !== null) {
      const cap = getPropertyCapacity(p);
      if (cap === null || cap < minCapacity) return false;
    }
    // More Filters: Has available units / Has photos
    if (onlyWithUnits && !(Array.isArray(p.units_inventory) && p.units_inventory.length > 0)) {
      return false;
    }
    if (onlyWithPhotos && !p.image) {
      return false;
    }
    // Polymorphic filter: Building Grade (Commercial)
    if (selectedSectors.includes("Commercial") && selectedBuildingGrades.length > 0) {
      const bg = p.cat?.commercial?.buildingGrade;
      if (!bg || !selectedBuildingGrades.includes(bg)) return false;
    }
    // Polymorphic filter: Bedrooms (Residential)
    if (selectedSectors.includes("Residential") && selectedBeds.length > 0) {
      if (!p.beds) return false;
      const bedMatch = selectedBeds.some(bedLabel => {
        if (bedLabel === "4+") return p.beds >= 4;
        return p.beds === parseInt(bedLabel);
      });
      if (!bedMatch) return false;
    }
    // Search query matches title, city, location, category, or aesthetic tag
    if (searchQuery.trim() !== "") {
      const q = searchQuery.trim().toLowerCase();
      const matchTitle = (p.title || "").toLowerCase().includes(q);
      const matchCity = (p.city || "").toLowerCase().includes(q);
      const matchLocation = (p.location || "").toLowerCase().includes(q);
      const matchCategory = (p.spaceCategory || "").toLowerCase().includes(q);
      const matchAesthetic = (p.aestheticTag || "").toLowerCase().includes(q);
      return matchTitle || matchCity || matchLocation || matchCategory || matchAesthetic;
    }
    return true;
  }), [
    rawProperties,
    selectedSectors,
    selectedLocations,
    selectedAesthetics,
    selectedPurposes,
    selectedPriceBands,
    activePriceBands,
    priceMin,
    priceMax,
    granularity,
    sqmMin,
    sqmMax,
    minCapacity,
    onlyWithUnits,
    onlyWithPhotos,
    selectedBuildingGrades,
    selectedBeds,
    searchQuery,
  ]);

  // Whole-building directory excludes unverified hollow building shells;
  // child units inside those shells remain discoverable in Units & Stays view.
  const visibleRawBuildings = useMemo(
    () => rawProperties.filter((p) => !isBuildingShell(p)),
    [rawProperties]
  );
  const visibleBuildings = useMemo(
    () => sortDirectoryBuildings(filteredProperties.filter((p) => !isBuildingShell(p)), sortBy),
    [filteredProperties, sortBy]
  );

  // Flattened Units collection for Unit-level Discovery (A-154)
  const flattenedUnits = useMemo(() => {
    const list = [];
    filteredProperties.forEach((p) => {
      const units = p.units_inventory || [];
      units.forEach((u, uIdx) => {
        if (selectedSectors.length > 0 && !matchesUnitCategory(u, p, selectedSectors)) {
          return;
        }
        if (selectedPurposes.length > 0) {
          const uHasPurpose = Boolean(u?.listing_purpose || u?.listingPurpose || u?.unit_category || u?.unitCategory);
          const purposeSource = uHasPurpose
            ? { units_inventory: [u], spaceCategory: p.spaceCategory }
            : p;
          if (!matchesListingPurposes(purposeSource, selectedPurposes)) return;
        }
        if (priceMin !== null || priceMax !== null) {
          const uPrice = parsePrice(u?.details?.nightly_rate) ?? parsePrice(u?.price) ?? parsePrice(p.listed_price);
          if (uPrice === null) return;
          if (priceMin !== null && uPrice < priceMin) return;
          if (priceMax !== null && uPrice > priceMax) return;
        }
        if (sqmMin !== null || sqmMax !== null) {
          const uSqm = getUnitFloorSqm(u);
          if (uSqm === null) return;
          if (sqmMin !== null && uSqm < sqmMin) return;
          if (sqmMax !== null && uSqm > sqmMax) return;
        }
        if (onlyWithPhotos) {
          const unitPhoto = (Array.isArray(u.photos) && u.photos.length > 0 ? u.photos[0] : (u.image || u.photo)) || p.image;
          if (!unitPhoto) return;
        }
        const unitKey = u.id || u.unit_number || String(uIdx);
        list.push({
          parent: p,
          unit: u,
          id: `${p.id}-${unitKey}`,
        });
      });
    });
    return sortDirectoryUnits(list, sortBy);
  }, [filteredProperties, selectedSectors, selectedPurposes, priceMin, priceMax, sqmMin, sqmMax, onlyWithPhotos, sortBy]);
  const resultCount = granularity === "buildings" ? visibleBuildings.length : flattenedUnits.length;
  const resultNoun = granularity === "buildings" ? "space" : "unit";
  const resultLabel = `${resultCount} ${resultNoun}${resultCount === 1 ? "" : "s"}`;

  // Compile Dynamic "Neighborhood Intel" Sidebar Widget
  const getWidgetArticles = () => {
    if (selectedLocations.length > 0) {
      // Find articles matching selected locations
      return rawIntel.filter(art => selectedLocations.some(loc => {
        const titleMatch = (art.title || "").toLowerCase().includes(loc.toLowerCase());
        const slugMatch = (art.slug || "").toLowerCase().includes(loc.toLowerCase().replace(/\s+/g, '-'));
        return titleMatch || slugMatch;
      }));
    }
    if (selectedSectors.length > 0) {
      // Find articles matching selected sectors
      const mappedSectors = selectedSectors.map(s => {
        if (s === "Venues/Events") return "Venues";
        return s;
      });
      return rawIntel.filter(art => {
        let cat = art.category;
        return mappedSectors.includes(cat);
      });
    }
    // Return newest general articles
    return rawIntel.slice(0, 3);
  };

  const widgetArticles = getWidgetArticles().slice(0, 3);

  const renderFilterSections = () => (
    <>
      {/* Filter Section: Space Type */}
      <div className="filter-card">
        <button
          type="button"
          className="filter-trigger"
          onClick={() => toggleFilterSection("sectors")}
          aria-expanded={openFilters.sectors}
        >
          <span>Space Type</span>
          <span className={`filter-chevron ${openFilters.sectors ? "open" : ""}`}>▼</span>
        </button>
        {openFilters.sectors && (
          <div className="filter-options">
            {sectors.map((sec) => (
              <label key={sec} className="filter-checkbox-label">
                <input
                  type="checkbox"
                  className="filter-checkbox"
                  checked={selectedSectors.includes(sec)}
                  onChange={() => handleCheckboxChange(sec, "selectedSectors")}
                />
                <span>{sec}</span>
                <span className="filter-count-pill">{sectorCounts[sec] || 0}</span>
              </label>
            ))}
          </div>
        )}
      </div>

      {/* Polymorphic Filter: Building Grades (Only shown if Commercial is selected) */}
      {selectedSectors.includes("Commercial") && buildingGrades.length > 0 && (
        <div className="filter-card animate-[fadeIn_0.3s_ease-out]">
          <button
            type="button"
            className="filter-trigger"
            onClick={() => toggleFilterSection("buildingGrades")}
            aria-expanded={openFilters.buildingGrades}
          >
            <span>Building Grade</span>
            <span className={`filter-chevron ${openFilters.buildingGrades ? "open" : ""}`}>▼</span>
          </button>
          {openFilters.buildingGrades && (
            <div className="filter-options">
              {buildingGrades.map((grade) => (
                <label key={grade} className="filter-checkbox-label">
                  <input
                    type="checkbox"
                    className="filter-checkbox"
                    checked={selectedBuildingGrades.includes(grade)}
                    onChange={() => handleCheckboxChange(grade, "selectedBuildingGrades")}
                  />
                  <span>{grade}</span>
                </label>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Polymorphic Filter: Bedrooms (Only shown if Residential is selected) */}
      {selectedSectors.includes("Residential") && (
        <div className="filter-card animate-[fadeIn_0.3s_ease-out]">
          <div className="filter-options" style={{ paddingTop: "12px" }}>
            <span style={{ fontFamily: "var(--font-mono)", fontSize: "12px", color: "var(--text-secondary)", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: "8px", display: "block" }}>
              Bedrooms
            </span>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              {bedOptions.map((bed) => (
                <button
                  key={bed}
                  type="button"
                  className={`granularity-pill ${selectedBeds.includes(bed) ? "active" : ""}`}
                  onClick={() => handleCheckboxChange(bed, "selectedBeds")}
                >
                  {bed} {bed !== "4+" && "BR"}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Polymorphic Filter: Min Guests / Seats (Restaurants, Venues/Events, Hospitality) */}
      {showCapacityFilter && (
        <div className="filter-card animate-[fadeIn_0.3s_ease-out]">
          <div className="filter-options" style={{ paddingTop: "14px" }}>
            <span className="filter-range-label">Min Guests / Seats</span>
            <input
              type="text"
              inputMode="numeric"
              className="filter-range-input"
              placeholder="e.g. 100"
              value={minCapacityInput}
              onChange={(e) => updateFilters({ minCapacityInput: e.target.value })}
              aria-label="Minimum guest or seat capacity"
            />
            <div className="filter-preset-grid">
              {["50", "150", "300"].map((cap) => (
                <button
                  key={cap}
                  type="button"
                  className={`filter-preset-pill ${minCapacityInput.trim() === cap ? "active" : ""}`}
                  onClick={() => updateFilters({ minCapacityInput: minCapacityInput.trim() === cap ? "" : cap })}
                >
                  {cap}+
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Filter Section: Price Range (Min/Max PHP inputs + quick qualitative bands) */}
      <div className="filter-card">
        <div style={{ display: "flex", alignItems: "center", width: "100%", paddingRight: "12px" }}>
          <button
            type="button"
            className="filter-trigger"
            onClick={() => toggleFilterSection("prices")}
            aria-expanded={openFilters.prices}
            style={{ flex: 1 }}
          >
            <span>Price Range</span>
            <span className={`filter-chevron ${openFilters.prices ? "open" : ""}`}>▼</span>
          </button>
          <div style={{ display: "flex", alignItems: "center", marginLeft: "6px" }}>
            <InfoTip tipId="priceBands" label="About price ranges" />
          </div>
        </div>
        {openFilters.prices && (
          <div className="filter-options">
            <div className="filter-range-row">
              <label className="filter-range-field">
                <span className="filter-range-label">Min ₱</span>
                <input
                  type="text"
                  inputMode="decimal"
                  className="filter-range-input"
                  placeholder="e.g. 50k"
                  title="Enter minimum budget in PHP (supports 50k or 5M)"
                  value={priceMinInput}
                  onChange={(e) => updateFilters({ priceMinInput: e.target.value })}
                  aria-label="Minimum price in PHP"
                />
              </label>
              <label className="filter-range-field">
                <span className="filter-range-label">Max ₱</span>
                <input
                  type="text"
                  inputMode="decimal"
                  className="filter-range-input"
                  placeholder="e.g. 5M"
                  title="Enter maximum budget in PHP (supports 50k or 5M)"
                  value={priceMaxInput}
                  onChange={(e) => updateFilters({ priceMaxInput: e.target.value })}
                  aria-label="Maximum price in PHP"
                />
              </label>
            </div>
            {activePriceBands.map((band) => (
              <label
                key={band.label}
                className="filter-checkbox-label"
                title="Quick budget tier preset"
              >
                <input
                  type="checkbox"
                  className="filter-checkbox"
                  checked={selectedPriceBands.includes(band.label)}
                  onChange={() => handleCheckboxChange(band.label, "selectedPriceBands")}
                />
                <span>{band.label}</span>
              </label>
            ))}
          </div>
        )}
      </div>

      {/* Filter Section: Deal Type */}
      <div className="filter-card">
        <button
          type="button"
          className="filter-trigger"
          onClick={() => toggleFilterSection("purpose")}
          aria-expanded={openFilters.purpose}
        >
          <span>Deal Type</span>
          <span className={`filter-chevron ${openFilters.purpose ? "open" : ""}`}>▼</span>
        </button>
        {openFilters.purpose && (
          <div className="filter-options">
            <div className="filter-preset-grid">
              {LISTING_PURPOSES.map((purpose) => {
                const active = selectedPurposes.includes(purpose);
                return (
                  <button
                    key={purpose}
                    type="button"
                    aria-pressed={active}
                    className={`filter-preset-pill ${active ? "active" : ""}`}
                    onClick={() => handleCheckboxChange(purpose, "selectedPurposes")}
                  >
                    {LISTING_PURPOSE_LABELS[purpose] || purpose}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Filter Section: Locations */}
      <div className="filter-card">
        <button
          type="button"
          className="filter-trigger"
          onClick={() => toggleFilterSection("locations")}
          aria-expanded={openFilters.locations}
        >
          <span>Locations</span>
          <span className={`filter-chevron ${openFilters.locations ? "open" : ""}`}>▼</span>
        </button>
        {openFilters.locations && (
          <div className="filter-options">
            {locations.map((loc) => (
              <label key={loc} className="filter-checkbox-label">
                <input
                  type="checkbox"
                  className="filter-checkbox"
                  checked={selectedLocations.includes(loc)}
                  onChange={() => handleCheckboxChange(loc, "selectedLocations")}
                />
                <span>{loc}</span>
                <span className="filter-count-pill">{locationCounts[loc] || 0}</span>
              </label>
            ))}
          </div>
        )}
      </div>

      {/* Filter Section: Size (sqm) */}
      <div className="filter-card">
        <button
          type="button"
          className="filter-trigger"
          onClick={() => toggleFilterSection("size")}
          aria-expanded={openFilters.size}
        >
          <span>Size (sqm)</span>
          <span className={`filter-chevron ${openFilters.size ? "open" : ""}`}>▼</span>
        </button>
        {openFilters.size && (
          <div className="filter-options">
            <div className="filter-range-row">
              <label className="filter-range-field">
                <span className="filter-range-label">Min sqm</span>
                <input
                  type="text"
                  inputMode="numeric"
                  className="filter-range-input"
                  placeholder="0"
                  value={sqmMinInput}
                  onChange={(e) => updateFilters({ sqmMinInput: e.target.value })}
                  aria-label="Minimum floor area in sqm"
                />
              </label>
              <label className="filter-range-field">
                <span className="filter-range-label">Max sqm</span>
                <input
                  type="text"
                  inputMode="numeric"
                  className="filter-range-input"
                  placeholder="Any"
                  value={sqmMaxInput}
                  onChange={(e) => updateFilters({ sqmMaxInput: e.target.value })}
                  aria-label="Maximum floor area in sqm"
                />
              </label>
            </div>
            <div className="filter-preset-grid">
              {SIZE_PRESETS.map((preset) => {
                const active = sqmMinInput.trim() === preset.min && sqmMaxInput.trim() === preset.max;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={`filter-preset-pill ${active ? "active" : ""}`}
                    onClick={() => {
                      if (active) {
                        updateFilters({ sqmMinInput: "", sqmMaxInput: "" });
                      } else {
                        updateFilters({ sqmMinInput: preset.min, sqmMaxInput: preset.max });
                      }
                    }}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Filter Section: More Filters */}
      <div className="filter-card">
        <button
          type="button"
          className="filter-trigger"
          onClick={() => toggleFilterSection("quick")}
          aria-expanded={openFilters.quick}
        >
          <span>More Filters</span>
          <span className={`filter-chevron ${openFilters.quick ? "open" : ""}`}>▼</span>
        </button>
        {openFilters.quick && (
          <div className="filter-options">
            <label className="filter-checkbox-label">
              <input
                type="checkbox"
                className="filter-checkbox"
                checked={onlyWithUnits}
                onChange={(e) => updateFilters({ onlyWithUnits: e.target.checked })}
              />
              <span>Has available units</span>
            </label>
            <label className="filter-checkbox-label">
              <input
                type="checkbox"
                className="filter-checkbox"
                checked={onlyWithPhotos}
                onChange={(e) => updateFilters({ onlyWithPhotos: e.target.checked })}
              />
              <span>Has photos</span>
            </label>
          </div>
        )}
      </div>

      {/* Filter Section: Style (only shown if aesthetic tags exist) */}
      {aesthetics.length > 0 && (
        <div className="filter-card">
          <button
            type="button"
            className="filter-trigger"
            onClick={() => toggleFilterSection("aesthetics")}
            aria-expanded={openFilters.aesthetics}
          >
            <span>Style</span>
            <span className={`filter-chevron ${openFilters.aesthetics ? "open" : ""}`}>▼</span>
          </button>
          {openFilters.aesthetics && (
            <div className="filter-options">
              {aesthetics.map((aes) => (
                <label key={aes} className="filter-checkbox-label">
                  <input
                    type="checkbox"
                    className="filter-checkbox"
                    checked={selectedAesthetics.includes(aes)}
                    onChange={() => handleCheckboxChange(aes, "selectedAesthetics")}
                  />
                  <span>{aes}</span>
                </label>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );

  return (
    <div data-scoutit-guide="scoutit-property-directory" className="directory-layout">
      <AtmosphereBackground variant="default" />
      <Header ambientContext={DIRECTORY_AMBIENT_CONTEXT} />
      <main className="directory-main" id="main-content" tabIndex={-1}>
        <header className="directory-header">
          <span className="vector-label">Space Directory</span>
          <h1>Browse Spaces</h1>
          <p className="page-subtitle">Search Philippine homes, offices, and venues.</p>

          {/* Fast Category Filter Rail (A-192) */}
          <nav aria-label="Quick Category Filter" className="category-filter-rail">
            {FAST_CATEGORIES.map(({ label, sector }) => {
              const active = isCategoryActive(sector);
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => handleFastCategoryClick(sector)}
                  className={`category-pill ${active ? "active" : ""}`}
                  aria-pressed={active}
                >
                  {label}
                </button>
              );
            })}
          </nav>

          {/* Mobile Luxury Category Dropdown Selector */}
          <div
            className="category-dropdown-wrapper"
            ref={categoryDropdownRef}
            onBlur={(event) => {
              if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
                setIsCategoryDropdownOpen(false);
              }
            }}
          >
            <button
              ref={categoryTriggerRef}
              type="button"
              className={`category-dropdown-trigger ${isCategoryDropdownOpen ? "active" : ""}`}
              onClick={() => setIsCategoryDropdownOpen((prev) => !prev)}
              aria-haspopup="listbox"
              aria-expanded={isCategoryDropdownOpen}
              aria-controls="mobile-category-listbox"
              aria-label="Filter spaces by category"
              aria-describedby="mobile-category-current"
            >
              <span className="category-dropdown-label-group">
                <span className="category-dropdown-indicator" aria-hidden="true" />
                <span className="category-dropdown-prefix">CATEGORY:</span>
                <span id="mobile-category-current" className="category-dropdown-current">{currentCategoryLabel}</span>
              </span>
              <svg
                className={`category-dropdown-chevron ${isCategoryDropdownOpen ? "open" : ""}`}
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>

            {isCategoryDropdownOpen && (
              <div
                id="mobile-category-listbox"
                className="category-dropdown-menu"
                role="listbox"
                aria-label="Space categories"
                onKeyDown={navigateCategories}
              >
                {FAST_CATEGORIES.map(({ label, sector }) => {
                  const active = isCategoryActive(sector);
                  return (
                    <button
                      key={label}
                      type="button"
                      role="option"
                      tabIndex={-1}
                      aria-selected={active}
                      className={`category-dropdown-item ${active ? "active" : ""}`}
                      onClick={() => {
                        handleFastCategoryClick(sector);
                        closeCategoryMenu();
                      }}
                    >
                      <span className="category-dropdown-item-label">{label}</span>
                      {active && (
                        <span className="category-dropdown-item-check" aria-hidden="true">
                          <svg
                            width="14"
                            height="14"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </header>

        {loading ? (
          // Reserve the same vertical footprint the loaded grid will occupy, so
          // the footer stays below the fold through the swap instead of sitting
          // high here and then leaping down when cards arrive (the CLS source).
          <div className="directory-container" aria-busy="true">
            <aside className="filters-sidebar" aria-hidden="true">
              <div className="filter-card" style={{ height: "140px", opacity: 0.6 }} />
              <div className="filter-card" style={{ height: "180px", opacity: 0.6 }} />
              <div className="filter-card" style={{ height: "180px", opacity: 0.6 }} />
            </aside>
            <section style={{ display: "flex", flexDirection: "column", flexGrow: 1 }} aria-hidden="true">
              <div className="search-wrapper" style={{ display: "flex", gap: "12px", alignItems: "center", marginBottom: "16px" }}>
                <div style={{ flexGrow: 1, height: "48px", background: "rgba(var(--text-primary-rgb), 0.03)", border: "1px solid var(--border-solid)" }} />
                <div style={{ width: "180px", height: "44px", background: "var(--bg)", border: "1px solid var(--accent)" }} />
              </div>
              <div className="directory-grid">
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <div key={n} style={{ height: "380px", background: "rgba(var(--text-primary-rgb), 0.03)", border: "1px solid var(--border-solid)", borderRadius: "var(--radius-md, 6px)", opacity: 0.6 }} />
                ))}
              </div>
            </section>
          </div>
        ) : (
          <div className="directory-container">
            {/* Desktop Sidebar Filters */}
            <aside className="filters-sidebar" aria-label="Directory Filters">
              {renderFilterSections()}

              {/* Dynamic Sidebar Widget: Neighborhood Intel */}
              <SimpleDetail label="Neighborhood Intel">
              <div className="intel-widget">
                <h2 className="intel-widget-header">
                  Neighborhood Intel <InfoTip tipId="neighborhoodIntel" label="About neighborhood intel" />
                </h2>
                <div className="intel-widget-list">
                  {widgetArticles.length > 0 ? (
                    widgetArticles.map(art => (
                      <Link href={`/intel/${art.slug}`} key={art.slug} className="intel-widget-item">
                        <h3>{art.title}</h3>
                        <span>{art.category} &middot; {art.date}</span>
                      </Link>
                    ))
                  ) : (
                    <div className="intel-widget-empty">
                      No matching editorial dispatches recorded for this selection.
                    </div>
                  )}
                </div>
              </div>
              </SimpleDetail>
            </aside>

            {/* Right Search Input & Properties Grid */}
            <section style={{ display: "flex", flexDirection: "column", flexGrow: 1 }}>
              {/* Contextual Intelligence Insight Strip (collapsed in Simple Mode; Neighborhood Intel stays in sidebar expander) */}
              {!directorySecondaryCollapsed(simple, false) && widgetArticles.length > 0 && (
                <div className="mb-4 p-3 rounded-xl bg-surface/80 border border-gold-accent/20 backdrop-blur-md flex items-center justify-between gap-3 text-xs shadow-[inset_0_1px_1px_rgba(var(--text-primary-rgb),0.05)]">
                  <div className="flex items-center gap-2.5 overflow-hidden">
                    <span className="font-mono text-[12px] tracking-widest uppercase text-gold-accent bg-gold-accent/10 px-2 py-0.5 rounded border border-gold-accent/30 shrink-0 font-bold">
                      District Intel
                    </span>
                    <span className="text-text-secondary truncate">
                      {widgetArticles[0].title}
                    </span>
                  </div>
                  <Link
                    href={`/intel/${widgetArticles[0].slug}`}
                    className="font-mono text-[12px] tracking-wider uppercase text-gold-accent hover:underline shrink-0 flex items-center gap-1 font-semibold"
                  >
                    Read Briefing →
                  </Link>
                </div>
              )}

              {/* Granularity Switcher: Buildings vs Units (A-154) */}
              <div className="granularity-row">
                <div className="granularity-segmented" role="group" aria-label="Listing view mode">
                  <button
                    type="button"
                    onClick={() => setGranularity("buildings")}
                    className={`granularity-pill ${granularity === "buildings" ? "active" : ""}`}
                    aria-pressed={granularity === "buildings"}
                  >
                    <Building2 size={14} aria-hidden="true" />
                    <span>Buildings</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setGranularity("units")}
                    className={`granularity-pill ${granularity === "units" ? "active" : ""}`}
                    aria-pressed={granularity === "units"}
                  >
                    <DoorOpen size={14} aria-hidden="true" />
                    <span>Suites &amp; Stays</span>
                  </button>
                </div>
                <div className="granularity-meta">
                  <span className="granularity-count">
                    {resultLabel}
                  </span>
                  <select
                    className="directory-sort-select"
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value)}
                    aria-label="Sort spaces"
                    title="Sort visible results"
                  >
                    {SORT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="search-wrapper" data-scoutit-guide="scoutit-discover-search">
                <input
                  type="text"
                  className="global-search-input"
                  aria-label="Search spaces"
                  placeholder="Search city, building, or type..."
                  value={searchQuery}
                  onChange={(e) => updateFilters({ searchQuery: e.target.value })}
                />
                <div className="search-action-controls">
                  <button
                    type="button"
                    onClick={() => setShowMobileFilters(true)}
                    className={`mobile-filters-trigger ${activeFilterCount > 0 ? "has-active" : ""}`}
                    aria-haspopup="dialog"
                    aria-expanded={showMobileFilters}
                    aria-label={`Open filters${activeFilterCount > 0 ? `, ${activeFilterCount} active` : ""}`}
                  >
                    <SlidersHorizontal size={14} className="mobile-filter-icon" />
                    <span>FILTERS</span>
                    {activeFilterCount > 0 && (
                      <span className="mobile-filter-badge">{activeFilterCount}</span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowMap(!showMap)}
                    className={`directory-radar-btn${showMap ? " is-active" : ""}`}
                  >
                    {showMap ? (
                      <>
                        <X size={14} aria-hidden="true" />
                        <span>Close Map</span>
                      </>
                    ) : (
                      <>
                        <MapPin size={14} aria-hidden="true" />
                        <span>Map</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Active Filter Chips Rail (Single-Tap Clear) */}
              {activeFilterCount > 0 && (
                <div className="active-filters-rail" aria-label="Active filters">
                  <span className="active-filters-label">ACTIVE:</span>
                  {selectedSectors.map((sec) => (
                    <button
                      key={`sec-${sec}`}
                      type="button"
                      disabled={!filtersReady}
                      className="active-filter-chip"
                      onClick={() => setSelectedSectors(selectedSectors.filter((s) => s !== sec))}
                      title={`Remove ${sec} filter`}
                    >
                      <span>{sec}</span>
                      <span className="active-filter-chip-remove" aria-hidden="true">✕</span>
                    </button>
                  ))}
                  {selectedLocations.map((loc) => (
                    <button
                      key={`loc-${loc}`}
                      type="button"
                      className="active-filter-chip"
                      onClick={() => updateFilters({ selectedLocations: selectedLocations.filter((l) => l !== loc) })}
                      title={`Remove ${loc} filter`}
                    >
                      <span>{loc}</span>
                      <span className="active-filter-chip-remove" aria-hidden="true">✕</span>
                    </button>
                  ))}
                  {(priceMin !== null || priceMax !== null) && (
                    <button
                      type="button"
                      className="active-filter-chip"
                      onClick={() => {
                        updateFilters({ priceMinInput: "", priceMaxInput: "" });
                      }}
                      title="Remove custom price range"
                    >
                      <span>
                        {priceMin !== null && priceMax !== null
                          ? `${formatCompactPhp(priceMin)} - ${formatCompactPhp(priceMax)}`
                          : priceMin !== null
                            ? `Min ${formatCompactPhp(priceMin)}`
                            : `Up to ${formatCompactPhp(priceMax)}`}
                      </span>
                      <span className="active-filter-chip-remove" aria-hidden="true">✕</span>
                    </button>
                  )}
                  {selectedPriceBands.map((band) => (
                    <button
                      key={`band-${band}`}
                      type="button"
                      className="active-filter-chip"
                      onClick={() => updateFilters({ selectedPriceBands: selectedPriceBands.filter((b) => b !== band) })}
                      title={`Remove ${band} filter`}
                    >
                      <span>{band}</span>
                      <span className="active-filter-chip-remove" aria-hidden="true">✕</span>
                    </button>
                  ))}
                  {selectedPurposes.map((purpose) => (
                    <button
                      key={`purpose-${purpose}`}
                      type="button"
                      className="active-filter-chip"
                      onClick={() => updateFilters({ selectedPurposes: selectedPurposes.filter((p) => p !== purpose) })}
                      title={`Remove ${LISTING_PURPOSE_LABELS[purpose] || purpose} filter`}
                    >
                      <span>{LISTING_PURPOSE_LABELS[purpose] || purpose}</span>
                      <span className="active-filter-chip-remove" aria-hidden="true">✕</span>
                    </button>
                  ))}
                  {(sqmMin !== null || sqmMax !== null) && (
                    <button
                      type="button"
                      className="active-filter-chip"
                      onClick={() => {
                        updateFilters({ sqmMinInput: "", sqmMaxInput: "" });
                      }}
                      title="Remove size filter"
                    >
                      <span>
                        {sqmMin !== null && sqmMax !== null
                          ? `${sqmMin}-${sqmMax} sqm`
                          : sqmMin !== null
                            ? `${sqmMin}+ sqm`
                            : `Under ${sqmMax} sqm`}
                      </span>
                      <span className="active-filter-chip-remove" aria-hidden="true">✕</span>
                    </button>
                  )}
                  {minCapacity !== null && (
                    <button
                      type="button"
                      className="active-filter-chip"
                      onClick={() => updateFilters({ minCapacityInput: "" })}
                      title="Remove minimum guest capacity filter"
                    >
                      <span>{minCapacity}+ guests</span>
                      <span className="active-filter-chip-remove" aria-hidden="true">✕</span>
                    </button>
                  )}
                  {onlyWithUnits && (
                    <button
                      type="button"
                      className="active-filter-chip"
                      onClick={() => updateFilters({ onlyWithUnits: false })}
                      title="Remove available units filter"
                    >
                      <span>Has Units</span>
                      <span className="active-filter-chip-remove" aria-hidden="true">✕</span>
                    </button>
                  )}
                  {onlyWithPhotos && (
                    <button
                      type="button"
                      className="active-filter-chip"
                      onClick={() => updateFilters({ onlyWithPhotos: false })}
                      title="Remove photos filter"
                    >
                      <span>Has Photos</span>
                      <span className="active-filter-chip-remove" aria-hidden="true">✕</span>
                    </button>
                  )}
                  {selectedBuildingGrades.map((bg) => (
                    <button
                      key={`bg-${bg}`}
                      type="button"
                      className="active-filter-chip"
                      onClick={() => updateFilters({ selectedBuildingGrades: selectedBuildingGrades.filter((g) => g !== bg) })}
                      title={`Remove Grade ${bg} filter`}
                    >
                      <span>Grade {bg}</span>
                      <span className="active-filter-chip-remove" aria-hidden="true">✕</span>
                    </button>
                  ))}
                  {selectedBeds.map((bed) => (
                    <button
                      key={`bed-${bed}`}
                      type="button"
                      className="active-filter-chip"
                      onClick={() => updateFilters({ selectedBeds: selectedBeds.filter((b) => b !== bed) })}
                      title={`Remove ${bed} BR filter`}
                    >
                      <span>{bed} BR</span>
                      <span className="active-filter-chip-remove" aria-hidden="true">✕</span>
                    </button>
                  ))}
                  {selectedAesthetics.map((aes) => (
                    <button
                      key={`aes-${aes}`}
                      type="button"
                      className="active-filter-chip"
                      onClick={() => updateFilters({ selectedAesthetics: selectedAesthetics.filter((a) => a !== aes) })}
                      title={`Remove ${aes} filter`}
                    >
                      <span>{aes}</span>
                      <span className="active-filter-chip-remove" aria-hidden="true">✕</span>
                    </button>
                  ))}
                  {radius && radius !== "any" && (
                    <button
                      type="button"
                      className="active-filter-chip"
                      onClick={() => updateFilters({ radius: "any" })}
                      title="Remove proximity radius"
                    >
                      <span>{radius} km Radius</span>
                      <span className="active-filter-chip-remove" aria-hidden="true">✕</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="active-filters-reset-btn"
                    disabled={!filtersReady}
                    onClick={resetAllFilters}
                    title="Clear all active filters"
                  >
                    <RotateCcw size={11} />
                    <span>CLEAR ALL</span>
                  </button>
                </div>
              )}

              {showMap && (
                <InteractiveRadiusMap 
                  initialLng={centerLng}
                  initialLat={centerLat}
                  onClose={() => setShowMap(false)}
                  onSearch={(newRadiusKm, newLng, newLat) => {
                    updateFilters({ radius: newRadiusKm, centerLng: newLng, centerLat: newLat });
                  }}
                />
              )}

              {fetchError && rawProperties.length > 0 && (
                <div
                  role="alert"
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "12px",
                    marginBottom: "16px",
                    padding: "12px 16px",
                    borderRadius: "6px",
                    border: "1px solid var(--accent-muted)",
                    background: "var(--surface)",
                    color: "var(--text-primary)",
                    fontSize: "13px",
                  }}
                >
                  <span>{fetchErrorMessage || "The space registry is temporarily unavailable. Please try again shortly."}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setLoading(true);
                      setFetchError(false);
                      setFetchErrorMessage("");
                      setRetryCount((c) => c + 1);
                    }}
                    className="min-h-11 px-4 py-2 rounded-full border border-gold-accent text-gold-accent hover:bg-gold-accent hover:text-background font-mono text-xs uppercase tracking-wider transition"
                  >
                    Retry
                  </button>
                </div>
              )}

              <div className="directory-grid">
                {granularity === "units" ? (
                  flattenedUnits.length > 0 ? (
                    flattenedUnits.map(({ parent: p, unit: u, id }, idx) => {
                      const rawUnitPhoto = (Array.isArray(u.photos) && u.photos.length > 0 ? u.photos[0] : (u.image || u.photo)) || p.image;
                      const unitPhoto = typeof rawUnitPhoto === "string" ? rawUnitPhoto.trim() : "";
                      const unitTitle = u.name || `${p.title} - Unit ${u.unit_number || ""}`;
                      const uCat = u.unit_category || u.unitCategory || p.spaceCategory;
                      const uPurpose = u.listing_purpose || u.listingPurpose;
                      const unitHref = u.id ? `/property/${p.slug}/unit/${u.id}` : `/property/${p.slug}`;
                      return (
                        <div key={id} className="directory-card-enter">
                          <Link href={unitHref} className="property-preview-card">
                            <div className="property-card-visual">
                              <span className="property-city-badge">{p.city}</span>
                              {unitPhoto ? (
                                /* eslint-disable-next-line @next/next/no-img-element */
                                <img src={unitPhoto} srcSet={directoryPhotoSrcSet(unitPhoto)} sizes={DIRECTORY_PHOTO_SIZES} alt={`${unitTitle}${p.city ? ` in ${p.city}` : ""}`} className="property-card-img" width={480} height={320} loading={idx < 2 ? "eager" : "lazy"} fetchPriority={idx < 2 ? "high" : undefined} decoding="async" />
                              ) : (
                                <ImagePlaceholder className="property-card-img" label={unitTitle} />
                              )}
                            </div>

                            <div className="property-card-body">
                              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "8px", marginBottom: "6px" }}>
                                <h2>{unitTitle}</h2>
                                <span style={{ fontFamily: "var(--font-mono)", fontSize: "12px", color: "var(--accent)", letterSpacing: "0.08em", textTransform: "uppercase" }}>
                                  {p.title}
                                </span>
                              </div>
                              <p className="hook">{u.description || p.hook}</p>

                              {(() => {
                                const suiteBadges = [
                                  unitCategoryLabel(uCat),
                                  uPurpose ? uPurpose.toUpperCase() : null,
                                  u.size ? `${u.size} sqm` : null,
                                  u.bedrooms ? `${u.bedrooms} BR` : null,
                                  (u.details?.wifi_speed || u.details?.wifi_speed_mbps) ? `${u.details.wifi_speed || u.details.wifi_speed_mbps} Mbps WiFi` : null,
                                  (u.details?.min_stay || u.details?.min_stay_nights) ? `Min ${u.details.min_stay || u.details.min_stay_nights} Nights` : null,
                                ].filter(Boolean);
                                const visibleBadges = suiteBadges.slice(0, 4);
                                const extraBadges = suiteBadges.length - visibleBadges.length;
                                return (
                                  <div className="property-spec-badges">
                                    {visibleBadges.map((b, i) => (
                                      <span key={i} className="property-spec-badge">{b}</span>
                                    ))}
                                    {extraBadges > 0 && (
                                      <span className="property-spec-badge" title={suiteBadges.slice(4).join(", ")}>+{extraBadges}</span>
                                    )}
                                  </div>
                                );
                              })()}

                              <div className="property-card-footer">
                                <span style={{ fontFamily: "var(--font-mono)", fontSize: "12px", color: "var(--text-muted)" }}>
                                  {p.location}
                                </span>
                                <span className="property-action-btn">View Suite →</span>
                              </div>
                            </div>
                          </Link>
                        </div>
                      );
                    })
                  ) : fetchError && rawProperties.length === 0 ? (
                    <div className="directory-empty" role="alert">
                      <h2>Registry connection interrupted</h2>
                      <p>{fetchErrorMessage || "Unable to connect to the space database right now. Please try again shortly."}</p>
                      <button
                        type="button"
                        onClick={() => {
                          setLoading(true);
                          setFetchError(false);
                          setFetchErrorMessage("");
                          setRetryCount((c) => c + 1);
                        }}
                        className="founding-cta min-h-11"
                        style={{ marginTop: "16px", cursor: "pointer", background: "none", border: "1px solid var(--accent-muted)" }}
                      >
                        Retry Connection →
                      </button>
                    </div>
                  ) : (
                    <div className="directory-empty">
                      <h2>No suites match these filters</h2>
                      <p>No individual suites or stays match current search criteria. Try switching back to Buildings view or clearing filters.</p>
                      <button
                        type="button"
                        onClick={() => setGranularity("buildings")}
                        className="founding-cta"
                        style={{ marginTop: "16px", cursor: "pointer", background: "none", border: "1px solid var(--accent-muted)" }}
                      >
                        View Buildings & Estates ({visibleBuildings.length} available) →
                      </button>
                    </div>
                  )
                ) : visibleBuildings.length > 0 ? (
                  visibleBuildings.map((p, idx) => {
                    const specBadges = getCardSpecBadges(p);
                    const isCompared = compareList.some(item => item.id === p.id);
                    return (
                    <div key={p.id} className="directory-card-enter">
                      <div className="property-preview-card">
                        <Link href={`/property/${p.slug}`} tabIndex={-1} aria-hidden="true" style={{ textDecoration: 'none', color: 'inherit' }}>
                          <div className="property-card-visual">
                            <span className="property-city-badge">{p.city}</span>
                            { }
                            {p.image ? (
                              /* eslint-disable-next-line @next/next/no-img-element */
                              <img src={p.image} srcSet={directoryPhotoSrcSet(p.image)} sizes={DIRECTORY_PHOTO_SIZES} alt={`${p.title || "Property"}${p.city ? ` in ${p.city}` : ""}`} className="property-card-img" width={480} height={320} loading={idx < 2 ? "eager" : "lazy"} fetchPriority={idx < 2 ? "high" : undefined} decoding="async" />
                            ) : (
                              <ImagePlaceholder className="property-card-img" label={p.title} />
                            )}
                          </div>
                        </Link>

                        <div className="property-card-body">
                          <Link href={`/property/${p.slug}`} className="property-card-heading-link" style={{ textDecoration: 'none', color: 'inherit' }}>
                            <h2>{p.title}<ProvenanceBadge record={p} /></h2>
                            <p className="hook">{p.hook}</p>

                            {/* Price intentionally omitted on cards — shown only in "Your Move" (compliance). */}

                            {(() => {
                              const allBadges = [
                                p.spaceCategory,
                                p.aestheticTag,
                                ...specBadges,
                              ].filter(Boolean);
                              const visibleBadges = allBadges.slice(0, 4);
                              const extraBadges = allBadges.length - visibleBadges.length;
                              return (
                                <div className="property-spec-badges">
                                  {visibleBadges.map((b, i) => (
                                    <span key={i} className="property-spec-badge">{b}</span>
                                  ))}
                                  {extraBadges > 0 && (
                                    <span className="property-spec-badge" title={allBadges.slice(4).join(", ")}>+{extraBadges}</span>
                                  )}
                                </div>
                              );
                            })()}
                          </Link>

                          {p.units_inventory && p.units_inventory.length > 0 && (
                            <div className="property-units-tray">
                              <div className="property-units-header">
                                <span className="property-units-kicker">
                                  Active Units ({p.units_inventory.length})
                                </span>
                                <span className="property-units-direct">
                                  Direct Access
                                </span>
                              </div>
                              <div className="property-units-chips">
                                {p.units_inventory.slice(0, 2).map((u, uIdx) => (
                                  <button
                                    key={u.id || uIdx}
                                    type="button"
                                    onClick={() => router.push(u.id ? `/property/${p.slug}/unit/${u.id}` : `/property/${p.slug}`)}
                                    className="unit-tray-chip"
                                  >
                                    <DoorOpen size={12} style={{ color: "var(--accent)" }} />
                                    <span className="unit-tray-chip-name">{u.name || `Unit ${u.unit_number || uIdx + 1}`}</span>
                                    {u.unit_category && (
                                      <span className="unit-tray-chip-cat">
                                        · {unitCategoryLabel(u.unit_category)}
                                      </span>
                                    )}
                                  </button>
                                ))}
                                {p.units_inventory.length > 2 && (
                                  <span className="unit-tray-more">
                                    +{p.units_inventory.length - 2} more
                                  </span>
                                )}
                              </div>
                            </div>
                          )}

                          <div className="property-card-footer">
                            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                              <button
                                type="button"
                                className={`compare-toggle-btn${isCompared ? " active" : ""}`}
                                aria-label={`Compare ${p.title}`}
                                aria-pressed={isCompared}
                                disabled={compareLimitReached && !isCompared}
                                onClick={() => toggleCompare(p)}
                              >
                                {isCompared ? "✓ Added" : "+ Compare"}
                              </button>
                              <ReactionButtons
                                propertyId={p.slug || p.id}
                                legacyPropertyId={p.id}
                                propertyTitle={p.title}
                                category={p.spaceCategory}
                                city={p.city}
                                small={true}
                              />
                            </div>
                            <Link href={`/property/${p.slug}`} aria-label={`View ${p.title}`} className="property-action-btn" style={{ textDecoration: 'none' }}>View Space <span aria-hidden="true">→</span></Link>
                          </div>
                        </div>
                      </div>
                    </div>
                    );
                  })
                ) : (
                  /* Same split as the brokers roster: an empty DIRECTORY is a
                     founding invitation, an empty FILTER result is a search
                     miss. Merging them tells a first-time visitor that ScoutIt
                     has nothing, which is the one thing a directory must never
                     accidentally say. */
                  fetchError && rawProperties.length === 0 ? (
                    <div className="directory-empty" role="alert">
                      <h2>Registry connection interrupted</h2>
                      <p>{fetchErrorMessage || "Unable to connect to the space database right now. Please try again shortly."}</p>
                      <button
                        type="button"
                        onClick={() => {
                          setLoading(true);
                          setFetchError(false);
                          setFetchErrorMessage("");
                          setRetryCount((c) => c + 1);
                        }}
                        className="founding-cta min-h-11"
                        style={{ marginTop: "16px", cursor: "pointer", background: "none", border: "1px solid var(--accent-muted)" }}
                      >
                        Retry Connection →
                      </button>
                    </div>
                  ) : visibleRawBuildings.length === 0 ? (
                    <div className="directory-empty">
                      <h2>The first spaces are being verified</h2>
                      <p>
                        List yours and it becomes one of the first verified spaces in the directory.{" "}
                        <InfoTip tipId="verifyingSpaces" label="Why verified first" />
                      </p>
                      <Link href="/dashboard" className="founding-cta">
                        List a space →
                      </Link>
                    </div>
                  ) : (
                    <div className="directory-empty">
                      <h2>No spaces match these filters</h2>
                      <p>Try clearing a filter or widening your search parameters.</p>
                      <button
                        type="button"
                        onClick={resetAllFilters}
                        className="founding-cta"
                        style={{ marginTop: "16px", cursor: "pointer", background: "none", border: "1px solid var(--accent-muted)" }}
                      >
                        Reset all filters ({visibleRawBuildings.length} spaces available) →
                      </button>
                    </div>
                  )
                )}
              </div>
            </section>

            {/* Mobile Dedicated Filter Drawer (Bottom Sheet) */}
            {showMobileFilters && typeof document !== "undefined" && createPortal(
              <div ref={mobileFiltersRef} className="mobile-filter-drawer" role="dialog" aria-modal="true" aria-label="Filters">
                <div className="mobile-filter-drawer-scrim" onClick={closeMobileFilters} />
                <div className="mobile-filter-drawer-sheet">
                  <header className="mobile-drawer-header">
                    <div className="mobile-drawer-title-group">
                      <span className="mobile-drawer-title">FILTERS</span>
                      {activeFilterCount > 0 && (
                        <span className="mobile-drawer-active-badge">{activeFilterCount} ACTIVE</span>
                      )}
                    </div>
                    <div className="mobile-drawer-actions">
                      {activeFilterCount > 0 && (
                        <button
                          type="button"
                          className="mobile-drawer-reset-btn"
                          onClick={resetAllFilters}
                        >
                          <RotateCcw size={12} />
                          <span>RESET ALL</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="mobile-drawer-close-btn"
                        onClick={closeMobileFilters}
                        aria-label="Close filters"
                      >
                        <X size={18} />
                      </button>
                    </div>
                  </header>

                  <div className="mobile-drawer-body">
                    {renderFilterSections()}
                  </div>

                  <footer className="mobile-drawer-footer">
                    <button
                      type="button"
                      className="mobile-drawer-apply-btn"
                      onClick={closeMobileFilters}
                    >
                      SHOW {resultLabel}
                    </button>
                  </footer>
                </div>
              </div>,
              document.body
            )}
          </div>
        )}

        {hasCompareSelection && (
          <div ref={compareTrayRef} className="compare-action-bar" role="region" aria-label="Compare selections">
            <div className="compare-count" role="status">
              {compareList.length === 1 ? "Select one more space to compare" : `${compareList.length} of 3 spaces selected`}
            </div>
            <div className="compare-actions">
              <button type="button" className="compare-clear" onClick={() => setCompareList([])}>Clear</button>
              <button type="button" className="compare-view" disabled={compareList.length < 2} onClick={() => setShowMatrix(true)}>View Matrix</button>
            </div>
          </div>
        )}

        {showMatrix && (
          <ComparisonMatrix
            properties={compareList}
            onRemove={(id) => {
              setCompareList((prev) => {
                const next = prev.filter((item) => item.id !== id);
                if (next.length < 2) setShowMatrix(false);
                return next;
              });
            }}
            onClose={() => setShowMatrix(false)}
          />
        )}
      </main>
      <Footer />
    </div>
  );
}

// Split out of src/app/property/page.js on 2026-08-08 so the page shell could
// become a SERVER component, and given an `initialProperties` prop so the
// directory grid itself server-renders. See the header comment in page.js.
export default PropertyDirectoryContent;
