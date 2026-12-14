"use client";

import { useState, useEffect, useRef, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { useDashboard } from "../../context/DashboardContext";
import { CardGridSkeleton } from "./DashboardSkeleton";
import { Bookmark, Search, Building2, Camera, FolderOpen, Radio } from "lucide-react";
import { getSession } from "@/lib/authClient";
import SignalDossierCard from "@/components/stratosphere/SignalDossierCard";
import { getLocalSavedSignals } from "@/lib/savedSignalsClient";
import PostMoveEcosystem from "./PostMoveEcosystem";
import RecommendationInvitation from "./RecommendationInvitation";
import VaultOfHonor from "./VaultOfHonor";
import ResidentPassportCard from "./ResidentPassportCard";

const ComparisonMatrix = dynamic(() => import("@/components/property/ComparisonMatrix"), { ssr: false });
const CommunityConnectModal = dynamic(() => import("@/components/stratosphere/CommunityConnectModal"), { ssr: false });

import maplibregl from '@/lib/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import MapCreditControl from '@/components/maps/MapCreditControl';
import { isWebglSupported } from '@/lib/webglCheck';
import MapFallback2D from '@/components/ui/MapFallback2D';
import circle from '@turf/circle';
import { sanitizeError } from "@/lib/sanitizeError";
import SimpleDetail from "@/components/ui/SimpleDetail";
import InfoTip from "@/components/ui/InfoTip";

export default function BuyerMode() {
  const router = useRouter();
  const [showMap, setShowMap] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [radius, setRadius] = useState("5");
  const [radarCenter, setRadarCenter] = useState(null);
  const [selectedForCompare, setSelectedForCompare] = useState([]);
  const [isComparisonOpen, setIsComparisonOpen] = useState(false);
  const [savedSignals, setSavedSignals] = useState([]);
  const [loadingSignals, setLoadingSignals] = useState(true);
  const [showAllSignals, setShowAllSignals] = useState(false);
  const [shortlistTab, setShortlistTab] = useState("spaces");
  const [connectModalSignal, setConnectModalSignal] = useState(null);

  // Area watch — device-local (same pattern as Your Board), so the toggle is
  // real state instead of a fire-and-forget toast that pretends to subscribe.
  const [areaWatch, setAreaWatch] = useState(false);
  const { listings, catalogue = [], intel = [], savedIds, toggleSave, addToast, searchByRadius, DEFAULT_MAP_CENTER, isLoading, currentUser } = useDashboard();
  const searchRef = useRef(null);
  const mapContainerRef = useRef(null);
  const mapInstance = useRef(null);

  useEffect(() => {
    let alive = true;
    const loadSignals = async () => {
      try {
        const localList = getLocalSavedSignals();
        const { data: { session } } = await getSession().catch(() => ({ data: {} }));
        const token = session?.access_token;
        if (!token) {
          if (alive) {
            setSavedSignals(localList);
            setLoadingSignals(false);
          }
          return;
        }
        const res = await fetch("/api/community/signals?saved=1", {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          const data = await res.json();
          if (alive && data?.ok && Array.isArray(data.signals)) {
            const serverSignals = data.signals;
            const serverIds = new Set(serverSignals.map((s) => s.id));
            const merged = [...serverSignals];
            for (const loc of localList) {
              if (!serverIds.has(loc.id)) {
                merged.push({ ...loc, isSaved: true });
              }
            }
            setSavedSignals(merged);
          }
        } else if (alive && localList.length > 0) {
          setSavedSignals(localList);
        }
      } catch {
        if (alive) {
          const localList = getLocalSavedSignals();
          if (localList.length > 0) setSavedSignals(localList);
        }
      } finally {
        if (alive) setLoadingSignals(false);
      }
    };
    loadSignals();

    const handleSavedChanged = (e) => {
      if (e.detail && typeof e.detail.isSaved === "boolean") {
        if (!e.detail.isSaved) {
          setSavedSignals((prev) => prev.filter((s) => s.id !== e.detail.signalId));
        } else if (e.detail.signal) {
          setSavedSignals((prev) => {
            if (prev.some((s) => s.id === e.detail.signalId)) return prev;
            return [{ ...e.detail.signal, isSaved: true }, ...prev];
          });
        }
      }
    };
    if (typeof window !== "undefined") {
      window.addEventListener("scoutit:signal-saved-changed", handleSavedChanged);
    }

    return () => {
      alive = false;
      if (typeof window !== "undefined") {
        window.removeEventListener("scoutit:signal-saved-changed", handleSavedChanged);
      }
    };
  }, [currentUser?.id]);

  // Store markers to clean them up when listings change
  const markersRef = useRef([]);

  // Market Intelligence rail drag-to-scroll interaction
  const intelRailRef = useRef(null);
  const isDraggingIntel = useRef(false);
  const startXIntel = useRef(0);
  const scrollLeftIntel = useRef(0);
  const hasMovedIntel = useRef(false);

  const onIntelMouseDown = (e) => {
    const el = intelRailRef.current;
    if (!el) return;
    isDraggingIntel.current = true;
    hasMovedIntel.current = false;
    startXIntel.current = e.pageX - el.offsetLeft;
    scrollLeftIntel.current = el.scrollLeft;
  };

  const onIntelMouseMove = (e) => {
    if (!isDraggingIntel.current) return;
    const el = intelRailRef.current;
    if (!el) return;
    const x = e.pageX - el.offsetLeft;
    const walk = (x - startXIntel.current) * 1.4;
    if (Math.abs(walk) > 4) {
      hasMovedIntel.current = true;
    }
    el.scrollLeft = scrollLeftIntel.current - walk;
  };

  const onIntelMouseUp = () => {
    isDraggingIntel.current = false;
  };

  const handleIntelCardClick = (e) => {
    if (hasMovedIntel.current) {
      e.preventDefault();
      hasMovedIntel.current = false;
    }
  };

  const publicListings = useMemo(
    () => (Array.isArray(catalogue) && catalogue.length > 0 ? catalogue : listings.filter((l) => l.ownerId === "scoutit-cms")).filter((l) => !l.isDuplicateOfAirtable),
    [catalogue, listings]
  );

  // ⚡ Bolt Optimization: Memoize filtered listings to avoid O(N*C) calculations on every keystroke
  const filteredListings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return publicListings;

    return publicListings.filter(item =>
      [item.title, item.type, item.loc, item.desc].some(v => v && v.toLowerCase().includes(q))
    );
  }, [publicListings, searchQuery]);

  const briefings = useMemo(
    () => (Array.isArray(intel) ? intel.filter((art) => art && (art.slug || art.id) && art.title).slice(0, 3) : []),
    [intel]
  );

  const [mapError, setMapError] = useState(null);
  const [mapLoaded, setMapLoaded] = useState(false);

  useEffect(() => {
    setRadarCenter(DEFAULT_MAP_CENTER);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 1. Initialize Mapbox (now MapLibre)
  useEffect(() => {
    if (showMap && mapContainerRef.current) {
      if (!isWebglSupported()) {
        setMapError("Hardware 3D WebGL acceleration is unavailable on this device.");
        return;
      }
      try {
        setMapError(null);
        const map = new maplibregl.Map({
          // CVE-2026-85061 sink: MapCreditControl draws the credit instead.
          attributionControl: false,
          container: mapContainerRef.current,
          style: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
          center: DEFAULT_MAP_CENTER, // Makati
          zoom: 12,
          pitch: 45
        });

        map.on('error', (e) => {
          console.error("MapLibre Error Event:", e);
          if (e && e.error) {
             setMapError(sanitizeError(e.error, 'Map failed to load.'));
          }
        });

        map.addControl(new maplibregl.NavigationControl(), 'top-right');
        map.addControl(new MapCreditControl(), 'bottom-right');
        mapInstance.current = map;

        // Ensure the map resizes correctly if the container layout changes
        map.on('load', () => {
          map.resize();

          // Add radar source and layers
          if (!map.getSource('radar-source')) {
            map.addSource('radar-source', {
              type: 'geojson',
              data: { type: 'FeatureCollection', features: [] }
            });
            map.addLayer({
              id: 'radar-fill',
              type: 'fill',
              source: 'radar-source',
              paint: {
                'fill-color': '#E8AE3C',
                'fill-opacity': 0.1
              }
            });
            map.addLayer({
              id: 'radar-stroke',
              type: 'line',
              source: 'radar-source',
              paint: {
                'line-color': '#E8AE3C',
                'line-width': 2,
                'line-opacity': 0.8,
                'line-dasharray': [2, 2]
              }
            });
          }
          setMapLoaded(true);

          // Add draggable radar center pin
          const radarMarkerEl = document.createElement('div');
          radarMarkerEl.className = 'w-6 h-6 rounded-full border-2 border-gold-accent bg-gold-accent/20 cursor-move flex items-center justify-center backdrop-blur-sm shadow-[0_0_15px_rgba(var(--accent-rgb),0.5)]';
          const innerDot = document.createElement('div');
          innerDot.className = 'w-2 h-2 rounded-full bg-gold-accent';
          radarMarkerEl.appendChild(innerDot);

          const radarMarker = new maplibregl.Marker({ element: radarMarkerEl, draggable: true })
            .setLngLat(DEFAULT_MAP_CENTER)
            .addTo(map);

          radarMarker.on('dragend', () => {
            const lngLat = radarMarker.getLngLat();
            setRadarCenter([lngLat.lng, lngLat.lat]);
          });
        });

        setTimeout(() => {
          if (mapInstance.current) mapInstance.current.resize();
        }, 500);

        return () => {
          map.remove();
          mapInstance.current = null;
        };
      } catch (err) {
        console.error("MapLibre Initialization Error:", err);
        setMapError(sanitizeError(err, 'Map failed to load.'));
      }
    }
  }, [showMap, DEFAULT_MAP_CENTER]);

  // 2. Sync Markers
  useEffect(() => {
    if (!mapInstance.current || !showMap) return;

    // Clear existing markers
    markersRef.current.forEach(m => m.remove());
    markersRef.current = [];

    // Add markers for filtered listings
    filteredListings.forEach(listing => {
      let coords = null;
      if (listing.coordinates) {
        const match = listing.coordinates.match(/POINT\(([^ ]+) ([^)]+)\)/);
        if (match) {
          coords = [parseFloat(match[1]), parseFloat(match[2])];
        }
      }

      if (coords) {
        // Marker element with craft SVG icon (antislop-ui)
        const el = document.createElement('div');
        el.className = 'w-8 h-8 rounded-full bg-gold-accent flex items-center justify-center text-sm shadow-[0_0_15px_rgba(var(--accent-rgb),0.6)] cursor-pointer hover:scale-110 transition-transform text-background font-bold border-2 border-surface z-10';
        el.innerHTML = listing.hasMedia
          ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg>'
          : '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect width="16" height="20" x="4" y="2" rx="2" ry="2"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01"/><path d="M16 6h.01"/><path d="M12 6h.01"/><path d="M12 10h.01"/><path d="M12 14h.01"/><path d="M16 10h.01"/><path d="M16 14h.01"/><path d="M8 10h.01"/><path d="M8 14h.01"/></svg>';

        // Secure Popup DOM Construction to prevent XSS
        const popupContent = document.createElement('div');
        popupContent.className = 'bg-surface border border-gold-accent/20 p-4 rounded-lg shadow-xl w-60';
        
        const typeEl = document.createElement('div');
        typeEl.className = 'text-[12px] text-gold-accent font-label-caps uppercase tracking-widest mb-1';
        typeEl.textContent = listing.type;
        
        const titleEl = document.createElement('div');
        titleEl.className = 'text-sm font-working-title text-white truncate mb-1';
        titleEl.textContent = listing.title;
        
        const locEl = document.createElement('div');
        locEl.className = 'text-xs text-text-secondary truncate mb-3';
        locEl.textContent = listing.loc;
        
        const linkEl = document.createElement('a');
        linkEl.href = `/property/${listing.slug || listing.id}`;
        linkEl.className = 'block text-center w-full text-[12px] font-label-caps tracking-widest uppercase bg-gold-accent/10 hover:bg-gold-accent/20 text-gold-accent py-2 rounded transition';
        linkEl.textContent = 'View Property';
        
        popupContent.appendChild(typeEl);
        popupContent.appendChild(titleEl);
        popupContent.appendChild(locEl);
        popupContent.appendChild(linkEl);

        const popup = new maplibregl.Popup({ offset: 25, closeButton: false })
          .setDOMContent(popupContent);

        const marker = new maplibregl.Marker({ element: el })
          .setLngLat(coords)
          .setPopup(popup)
          .addTo(mapInstance.current);

        markersRef.current.push(marker);
      }
    });
  }, [showMap, filteredListings]);

  // 3. Sync Radar Overlay
  useEffect(() => {
    if (!mapInstance.current || !mapLoaded || !showMap || !radarCenter) return;
    const map = mapInstance.current;
    if (!map.getSource('radar-source')) return;

    if (radius === 'any') {
      map.getSource('radar-source').setData({ type: 'FeatureCollection', features: [] });
    } else {
      const radiusKm = parseFloat(radius);
      if (!isNaN(radiusKm)) {
        try {
          const radarCircle = circle(radarCenter, radiusKm, { steps: 64, units: 'kilometers' });
          map.getSource('radar-source').setData(radarCircle);
        } catch (err) {
          console.error("Error drawing radar circle:", err);
        }
      }
    }
  }, [mapLoaded, radius, radarCenter, showMap]);

  useEffect(() => {
    if (!showMap || !radarCenter) return;
    searchByRadius(radius, radarCenter[0], radarCenter[1]);
    return () => searchByRadius("any");
  }, [showMap, radarCenter, radius, searchByRadius]);

  const handleRadiusChange = (e) => {
    const val = e.target.value;
    setRadius(val);
    if (val !== 'any') {
      addToast(`Radar set to ${val}km`, "●");
    } else {
      addToast(`Radar removed. Showing all areas.`, "○");
    }
  };

  useEffect(() => {
    try {
      setAreaWatch(localStorage.getItem("scoutit_area_watch") === "metro-manila");
    } catch { /* localStorage unavailable */ }
  }, []);

  const toggleAreaWatch = () => {
    const next = !areaWatch;
    setAreaWatch(next);
    try {
      if (next) localStorage.setItem("scoutit_area_watch", "metro-manila");
      else localStorage.removeItem("scoutit_area_watch");
    } catch { /* localStorage unavailable */ }
    addToast(
      next
        ? "Watching Metro Manila: new drops surface at the top of your feed."
        : "Stopped watching Metro Manila.",
      next ? "●" : "○"
    );
  };

  // Mobile bottom-bar primary action
  useEffect(() => {
    const onPrimary = (e) => {
      if (e.detail?.mode === "buyer" || e.detail?.mode === "exploring") {
        window.scrollTo({ top: 0, behavior: "smooth" });
        searchRef.current?.focus();
      }
    };
    window.addEventListener("scoutit:primary-action", onPrimary);
    return () => window.removeEventListener("scoutit:primary-action", onPrimary);
  }, []);

  const newFeedListings = filteredListings.slice(0, 5);
  
  // ⚡ Bolt Optimization: Memoize saved listings mapping and filtering
  const savedFiltered = useMemo(() => {
    const _actualSavedListings = listings
      .filter(l => savedIds.includes(l.id) && l.ownerId === 'scoutit-cms' && !l.isDuplicateOfAirtable)
      .map(l => ({
        id: l.id,
        slug: l.slug,
        type: l.spaceCategory || l.type || 'Property',
        title: l.title,
        desc: l.desc || l.description || '',
        loc: l.location || l.loc || 'Location hidden',
        hasMedia: Boolean(l.hasMedia),
      }));
      
    const q = searchQuery.trim().toLowerCase();
    if (!q) return _actualSavedListings;
    
    return _actualSavedListings.filter(item => 
      [item.title, item.type, item.loc, item.desc].some(v => v && v.toLowerCase().includes(q))
    );
  }, [listings, savedIds, searchQuery]);

  const toggleCompareSelect = (id) => {
    setSelectedForCompare(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : (prev.length < 4 ? [...prev, id] : prev)
    );
  };

  const comparedProperties = useMemo(() => {
    if (selectedForCompare.length > 0) {
      return listings.filter(l => selectedForCompare.includes(l.id));
    }
    return listings.filter(l => savedIds.includes(l.id) && l.ownerId === 'scoutit-cms' && !l.isDuplicateOfAirtable).slice(0, 4);
  }, [listings, selectedForCompare, savedIds]);

  const renderSavedListingCard = (item) => {
    const isSelected = selectedForCompare.includes(item.id);
    return (
      <div className={`card-atmosphere hov-card rounded-lg p-4 transition h-full group relative shrink-0 min-w-[240px] max-w-[85vw] md:min-w-[280px] ${isSelected ? 'border-gold-accent bg-gold-accent/5' : 'hover:border-gold-accent'}`}>
        <Link href={`/property/${item.slug || item.id}`} className="flex items-center gap-4">
          <div className="w-16 h-16 bg-surface-alt rounded-lg border border-surface-variant/60 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform text-gold-accent">
            {item.hasMedia ? <Camera size={26} strokeWidth={1.8} /> : <Building2 size={26} strokeWidth={1.8} />}
          </div>
          <div className="flex flex-col overflow-hidden pr-24">
            <div className="text-gold-accent font-label-caps text-[12px] tracking-widest uppercase mb-1">{item.type}</div>
            <div className="font-working-title text-on-surface truncate group-hover:underline">{item.title}</div>
            <div className="text-xs text-text-secondary truncate mt-0.5">{item.loc || 'Metro Manila'}</div>
          </div>
        </Link>
          <div className="absolute top-3 right-3 flex items-center gap-1.5">
            <button
              type="button"
              aria-label={`Compare ${item.title}`}
              aria-pressed={isSelected}
              disabled={!isSelected && selectedForCompare.length >= 4}
              className={`min-h-11 min-w-11 inline-flex items-center justify-center rounded text-xs transition ${isSelected ? 'bg-gold-accent text-black font-bold' : 'bg-surface/80 text-text-secondary hover:text-gold-accent'}`}
              onClick={() => toggleCompareSelect(item.id)}
            >
              {isSelected ? "✓" : "+"}
            </button>
            {/* A-084. Icon-only, so it needs a name; and it is a toggle, so it
                needs an announced state. Without aria-pressed a screen-reader
                user cannot tell a saved item from an unsaved one — the label
                and the state have to move together. */}
            <button 
              className="min-h-11 min-w-11 inline-flex items-center justify-center text-xl drop-shadow-md hover:scale-110 transition-transform"
              aria-pressed={savedIds.includes(item.id)}
              aria-label={
                savedIds.includes(item.id)
                  ? `Remove ${item.title} from your board`
                  : `Save ${item.title} to your board`
              }
              onClick={() => toggleSave(item)}
            >
              {savedIds.includes(item.id)
                ? <Bookmark strokeWidth={1.5} size="1em" className="text-gold-accent" />
                : <Bookmark strokeWidth={1.5} size="1em" className="text-text-secondary" />}
            </button>
          </div>
      </div>
    );
  };

  const VerticalListingCard = ({ item }) => (
    <Link href={`/property/${item.slug || item.id}`} className="block shrink-0 w-[280px] max-w-[80vw] snap-start relative">
      <div className="card-atmosphere hov-card rounded-lg p-0 flex flex-col hover:border-text-secondary transition cursor-pointer overflow-hidden group h-full">
        <div className="h-40 bg-surface-alt border-b border-surface-variant/40 flex items-center justify-center group-hover:scale-105 transition-transform duration-200 text-gold-accent">
          {item.hasMedia ? <Camera size={44} strokeWidth={1.6} /> : <Building2 size={44} strokeWidth={1.6} />}
        </div>
        <div className="p-4 flex flex-col">
          <div className="text-gold-accent font-label-caps text-[12px] tracking-widest uppercase mb-1">{item.type}</div>
          <div className="font-working-title text-on-surface mb-1 truncate group-hover:underline">{item.title}</div>
          <div className="text-xs text-text-secondary truncate">{item.loc || 'Location hidden'}</div>
        </div>
        {/* A-084. See the note on the compact card's toggle above: the pair
            must stay identical or one of them silently loses its state. */}
        <button 
          className="absolute top-4 right-4 min-h-11 min-w-11 inline-flex items-center justify-center text-2xl drop-shadow-md hover:scale-110 transition-transform bg-background/40 backdrop-blur-sm border border-white/10 rounded-full"
          aria-pressed={savedIds.includes(item.id)}
          aria-label={
            savedIds.includes(item.id)
              ? `Remove ${item.title} from your board`
              : `Save ${item.title} to your board`
          }
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            toggleSave(item);
          }}
        >
          {savedIds.includes(item.id)
            ? <Bookmark strokeWidth={1.5} size="1em" className="text-gold-accent" />
            : <Bookmark strokeWidth={1.5} size="1em" className="text-text-secondary" />}
        </button>
      </div>
    </Link>
  );

  return (
    <div className="w-full max-w-7xl mx-auto px-4 md:px-8 flex flex-col gap-8 pb-24 animate-[fadeIn_0.5s_ease-out]">
      {/* A-096: the buyer lens rendered zero h1 — every other role lens has
          one. Screen-reader-only: the visual composition is unchanged. */}
      <h1 className="sr-only">Buyer workspace</h1>

      {/* Harmonic Workspace Header */}
      <div className="border-b border-surface-variant pb-5 mb-2">
        <span className="font-label-caps text-xs tracking-widest text-gold-accent uppercase mb-1 block">
          Seeker Workspace
        </span>
        <h2 className="font-headline-editorial text-3xl md:text-5xl text-gradient-gold">Explore spaces</h2>
        <p className="text-sm text-text-secondary mt-1 max-w-2xl">
          Your saved spaces, local signals, and viewings.
        </p>
      </div>

      {/* Search Header */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 border-b border-white/[0.04] pb-6">
        <div className="flex flex-col md:flex-row w-full lg:w-auto gap-3 flex-1 min-w-0">
          <div className="relative w-full md:max-w-md group">
            <span className="pointer-events-none absolute z-10 left-4 top-1/2 -translate-y-1/2 text-text-secondary group-focus-within:text-gold-accent transition-colors duration-300"><Search strokeWidth={1.5} size="1em" /></span>
            <input
              type="text"
              ref={searchRef}
              className="w-full bg-surface/40 backdrop-blur-xl border border-white/[0.04] rounded-full pr-4 py-3 text-on-surface focus:outline-none focus:border-gold-accent/50 focus:bg-surface/80 transition-all duration-300 shadow-[inset_0_1px_1px_rgba(var(--text-primary-rgb),0.05)] placeholder:text-text-muted"
              style={{ paddingLeft: "44px" }}
              aria-label="Search spaces, areas, or signals"
              placeholder="Search spaces or areas"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          
        </div>
        
        <div className="flex w-full items-center justify-between gap-2 flex-wrap lg:w-auto">
          <Link
            href="/stratosphere?view=radar&role=buyer"
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-gold-accent/40 bg-gold-accent/10 hover:bg-gold-accent/20 text-gold-accent text-xs font-mono tracking-wider uppercase transition min-h-[44px]"
            title="Explore full-screen spatial radar in Stratosphere"
          >
            <Radio size={14} className="text-gold-accent" />
            <span>Live Radar</span>
          </Link>
          <div role="group" aria-label="Space view" className="flex rounded-lg border border-surface-variant bg-surface">
            {["List", "Map"].map((label) => (
              <button
                key={label}
                type="button"
                aria-pressed={showMap === (label === "Map")}
                onClick={() => setShowMap(label === "Map")}
                className="min-h-11 min-w-12 rounded-md px-2 font-mono text-xs uppercase tracking-wider text-text-secondary aria-pressed:bg-gold-accent/15 aria-pressed:text-gold-bright"
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {showMap ? (
        <div className="w-full h-[600px] bg-surface border border-surface-variant rounded-lg overflow-hidden relative shadow-[0_0_30px_rgba(var(--accent-rgb),0.05)]">
          
          {mapError ? (
            <MapFallback2D
              lat={DEFAULT_MAP_CENTER?.[1] || 14.5547}
              lng={DEFAULT_MAP_CENTER?.[0] || 121.0244}
              title="Property Spatial Radar"
              style={{ width: '100%', height: '100%', position: 'absolute', top: 0, left: 0 }}
            />
          ) : (
            <div ref={mapContainerRef} style={{ width: '100%', height: '100%', position: 'absolute', top: 0, left: 0 }} />
          )}
          
          <div className="absolute bottom-6 left-6 z-10 flex flex-col gap-2 max-w-[calc(100%-6rem)]">
            <div className="bg-background/40 backdrop-blur-2xl border border-white/[0.04] p-5 rounded-2xl shadow-[0_8px_32px_rgba(var(--bg-rgb),0.4)] break-words">
              <div className="text-[12px] font-label-caps tracking-widest text-gold-accent mb-1 uppercase">
                Spatial Intelligence
              </div>
              <div className="font-working-title text-on-surface text-lg">{filteredListings.filter(l => l.coordinates).length} properties in radar</div>
              {radius !== 'any' && <div className="text-xs text-text-secondary mt-1">{radius} km from the map pin</div>}
              <Link
                href="/stratosphere?view=radar&role=buyer"
                className="mt-3 inline-flex items-center gap-1.5 text-xs font-mono tracking-wider text-gold-accent hover:underline uppercase"
              >
                Open Full-Screen in Stratosphere →
              </Link>
            </div>
            
            <select
              aria-label="Search radius"
              className="bg-background/40 backdrop-blur-2xl border border-white/[0.04] text-on-surface text-sm rounded-xl px-4 py-3 w-full focus:outline-none focus:border-gold-accent/50 transition-all duration-300 cursor-pointer shadow-[0_8px_32px_rgba(var(--bg-rgb),0.4)]"
              value={radius}
              onChange={handleRadiusChange}
            >
              <option value="any">Search: Metro Manila Wide</option>
              <option value="2">Within 2km (Immediate District)</option>
              <option value="5">Within 5km (Core CBDs)</option>
              <option value="10">Within 10km (Metropolitan)</option>
              <option value="25">Within 25km (Regional Belt)</option>
            </select>
          </div>
            
            <button 
              className="absolute bottom-6 right-6 pointer-events-auto bg-surface-container border border-surface-variant hover:border-gold-accent text-on-surface rounded-full w-12 h-12 flex items-center justify-center shadow-lg transition"
              onClick={() => setShowMap(false)} aria-label="Close"
            >
              ✕
            </button>
        </div>
      ) : (
        <>
          {/* A-038 — feedback invitation for a completed two-sided handshake.
              Above the archive because it is time-sensitive and below the
              search because it must never come before what the buyer opened
              the dashboard to do. Renders nothing at all unless the server
              says this person actually has a qualifying connection. */}
          <RecommendationInvitation />

          {/* Shortlist: Saved Spaces + Signals to Follow Up */}
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-surface-variant pb-3">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="font-headline-editorial text-2xl text-on-surface flex min-w-0 items-center gap-2">
                  <span>Shortlist</span>
                  <InfoTip tipId="privateSaves" label="About private saves" />
                </h2>
                <div role="group" aria-label="Shortlist sections" className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    aria-pressed={shortlistTab === "spaces"}
                    onClick={() => setShortlistTab("spaces")}
                    className={`min-h-11 inline-flex items-center gap-1.5 rounded-full border px-4 py-2 font-mono text-xs uppercase tracking-wider transition ${
                      shortlistTab === "spaces"
                        ? "border-gold-accent/60 bg-gold-accent/20 text-gold-bright font-bold"
                        : "border-surface-variant bg-surface/60 text-text-secondary hover:text-on-surface"
                    }`}
                  >
                    <span>Saved Spaces</span>
                    <span className="font-data-tabular text-text-muted">({savedFiltered.length})</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={shortlistTab === "signals"}
                    onClick={() => setShortlistTab("signals")}
                    className={`min-h-11 inline-flex items-center gap-1.5 rounded-full border px-4 py-2 font-mono text-xs uppercase tracking-wider transition ${
                      shortlistTab === "signals"
                        ? "border-gold-accent/60 bg-gold-accent/20 text-gold-bright font-bold"
                        : "border-surface-variant bg-surface/60 text-text-secondary hover:text-on-surface"
                    }`}
                  >
                    <span>Signals to Follow Up</span>
                    <span className="font-data-tabular text-text-muted">({savedSignals.length})</span>
                  </button>
                </div>
              </div>

              {shortlistTab === "spaces" ? (
                <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                  {(savedFiltered.length >= 2 || selectedForCompare.length > 0) && (
                    <button
                      type="button"
                      disabled={comparedProperties.length < 2}
                      onClick={() => setIsComparisonOpen(true)}
                      className="min-h-11 font-label-caps text-[12px] tracking-widest uppercase text-gold-accent hover:bg-gold-accent/10 border border-gold-accent/30 px-3 py-1.5 rounded transition cursor-pointer font-bold"
                    >
                      Compare Board ({comparedProperties.length}) ➔
                    </button>
                  )}
                  <Link href="/wishlist" className="min-h-11 inline-flex items-center text-[12px] font-label-caps tracking-widest uppercase text-gold-accent hover:underline px-1">View all →</Link>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-3 sm:gap-4">
                  <Link
                    href="/wishlist"
                    className="min-h-11 inline-flex items-center text-[12px] font-label-caps tracking-widest uppercase text-text-secondary hover:text-gold-accent hover:underline px-1"
                  >
                    View on Your Board →
                  </Link>
                  <Link
                    href="/stratosphere?view=radar&role=buyer"
                    className="min-h-11 inline-flex items-center text-[12px] font-label-caps tracking-widest uppercase text-gold-accent hover:underline px-1"
                  >
                    Explore Live Radar →
                  </Link>
                </div>
              )}
            </div>

            {shortlistTab === "spaces" ? (
              <>
                <p className="text-xs text-text-secondary">Tracked assets and saved market briefs. Select items to compare specifications side-by-side.</p>
                <div className="flex gap-4 overflow-x-auto pb-4 snap-x hide-scrollbar -mx-4 px-4 md:mx-0 md:px-0 scroll-px-4">
                  {savedFiltered.map(item => (
                    <div key={item.id} className="snap-start">
                      {renderSavedListingCard(item)}
                    </div>
                  ))}
                  {isLoading && savedFiltered.length === 0 && (
                    <div className="w-full">
                      <CardGridSkeleton count={3} label="Loading your board" />
                    </div>
                  )}
                  {!isLoading && savedFiltered.length === 0 && (
                    <div className="bg-surface/50 border border-dashed border-white/[0.08] rounded-xl p-8 w-full text-center flex flex-col items-center justify-center">
                      <FolderOpen size={36} className="text-gold-accent/60 mb-3" />
                      <div className="font-working-title text-base text-on-surface mb-1">Your Board is ready</div>
                      <p className="text-xs text-text-secondary max-w-sm mb-4 leading-relaxed">
                        Saved spaces and intelligence briefs appear here. <InfoTip tipId="privateSaves" label="About private saves" />
                      </p>
                      <Link href="/property" className="font-label-caps text-[12px] tracking-widest uppercase text-background bg-gold-accent hover:opacity-90 px-4 py-2 rounded transition active:scale-95 shadow-[0_0_12px_rgba(var(--accent-bright-rgb),0.2)] font-bold min-h-[44px] inline-flex items-center">
                        Explore Curated Spaces →
                      </Link>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <>
                <p className="text-xs text-text-secondary">
                  Market opportunities, building progress, and community updates you saved for follow-up.
                </p>
                {loadingSignals ? (
                  <p className="text-xs font-mono text-text-muted py-6 text-center">Loading your saved signals…</p>
                ) : savedSignals.length === 0 ? (
                  <div className="bg-surface/50 border border-dashed border-white/[0.08] rounded-xl p-8 w-full text-center flex flex-col items-center justify-center">
                    <Radio size={36} className="text-gold-accent/60 mb-3" />
                    <div className="font-working-title text-base text-on-surface mb-1">No saved signals yet</div>
                    <p className="text-xs text-text-secondary max-w-sm mb-4 leading-relaxed">
                      Bookmark market signals, demands, and developments on Stratosphere to track them here.
                    </p>
                    <Link
                      href="/stratosphere?view=radar&role=buyer"
                      className="font-label-caps text-[12px] tracking-widest uppercase text-background bg-gold-accent hover:opacity-90 px-4 py-2 rounded transition active:scale-95 shadow-[0_0_12px_rgba(var(--accent-bright-rgb),0.2)] font-bold min-h-[44px] inline-flex items-center"
                    >
                      Explore Live Radar →
                    </Link>
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                      {(showAllSignals ? savedSignals : savedSignals.slice(0, 6)).map((signal) => (
                        <SignalDossierCard
                          key={signal.id}
                          signal={{ ...signal, isSaved: true }}
                          onSelect={(sig) => router.push(`/stratosphere?view=radar&signal=${encodeURIComponent(sig.id)}`)}
                          onConnect={(sig) => setConnectModalSignal(sig)}
                        />
                      ))}
                    </div>
                    {savedSignals.length > 6 && (
                      <div className="flex justify-center mt-3">
                        <button
                          type="button"
                          onClick={() => setShowAllSignals((v) => !v)}
                          className="min-h-11 font-mono text-xs uppercase tracking-widest text-gold-accent hover:underline py-2.5 px-4 border border-gold-accent/30 rounded-lg bg-surface/50 transition active:scale-95"
                        >
                          {showAllSignals
                            ? `Show Less (6 of ${savedSignals.length}) ↑`
                            : `Show All (${savedSignals.length}) Follow-ups ↓`}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </div>

          {/* Feed Rail (New in Area) */}
          <div className="flex flex-col gap-4 mt-8">
            <h2 className="font-headline-editorial text-2xl text-on-surface flex flex-wrap items-center justify-between gap-2 border-b border-surface-variant pb-2">
              <span>New in Metro Manila <InfoTip tipId="areaWatch" label="About area watch" /></span>
              <div className="flex flex-wrap items-center gap-2 sm:gap-4">
                <button
                  className={`font-label-caps tracking-widest uppercase text-[12px] px-4 py-2 rounded transition flex items-center gap-1.5 ${areaWatch ? 'text-gold-accent bg-gold-accent/10 border border-gold-accent/40' : 'text-background bg-gold-accent shadow-[0_0_10px_rgba(var(--accent-bright-rgb),0.3)] hover:opacity-90 hover:scale-105'}`}
                  onClick={toggleAreaWatch}
                  aria-pressed={areaWatch}
                >
                  {areaWatch ? '✓ Watching Area' : '+ Watch Area'}
                </button>
                <button
                  className="text-[12px] font-label-caps tracking-widest uppercase text-gold-accent hover:underline py-2.5 px-1 -my-1"
                  onClick={() => setShowMap(true)}
                >
                  View Map
                </button>
              </div>
            </h2>
            <div className="flex gap-4 overflow-x-auto pb-6 snap-x hide-scrollbar -mx-4 px-4 md:mx-0 md:px-0 scroll-px-4">
              {newFeedListings.map(item => (
                <VerticalListingCard key={item.id} item={item} />
              ))}
              {isLoading && newFeedListings.length === 0 && (
                <div className="w-full">
                  <CardGridSkeleton count={3} label="Loading new spaces in your area" />
                </div>
              )}
              {!isLoading && newFeedListings.length === 0 ? (
                <div className="w-full flex flex-col items-center justify-center p-8 md:p-12 bg-surface/50 border border-surface-variant/50 border-dashed rounded-xl break-words">
                  <div className="w-16 h-16 rounded-full border border-gold-accent/30 bg-surface flex items-center justify-center text-gold-accent mb-4">
                    <Search strokeWidth={1.5} size="1.5em" />
                  </div>
                  <h3 className="font-headline-editorial text-xl text-on-surface mb-2">The Ledger is Quiet</h3>
                  <p className="text-sm text-text-secondary text-center mb-6 max-w-md">
                    No spaces match your search right now. Clear filters or browse all spaces.
                  </p>
                  <Link href="/property" className="min-h-11 inline-flex items-center font-label-caps tracking-widest uppercase text-[12px] text-gold-accent border border-gold-accent/30 bg-gold-accent/10 px-6 py-3 rounded hover:bg-gold-accent/20 transition">
                    Browse All Spaces ({publicListings.length})
                  </Link>
                </div>
              ) : (
                <div className="block shrink-0 w-[280px] snap-start h-full">
                  <Link href="/property" className="h-full min-h-[250px] rounded-lg border border-surface-variant bg-surface-alt text-on-surface hover:border-gold-accent hover:bg-gold-accent/5 transition flex flex-col items-center justify-center gap-4 group">
                    <div className="w-16 h-16 rounded-full border border-gold-accent/30 bg-surface flex items-center justify-center text-gold-accent group-hover:scale-110 transition-transform">
                      <Search strokeWidth={1.5} size="1.5em" />
                    </div>
                    <div className="text-center">
                      <span className="font-working-title text-sm block mb-1">Browse All Spaces</span>
                      <span className="text-xs text-text-secondary">{publicListings.length} active spaces</span>
                    </div>
                  </Link>
                </div>
              )}
            </div>
          </div>

          {/* Intel Teaser Rail.
              A-083 6.3: the Market Intel rail is `detail` — a whole secondary
              block. It collapses behind its own heading in Simple and is
              untouched in Pro. The property cards, Your Board, the search and
              every empty state above are core and unmarked, so they survive
              automatically rather than by anyone remembering to protect them. */}
          <SimpleDetail label="Market Intelligence">
          <div className="flex flex-col gap-4 mt-8">
            <h2 className="font-headline-editorial text-2xl text-on-surface flex items-center justify-between">
              Market Intelligence
              <Link href="/intel" className="min-h-11 inline-flex items-center text-xs font-working-title text-gold-accent hover:underline px-1">View Archives</Link>
            </h2>
            {briefings.length > 0 ? (
              <div
                ref={intelRailRef}
                onMouseDown={onIntelMouseDown}
                onMouseMove={onIntelMouseMove}
                onMouseUp={onIntelMouseUp}
                onMouseLeave={onIntelMouseUp}
                className="flex md:grid md:grid-cols-3 gap-6 overflow-x-auto md:overflow-x-visible pb-6 md:pb-0 snap-x md:snap-none hide-scrollbar -mx-4 px-4 md:mx-0 md:px-0 scroll-px-4 select-none cursor-grab active:cursor-grabbing md:cursor-default"
              >
                {briefings.map((art) => (
                  <Link
                    key={art.slug || art.id}
                    href={art.slug ? `/intel/${art.slug}` : "/intel"}
                    onClick={handleIntelCardClick}
                    className="block shrink-0 w-[300px] max-w-[85vw] md:w-auto md:max-w-none md:shrink snap-start h-full"
                  >
                    <div className="card-atmosphere-gold hov-glow rounded-lg p-6 flex flex-col justify-between transition cursor-pointer group h-full">
                      <div>
                        <span className="inline-block bg-gold-accent/10 text-gold-accent font-label-caps text-[12px] tracking-widest uppercase px-2 py-1 rounded mb-4">
                          {art.category || "Market Intel"}{art.city ? ` (${art.city})` : ""}
                        </span>
                        <h3 className="font-headline-editorial text-xl text-on-surface mb-2">{art.title}</h3>
                        {art.excerpt && (
                          <p className="text-sm text-text-secondary leading-relaxed line-clamp-3">{art.excerpt}</p>
                        )}
                      </div>
                      <div className="mt-6 font-working-title text-sm text-gold-accent group-hover:underline flex items-center gap-2">
                        Read Full Brief <span>→</span>
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-surface-variant bg-surface/40 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <p className="text-sm text-text-secondary">
                  Explore district briefs, yield trends, and supply updates in the Intelligence Archive.
                </p>
                <Link
                  href="/intel"
                  className="min-h-11 shrink-0 inline-flex items-center justify-center rounded border border-gold-accent/40 bg-gold-accent/10 px-4 py-2 font-label-caps text-xs uppercase tracking-wider text-gold-accent hover:bg-gold-accent/20 transition"
                >
                  Browse Market Briefings
                </Link>
              </div>
            )}
          </div>
          </SimpleDetail>

          {/* Post-Move Ecosystem */}
          <details className="rounded-xl border border-surface-variant bg-surface/30 mt-6">
            <summary className="min-h-11 px-4 py-3 cursor-pointer font-label-caps text-xs uppercase tracking-widest text-text-secondary hover:text-on-surface flex items-center justify-between gap-3">
              <span>Post-Move Ecosystem &amp; Move-In Checklist</span>
              <span className="text-gold-accent">Expand</span>
            </summary>
            <div className="px-4 pb-6">
              <PostMoveEcosystem />
            </div>
          </details>
        </>
      )}

      {/* Resident Passport & Tenancy Trust Credential (A-182) */}
      <details className="rounded-xl border border-surface-variant bg-surface/30">
        <summary className="min-h-11 px-4 py-3 cursor-pointer font-label-caps text-xs uppercase tracking-widest text-text-secondary hover:text-on-surface flex items-center justify-between gap-3">
          <span>Resident Passport &amp; Tenancy Credential</span>
          <span className="text-gold-accent">Expand</span>
        </summary>
        <div className="px-4 pb-4">
          <ResidentPassportCard />
        </div>
      </details>

      {/* Vault of Honor — badges/achievements sit below the core content (search + saved + intel) */}
      <details className="rounded-xl border border-surface-variant bg-surface/30">
        <summary className="min-h-11 px-4 py-3 cursor-pointer font-label-caps text-xs uppercase tracking-widest text-text-secondary hover:text-on-surface flex items-center justify-between gap-3">
          <span>Vault of Honor &amp; Charter Badges</span>
          <span className="text-gold-accent">Expand</span>
        </summary>
        <div className="px-4 pb-4">
          <VaultOfHonor />
        </div>
      </details>

      {/* Floating Compare Action Bar (UX Direction §8 & MAP §15).
          Full-width bar on a phone, centred pill from sm up: one non-wrapping
          pill at this content width overruns a 390px viewport, and because it
          is centred it clips both ends at once rather than one. */}
      {selectedForCompare.length > 0 && (
        <div className="fixed z-50 bottom-[calc(90px+env(safe-area-inset-bottom))] sm:bottom-6 left-3 right-3 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:max-w-[calc(100vw-2rem)] bg-surface/95 backdrop-blur-xl border border-gold-accent/40 rounded-2xl sm:rounded-full px-4 sm:px-6 py-3 sm:py-3.5 shadow-[0_8px_32px_rgba(var(--bg-rgb),0.8)] flex items-center justify-between sm:justify-start gap-3 sm:gap-4 motion-safe:animate-[compareBarIn_200ms_cubic-bezier(0.23,1,0.32,1)]">
          <span className="font-mono text-xs uppercase tracking-widest text-gold-accent font-bold truncate">
            <span className="sm:hidden">{selectedForCompare.length} Selected</span>
            <span className="hidden sm:inline">{selectedForCompare.length} Spaces Selected</span>
          </span>
          <button
            type="button"
            disabled={comparedProperties.length < 2}
            onClick={() => setIsComparisonOpen(true)}
            className="shrink-0 px-4 min-h-11 sm:min-h-0 sm:py-1.5 rounded-full bg-gold-accent text-black font-mono text-xs uppercase tracking-wider font-bold hover:opacity-90 transition active:scale-95 shadow-[0_0_15px_rgba(var(--accent-bright-rgb),0.4)]"
          >
            <span className="sm:hidden">Compare</span>
            <span className="hidden sm:inline">Launch Comparison Matrix ➔</span>
          </button>
          <button
            type="button"
            onClick={() => setSelectedForCompare([])}
            className="shrink-0 min-h-11 sm:min-h-0 px-2 sm:px-1 text-muted hover:text-text-primary text-xs font-mono uppercase tracking-wider transition"
          >
            Clear
          </button>
        </div>
      )}

      {/* Comparison Matrix Modal */}
      {isComparisonOpen && comparedProperties.length >= 2 && (
        <ComparisonMatrix
          properties={comparedProperties}
          onClose={() => setIsComparisonOpen(false)}
        />
      )}

      <CommunityConnectModal
        signal={connectModalSignal}
        isOpen={Boolean(connectModalSignal)}
        onClose={() => setConnectModalSignal(null)}
      />

      <style jsx global>{`
        .hide-scrollbar::-webkit-scrollbar {
          display: none;
        }
        .hide-scrollbar {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }
      `}</style>
    </div>
  );
}
