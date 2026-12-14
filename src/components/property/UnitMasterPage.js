"use client";

/* Dynamic CMS image URLs are intentionally rendered without Next's optimizer. */
/* eslint-disable @next/next/no-img-element */

import { useEffect, useState, useRef, useMemo, useCallback } from "react";
import Link from "next/link";
import "@/app/property/[id]/property-detail.css";
import dynamic from "next/dynamic";
import { motionSafeScrollBehavior } from "@/lib/scrollBehavior";
import ProvenanceBadge from "@/components/ui/ProvenanceBadge";
import InViewport from "@/components/ui/InViewport";
import { canSee, getCurrentTier } from "@/lib/entitlements";
import { MONETIZATION_PHASES, resolveMonetizationPhase } from "@/lib/monetizationGate";
import SimpleDetail from "@/components/ui/SimpleDetail";
import { CHILD_SPACE_LEVEL_LABEL, childSpaceDisplayName, getPropertyHierarchy } from "@/lib/propertyHierarchy";

// Dynamically import heavy modals & widgets
const FloodRiskBadge = dynamic(() => import("@/components/property/FloodRiskBadge"), { ssr: false });
const UnitInquiryModal = dynamic(() => import("@/components/property/UnitInquiryModal"), { ssr: false });
const DirectCallModal = dynamic(() => import("@/components/property/DirectCallModal"), { ssr: false });
const OperatorRequestModal = dynamic(() => import("@/components/property/OperatorRequestModal"), { ssr: false });
const PromoteModal = dynamic(() => import("@/components/property/PromoteModal"), { ssr: false });
const SpatialVaultWidget = dynamic(() => import("@/components/property/SpatialVaultWidget"), { ssr: false });
import { Phone, Building2 } from "lucide-react";
import SemanticChip from "@/components/ui/SemanticChip";
import { unitCategoryLabel, isStrCategory } from "@/lib/unitCategory";
import {
  unitCapacity,
  scenarioCapacity,
  unitTypeLabel,
} from "@/lib/unitMasterPage";

const SpatialCanvas = dynamic(() => import("@/components/maps/SpatialCanvas"), {
  ssr: false,
  loading: () => (
    <div style={{ height: "300px", background: "var(--surface)", border: "0.5px solid var(--border)", borderRadius: "8px", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <span style={{ fontFamily: "var(--font-mono)", fontSize: "12px", letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--text-muted)" }}>Loading spatial canvas…</span>
    </div>
  ),
});

const SpecCard = ({ label, value }) => {
  if (value == null || value === "") return null;
  return (
    <div className="spec-bento">
      <div className="spec-bento-label">{label}</div>
      <div className="spec-bento-value">{value}</div>
    </div>
  );
};

// ── `initialProperty` — SERVER-SUPPLIED FIRST PAINT (2026-08-08) ─────
// ACTION 01_NOW D2. This component fetched /api/cms on mount, so the whole page
// body was "Loading Child-space Intelligence…" in the first HTML response.
// `generateMetadata` in the route IS server-side and correct, so crawlers were
// getting a good <title> wrapped around an empty page — and unit pages are the
// single biggest unrealised SEO asset ("Unit 3801 Ridgeline", "Penthouse
// Ridgeline", "5BR Ridgeline"): genuinely distinct Spaces, not thin content.
//
// The route now loads the property server-side and passes it here. Note the
// route was ALREADY fetching it inside generateMetadata and discarding the
// result, while the client re-fetched the entire CMS — one page, two loads,
// neither reaching the crawler.
//
// `previewProperty` (dashboard drawer) keeps its own meaning: an unsaved record
// being previewed. `initialProperty` is the published one, server-rendered.
export default function UnitMasterPage({ slug, unitId, previewProperty, previewUnit, initialProperty = null }) {
  const seeded = previewProperty || initialProperty;
  const [property, setProperty] = useState(seeded);
  const [loading, setLoading] = useState(!seeded);
  const [loadError, setLoadError] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [isInquiryOpen, setIsInquiryOpen] = useState(false);
  const [isCallModalOpen, setIsCallModalOpen] = useState(false);
  const [isOperatorRequestOpen, setIsOperatorRequestOpen] = useState(false);
  const [isPromoteOpen, setIsPromoteOpen] = useState(false);
  const [inquiryPrefill, setInquiryPrefill] = useState("");
  const [unlockedVault, setUnlockedVault] = useState(false);
  
  // Photo states
  const [currentImageIndex, setCurrentImageIndex] = useState(0);
  const [photoMode, setPhotoMode] = useState("natural");
  const [isAutoPlaying, setIsAutoPlaying] = useState(true);
  const [isPhotoHovered, setIsPhotoHovered] = useState(false);
  const [isLightboxOpen, setIsLightboxOpen] = useState(false);
  const touchStartX = useRef(null);

  // Tab & scroll states
  const [activeTab, setActiveTab] = useState("space");
  const [activeScenarioId, setActiveScenarioId] = useState(null);
  const scrollRef = useRef(null);
  const isDragging = useRef(false);
  const startX = useRef(0);
  const scrollStart = useRef(0);
  const pointerDownX = useRef(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);

  useEffect(() => {
    const isZeroPaywall = resolveMonetizationPhase() === MONETIZATION_PHASES.PILOT_ZERO_PAYWALL;
    const effectiveTier = isZeroPaywall ? "universe" : getCurrentTier();
    setUnlockedVault(canSee("vault", effectiveTier));
  }, []);

  useEffect(() => {
    if (previewProperty) {
      setProperty(previewProperty);
      setLoading(false);
      return;
    }

    // Server already handed us the record — don't re-fetch the entire CMS just
    // to arrive at the same object. This is the request that made a unit page
    // download every property on the platform to render one unit.
    if (initialProperty) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoadError(false);
    (async () => {
      try {
        const res = await fetch("/api/cms");
        if (!res.ok) {
          throw new Error(`CMS unavailable (${res.status})`);
        }
        const data = await res.json();
        const match = (data.properties || []).find(
          (p) =>
            (p.slug && p.slug.toLowerCase() === (slug || "").toLowerCase()) ||
            (p.id && p.id === slug)
        );
        if (!cancelled) {
          setProperty(match || null);
          setLoadError(false);
        }
      } catch (e) {
        console.error("Failed to load property for unit page", e);
        if (!cancelled) {
          setProperty(null);
          setLoadError(true);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [slug, previewProperty, initialProperty, retryNonce]);

  // Manage nav scroll indicators
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const handleScroll = () => {
      setCanScrollLeft(el.scrollLeft > 5);
      setCanScrollRight(el.scrollLeft < el.scrollWidth - el.clientWidth - 5);
    };
    el.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("resize", handleScroll);
    handleScroll();
    return () => {
      el.removeEventListener("scroll", handleScroll);
      window.removeEventListener("resize", handleScroll);
    };
  }, [loading]);

  const unitIndex = property?.units_inventory?.findIndex((u) => u.id === unitId) ?? -1;
  const unit = previewUnit || (unitIndex >= 0 ? property?.units_inventory?.[unitIndex] : null);
  const hierarchy = getPropertyHierarchy(property);
  const unitDisplayName = childSpaceDisplayName(unit?.name, Math.max(unitIndex, 0), property);
  const d = unit?.details || {};
  const scenarios = useMemo(() => {
    const value = unit?.subdivision_scenarios ?? unit?.subdivisionScenarios;
    return Array.isArray(value) ? value : [];
  }, [unit]);

  const photos = useMemo(() => {
    return Array.isArray(unit?.photos) && unit.photos.filter(Boolean).length
      ? unit.photos.filter(Boolean)
      : (unit?.image || unit?.photo ? [unit.image || unit.photo] : []);
  }, [unit]);

  const hasPhotos = photos.length > 0;
  const displayPhotos = useMemo(() => hasPhotos ? photos : [null], [hasPhotos, photos]);
  const activeScenario = useMemo(() => scenarios.find((s) => s.id === activeScenarioId) || scenarios[0] || null, [scenarios, activeScenarioId]);
  const cap = useMemo(() => unit ? unitCapacity(unit) : null, [unit]);
  const features = useMemo(() => Array.isArray(unit?.features) ? unit.features : [], [unit]);
  const inclusions = Array.isArray(d.lease_inclusions) ? d.lease_inclusions.filter(Boolean) : [];

  const anyModalOpen = isInquiryOpen || isCallModalOpen || isOperatorRequestOpen || isPromoteOpen || isLightboxOpen;

  useEffect(() => {
    if (!isAutoPlaying || isPhotoHovered || anyModalOpen || displayPhotos.length <= 1) return;
    const timer = setInterval(() => {
      setCurrentImageIndex((i) => (i + 1) % displayPhotos.length);
    }, 5000);
    return () => clearInterval(timer);
  }, [isAutoPlaying, isPhotoHovered, anyModalOpen, displayPhotos.length]);

  const goPrev = useCallback(() => setCurrentImageIndex(i => (i === 0 ? displayPhotos.length - 1 : i - 1)), [displayPhotos.length]);
  const goNext = useCallback(() => setCurrentImageIndex(i => (i + 1) % displayPhotos.length), [displayPhotos.length]);

  // Keyboard navigation for photo lightbox
  useEffect(() => {
    if (!isLightboxOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === "Escape") setIsLightboxOpen(false);
      if (e.key === "ArrowLeft") goPrev();
      if (e.key === "ArrowRight") goNext();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isLightboxOpen, goPrev, goNext]);

  if (loading) {
    return (
      <div style={{ minHeight: "100dvh", display: "flex", alignItems: "center", justifyContent: "center", background: "var(--bg)" }}>
        <h1 className="sr-only">Child-space Intelligence</h1>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: "12px", color: "var(--text-muted)", letterSpacing: "0.12em", textTransform: "uppercase" }}>
          Loading Child-space Intelligence…
        </span>
      </div>
    );
  }

  if (loadError) {
    return (
      <div style={{ minHeight: "100dvh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", background: "var(--bg)", gap: "16px", padding: "24px", textAlign: "center" }}>
        <h1 style={{ fontFamily: "var(--font-body)", fontSize: "20px", color: "var(--text-primary)" }}>
          Unable to reach the property directory.
        </h1>
        <p style={{ fontFamily: "var(--font-body)", fontSize: "14px", color: "var(--text-secondary)", maxWidth: "420px" }}>
          The listing service is temporarily unavailable. Your unit link may still be valid once the connection recovers.
        </p>
        <button
          type="button"
          onClick={() => {
            setLoadError(false);
            setLoading(true);
            setRetryNonce((n) => n + 1);
          }}
          style={{
            minHeight: "44px",
            padding: "10px 20px",
            borderRadius: "6px",
            border: "1px solid var(--accent-muted)",
            background: "rgba(var(--accent-rgb), 0.12)",
            color: "var(--accent-bright)",
            fontFamily: "var(--font-mono)",
            fontSize: "12px",
            letterSpacing: "0.1em",
            textTransform: "uppercase",
            cursor: "pointer",
          }}
        >
          Retry
        </button>
      </div>
    );
  }

  if (!property || !unit) {
    return (
      <div style={{ minHeight: "100dvh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", background: "var(--bg)", gap: "16px" }}>
        <h1 style={{ fontFamily: "var(--font-body)", fontSize: "20px", color: "var(--text-primary)" }}>This {hierarchy.childLabel.toLowerCase()} could not be found.</h1>
        {property?.slug && (
          <Link href={`/property/${property.slug}`} style={{ color: "var(--accent)", fontFamily: "var(--font-mono)", fontSize: "12px", letterSpacing: "0.1em", textTransform: "uppercase" }}>
            ← Back to {property.title}
          </Link>
        )}
      </div>
    );
  }

  const operatorName = unit.operator_display_name || unit.operatorDisplayName || null;

  const availabilityStatus = unit.availability_status || unit.availabilityStatus || "available";
  const availabilityLabel =
    availabilityStatus === "occupied" ? "Currently Occupied"
      : availabilityStatus === "coming_soon" ? "Coming Soon"
        : "Available";

  const openInquiry = (prefill) => {
    setInquiryPrefill(prefill || "");
    setIsInquiryOpen(true);
  };

  // ── Auto-next slideshow timer (pauses on hover/touch) ──
  // ── Photo touch navigation ──────────────────────────
  const handleTouchStart = (e) => {
    setIsPhotoHovered(true);
    touchStartX.current = e.touches[0].clientX;
  };
  const handleTouchEnd = (e) => {
    setIsPhotoHovered(false);
    const diff = e.changedTouches[0].clientX - touchStartX.current;
    if (diff > 50) goPrev();
    else if (diff < -50) goNext();
  };

  // ── Drag-to-scroll handlers ───────────────────
  const DRAG_THRESHOLD = 6;
  const onDragStart = (e) => {
    if (e.pointerType === "touch") return;
    pointerDownX.current = e.pageX;
    scrollStart.current  = scrollRef.current.scrollLeft;
  };
  const onDragEnd = (e) => {
    pointerDownX.current = null;
    if (!isDragging.current) return;
    isDragging.current = false;
    if (scrollRef.current) {
      scrollRef.current.style.cursor = "grab";
      scrollRef.current.style.scrollBehavior = "";
      if (e?.pointerId != null) {
        try { scrollRef.current.releasePointerCapture(e.pointerId); } catch {}
      }
    }
  };
  const onDragMove = (e) => {
    if (pointerDownX.current == null) return;
    if (!isDragging.current) {
      if (Math.abs(e.pageX - pointerDownX.current) < DRAG_THRESHOLD) return;
      isDragging.current = true;
      startX.current = pointerDownX.current;
      scrollRef.current.style.cursor = "grabbing";
      scrollRef.current.style.scrollBehavior = "auto";
      try { scrollRef.current.setPointerCapture(e.pointerId); } catch {}
    }
    e.preventDefault();
    const delta = (e.pageX - startX.current) * 1.5;
    scrollRef.current.scrollLeft = scrollStart.current - delta;
  };

  const chapters = [
    { id: "space", label: "The Space" },
    ...(d.differentiator ? [{ id: "diff", label: "The Differentiator" }] : []),
    { id: "vault", label: "The Vault" },
    { id: "terms", label: "Terms & Fit-Out" },
    { id: "building", label: "The Building" },
    { id: "yourmove", label: "Your Move" },
  ];

  function selectChapter(index, keyboard) {
    const button = scrollRef.current.querySelectorAll('[role="tab"]')[index];
    setActiveTab(chapters[index].id);
    if (keyboard) button.focus({ preventScroll: true });
    button.scrollIntoView({
      behavior: keyboard ? "instant" : motionSafeScrollBehavior(),
      block: window.innerWidth <= 768 ? "start" : "nearest",
      inline: "nearest",
    });
  }

  function handleChapterKey(event, index) {
    const count = chapters.length;
    const targets = {
      ArrowLeft: (index + count - 1) % count,
      ArrowRight: (index + 1) % count,
      Home: 0,
      End: count - 1,
    };
    if (!Object.hasOwn(targets, event.key)) return;
    event.preventDefault();
    selectChapter(targets[event.key], true);
  }

  function panelProps(id) {
    return {
      id: `panel-${id}`,
      role: "tabpanel",
      "aria-labelledby": `unit-tab-${id}`,
      "aria-hidden": activeTab !== id,
      className: `chapter-panel ${activeTab === id ? "active" : ""}`,
      inert: activeTab !== id,
    };
  }
  const ACCENT = "var(--accent)";

  return (
    <>
      <div className="grain" />
      <div className="page" style={{ position: "relative" }}>
        
        {/* Back Link Overlay */}
        <Link
          href={`/property/${property.slug}`}
          style={{ position: "absolute", top: "24px", left: "24px", zIndex: 100, color: "var(--text-muted)", fontFamily: "var(--font-mono)", fontSize: "12px", letterSpacing: "0.12em", textTransform: "uppercase", background: "var(--surface-variant)", padding: "8px 12px", minHeight: "44px", display: "inline-flex", alignItems: "center", borderRadius: "4px", backdropFilter: "blur(4px)", textDecoration: "none", border: "0.5px solid var(--border)" }}
        >
          ← Back to {property.title}
        </Link>

        {/* ════ ZONE 1 – PHOTO ════ */}
        <div
          className="zone-photo"
          id="photoZone"
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          onMouseEnter={() => setIsPhotoHovered(true)}
          onMouseLeave={() => setIsPhotoHovered(false)}
          onClick={(e) => {
            const sel = typeof window !== "undefined" && window.getSelection()?.toString();
            if (sel && sel.trim().length > 0) return;
            if (e.target.closest("button, a, input, select, textarea, .hero-intel, .mobile-hero-intel, .photo-controls, .photo-arrow, .platform-nav, .platform-back-btn")) return;
            if (hasPhotos) setIsLightboxOpen(true);
          }}
        >
          {displayPhotos.map((url, i) => (
            <div
              key={i}
              className={`photo-slide ${photoMode} ${currentImageIndex === i ? "active" : ""}`}
              style={url
                ? { backgroundImage: `url("${url}")`, backgroundPosition: "center", backgroundSize: "cover" }
                : { background: "linear-gradient(160deg, var(--surface2), var(--bg))", display: "flex", alignItems: "center", justifyContent: "center" }}
            >
              {url ? (
                <img
                  src={url}
                  alt={`${unitDisplayName} at ${property?.title || "Property"} - ${property?.location || property?.city || 'Philippines'} | Unit Photo ${i + 1} of ${displayPhotos.length}`}
                  width={1200}
                  height={800}
                  loading={i === 0 ? "eager" : "lazy"}
                  fetchPriority={i === 0 ? "high" : undefined}
                  decoding="async"
                  style={{ width: "100%", height: "100%", objectFit: "cover", opacity: 0 }}
                  itemProp="image"
                />
              ) : (
                <span style={{ fontFamily: "var(--font-mono)", fontSize: "12px", color: "var(--text-muted)", letterSpacing: "0.12em", textTransform: "uppercase" }}>
                  Unit imagery pending
                </span>
              )}
            </div>
          ))}

          <div className="light-shaft" />
          <div className="photo-fade-top" />
          <div className="photo-fade-left" />
          <div className="photo-fade-bottom" />

          {/* Hero Intel */}
          <div className="hero-intel" onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()} onMouseUp={(e) => e.stopPropagation()} onTouchStart={(e) => e.stopPropagation()}>
            <p className="hero-label" style={{ color: ACCENT }}>ScoutIt &middot; {CHILD_SPACE_LEVEL_LABEL} &middot; {hierarchy.dossierLabel}</p>
            <h1 className="hero-title">{unitDisplayName}</h1>
            <p className="hero-location">
              {property.title} <ProvenanceBadge record={property} /> &middot; {property.location || property.city}
            </p>
            <p className="hero-hook">{d.unit_type ? unitTypeLabel(d.unit_type) : "Premium Space"} &middot; {availabilityLabel}</p>
          </div>

          {/* Arrows */}
          {displayPhotos.length > 1 && (
            <>
              <button
                type="button"
                aria-label="Previous photo"
                className="photo-arrow left"
                onClick={(e) => { e.stopPropagation(); goPrev(); }}
              >
                <svg className="arrow-svg" viewBox="0 0 14 14" aria-hidden="true"><polyline points="9,2 4,7 9,12"/></svg>
              </button>
              <button
                type="button"
                aria-label="Next photo"
                className="photo-arrow right"
                onClick={(e) => { e.stopPropagation(); goNext(); }}
              >
                <svg className="arrow-svg" viewBox="0 0 14 14" aria-hidden="true"><polyline points="5,2 10,7 5,12"/></svg>
              </button>
            </>
          )}

          {/* Controls */}
          <div className="photo-controls" onClick={(e) => e.stopPropagation()}>
            <div className="photo-controls-left">
              <div className="photo-dots">
                {displayPhotos.map((_, i) => (
                  <button
                    key={i}
                    type="button"
                    aria-label={`View photo ${i + 1}`}
                    aria-current={currentImageIndex === i ? "true" : undefined}
                    className={`dot ${currentImageIndex === i ? "active" : ""}`}
                    style={{ padding: 0, border: "none" }}
                    onClick={() => setCurrentImageIndex(i)}
                  />
                ))}
              </div>
              {displayPhotos.length > 1 && (
                <button
                  type="button"
                  className={`toggle-btn ${isAutoPlaying ? "active" : "off"}`}
                  style={{ marginLeft: "12px", display: "inline-flex", alignItems: "center", gap: "4px", padding: "3px 8px" }}
                  onClick={() => setIsAutoPlaying(v => !v)}
                  title={isAutoPlaying ? "Pause automatic slideshow" : "Start automatic slideshow"}
                >
                  {isAutoPlaying ? "⏸ Auto" : "▶ Auto"}
                </button>
              )}
            </div>
            <div className="photo-count">{currentImageIndex + 1} / {displayPhotos.length}</div>
          </div>
        </div>

        {/* Mobile Hero Intel */}
        <div className="mobile-hero-intel">
          <p className="mobile-hero-label" style={{ color: ACCENT }}>ScoutIt &middot; {CHILD_SPACE_LEVEL_LABEL} &middot; {hierarchy.dossierLabel}</p>
          <div role="heading" aria-level="1" className="mobile-hero-title">{unitDisplayName}</div>
          <p className="mobile-hero-location">
            {property.title} <ProvenanceBadge record={property} /> &middot; {property.location || property.city}
          </p>
          <p className="mobile-hero-hook">{d.unit_type ? unitTypeLabel(d.unit_type) : "Premium Space"} &middot; {availabilityLabel}</p>
        </div>

        {/* ════ ZONE 2 – NAV (drag-to-scroll) ════ */}
        <div className={`zone-nav ${canScrollLeft ? "can-scroll-left" : ""} ${canScrollRight ? "can-scroll-right" : ""}`}>
          <div className="nav-inner" role="tablist" aria-label="Unit chapters" ref={scrollRef} style={{ scrollbarWidth: "none", msOverflowStyle: "none", cursor: "grab" }} onPointerDown={onDragStart} onPointerUp={onDragEnd} onPointerCancel={onDragEnd} onPointerMove={onDragMove}>
            {chapters.map((tab, idx, arr) => (
              <span key={tab.id} style={{ display: "contents" }}>
                <button
                  type="button" role="tab" aria-selected={activeTab === tab.id}
                  id={`unit-tab-${tab.id}`}
                  aria-controls={`panel-${tab.id}`}
                  tabIndex={activeTab === tab.id ? 0 : -1}
                  className={`nav-chapter ${tab.id === "yourmove" ? "nav-chapter--cta" : ""} ${activeTab === tab.id ? "active" : ""}`}
                  onClick={(event) => selectChapter(idx, event.detail === 0)}
                  onKeyDown={(event) => handleChapterKey(event, idx)}
                >
                  <span className="chapter-label">{tab.label}</span>
                </button>
                {idx < arr.length - 1 && <div className="nav-divider" />}
              </span>
            ))}
          </div>
        </div>

        {/* ════ ZONE 3 – STORY ════ */}
        <div className="zone-story">
          
          {/* ── 01: THE SPACE ── */}
          <div {...panelProps("space")}>
            <div className="panel-content">
              <div style={{marginBottom:"32px"}}>
                <div style={{fontFamily:"var(--font-mono)", fontSize:"12px", color:"var(--text-secondary)", letterSpacing:"0.12em", textTransform:"uppercase", marginBottom:"10px"}}>01 · The Space</div>
                <div style={{height:"1px", background:"var(--border-solid)"}}/>
              </div>

              {features.length > 0 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", marginBottom: "28px" }}>
                  {features.map((f) => (
                    <span key={f} style={{ fontFamily: "var(--font-body)", fontSize: "13px", color: "var(--text-primary)", background: "var(--surface2)", border: "0.5px solid var(--border)", borderRadius: "4px", padding: "7px 13px" }}>
                      {f}
                    </span>
                  ))}
                </div>
              )}

              {/* Interactive "This space flexes" */}
              {scenarios.length > 0 && activeScenario && (
                <div style={{ background: "var(--surface2)", border: "0.5px solid var(--border)", borderRadius: "8px", padding: "22px" }}>
                  <div style={{ fontFamily: "var(--font-mono)", fontSize: "12px", color: ACCENT, letterSpacing: "0.12em", textTransform: "uppercase", marginBottom: "14px" }}>
                    This space flexes ✦
                  </div>
                  <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "20px" }}>
                    {scenarios.map((s) => {
                      const active = s.id === activeScenario.id;
                      return (
                        <button
                          key={s.id} onClick={() => setActiveScenarioId(s.id)}
                          style={{
                            fontFamily: "var(--font-mono)", fontSize: "12px", letterSpacing: "0.06em", textTransform: "uppercase",
                            padding: "8px 14px", borderRadius: "4px", cursor: "pointer",
                            background: active ? ACCENT : "transparent", color: active ? "var(--bg)" : "var(--text-secondary)",
                            border: active ? `1px solid ${ACCENT}` : "0.5px solid var(--border)", fontWeight: active ? 700 : 400,
                          }}
                        >
                          {s.label || "Layout"}{s.recommended ? " ★" : ""}
                        </button>
                      );
                    })}
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: "14px", alignItems: "start" }}>
                    <SpecCard label="Configuration" value={activeScenario.cuts ? `${activeScenario.cuts} × ${activeScenario.sqm_each || "?"} sqm` : (activeScenario.sqm_each ? `${activeScenario.sqm_each} sqm` : null)} />
                    {(() => {
                      const sc = scenarioCapacity(activeScenario);
                      return <SpecCard label="Capacity / cut" value={sc ? `${sc.estimated ? "~" : ""}${sc.value} seats${sc.estimated ? " (est.)" : ""}` : null} />;
                    })()}
                    {/* Rate hidden from Ch 1 per RA 9646 - only Your Move */}
                    {activeScenario.recommended && <SpecCard label="ScoutIt Note" value="★ Recommended layout" />}
                  </div>

                  {activeScenario.floor_plan_2d_url && (
                    <div style={{ marginTop: "16px", width: "100%", borderRadius: "6px", overflow: "hidden", border: "0.5px solid var(--border)" }}>
                      <img src={activeScenario.floor_plan_2d_url} alt={`${activeScenario.label} layout`} width={800} height={500} loading="lazy" decoding="async" style={{ width: "100%", height: "auto", display: "block" }} />
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="panel-sidebar">
              {unitCategoryLabel(unit.unit_category || unit.unitCategory || d.unit_category) && (
                <SpecCard label="Unit Category" value={unitCategoryLabel(unit.unit_category || unit.unitCategory || d.unit_category)} />
              )}
              {isStrCategory(unit.unit_category || unit.unitCategory || d.unit_category) && (
                <>
                  {(d.nightly_rate || unit.price) && <SpecCard label="Nightly Rate" value={d.nightly_rate || unit.price} />}
                  {d.weekend_rate && <SpecCard label="Weekend Rate" value={d.weekend_rate} />}
                  {d.min_stay && <SpecCard label="Min Stay" value={`${d.min_stay} nights`} />}
                  {d.check_in_time && <SpecCard label="Check-In" value={d.check_in_time} />}
                  {d.check_out_time && <SpecCard label="Check-Out" value={d.check_out_time} />}
                  {d.wifi_speed && <SpecCard label="WiFi" value={`${d.wifi_speed} Mbps`} />}
                  {d.self_check_in_method && <SpecCard label="Access Method" value={d.self_check_in_method} />}
                </>
              )}
              <SpecCard label="Unit Size" value={unit.size ? `${unit.size} sqm` : null} />
              <SpecCard label="Floor" value={unit.floor ? `Level ${unit.floor}` : null} />
              <SpecCard label="Capacity" value={cap ? `${cap.estimated ? "~" : ""}${cap.value} seats${cap.estimated ? " (est.)" : ""}` : null} />
              <SpecCard label="Fit-Out" value={d.fit_out_status || null} />
              <SpecCard label="Availability" value={availabilityLabel} />
            </div>
          </div>

          {/* ── 02: THE DIFFERENTIATOR ── */}
          {d.differentiator && (
            <div {...panelProps("diff")}>
              <div className="panel-content">
                <div style={{marginBottom:"32px"}}>
                  <div style={{fontFamily:"var(--font-mono)", fontSize:"12px", color:"var(--text-muted)", letterSpacing:"0.12em", textTransform:"uppercase", marginBottom:"10px"}}>02 · The Differentiator</div>
                  <div style={{height:"1px", background:"var(--border)"}}/>
                </div>
                <p style={{ fontFamily: "var(--font-body)", fontSize: "17px", color: "var(--text-primary)", lineHeight: 1.75, margin: "0 0 16px 0", maxWidth: "680px" }}>
                  {d.differentiator}
                </p>
              </div>
              <div className="panel-sidebar" />
            </div>
          )}

          {/* ── 03: THE VAULT ── */}
          <div {...panelProps("vault")}>
            <div className="panel-content" style={{ maxWidth: "100%" }} tabIndex={0} aria-label="Scrollable Spatial Vault content">
              <div style={{marginBottom:"32px"}}>
                <div style={{fontFamily:"var(--font-mono)", fontSize:"12px", color:ACCENT, letterSpacing:"0.12em", textTransform:"uppercase", marginBottom:"10px"}}>PREMIUM · THE SPATIAL VAULT</div>
                <div style={{height:"1px", background:ACCENT}}/>
              </div>

              {unlockedVault ? (
                <SpatialVaultWidget
                  lumaUrl={d.floor_plan_3d_data || unit.luma_url}
                  matterportUrl={d.matterport_url || unit.matterport_url}
                  heatmapUrl={d.floor_plan_2d_url || unit.heatmap_url}
                />
              ) : (
                <div style={{ position: "relative", width: "100%", padding: "24px", borderRadius: "8px", background: "linear-gradient(160deg, var(--surface), var(--bg))", border: "0.5px solid var(--border)", overflow: "hidden", minHeight: "220px", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
                  <div style={{ position: "absolute", inset: 0, backgroundImage: "radial-gradient(rgba(255,255,255,0.22) 1px, transparent 1px)", backgroundSize: "18px 18px", opacity: 0.16 }} />
                  <div style={{ position: "relative", zIndex: 2, display: "flex", flexDirection: "column", alignItems: "center", gap: "16px", textAlign: "center", padding: "20px" }}>
                    <div style={{ width: "48px", height: "48px", borderRadius: "50%", background: "color-mix(in srgb, var(--accent) 10%, transparent)", border: "1px solid color-mix(in srgb, var(--accent) 30%, transparent)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--accent)" }}>
                      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>
                    </div>
                    <span style={{ fontFamily: "var(--font-body)", fontSize: "15px", color: "var(--text-primary)", maxWidth: "360px", lineHeight: 1.5 }}>
                      Interactive 3D floor plan {"&"} unit-specific spatial media are locked.
                    </span>
                    <a href="/pricing/seeker" className="hover-glow" style={{ textDecoration: "none", fontFamily: "var(--font-mono)", fontSize: "12px", letterSpacing: "0.1em", textTransform: "uppercase", background: "transparent", border: "1px solid var(--accent)", color: "var(--accent)", padding: "12px 20px", borderRadius: "4px", fontWeight: "bold", transition: "all 0.3s ease" }}>
                      Unlock the Unit Vault // Cluster+
                    </a>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* ── 04: TERMS ── */}
          <div {...panelProps("terms")}>
            <div className="panel-content">
              <div style={{marginBottom:"32px"}}>
                <div style={{fontFamily:"var(--font-mono)", fontSize:"12px", color:"var(--text-muted)", letterSpacing:"0.12em", textTransform:"uppercase", marginBottom:"10px"}}>04 · Terms & Fit-Out</div>
                <div style={{height:"1px", background:"var(--border)"}}/>
              </div>

              {inclusions.length > 0 && (
                <div style={{ marginBottom: "24px" }}>
                  <div style={{ fontFamily:"var(--font-mono)", fontSize:"12px", color:ACCENT, letterSpacing:"0.12em", textTransform:"uppercase", marginBottom:"10px" }}>What&apos;s Included</div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                    {inclusions.map((inc) => (
                      <span key={inc} style={{ fontFamily: "var(--font-body)", fontSize: "13px", color: "var(--text-primary)", background: "var(--surface)", border: "0.5px solid var(--border)", borderRadius: "4px", padding: "7px 13px" }}>
                        ✓ {inc}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {d.house_rules && (
                <div>
                  <div style={{ fontFamily:"var(--font-mono)", fontSize:"12px", color:ACCENT, letterSpacing:"0.12em", textTransform:"uppercase", marginBottom:"10px" }}>House Rules</div>
                  <p style={{ fontFamily: "var(--font-body)", fontSize: "14px", color: "var(--text-secondary)", lineHeight: 1.75, maxWidth: "680px", margin: 0 }}>
                    {d.house_rules}
                  </p>
                </div>
              )}
            </div>

            <div className="panel-sidebar">
              <SpecCard label="Operating Hours" value={d.operating_hours || null} />
              <SpecCard label="Minimum Term" value={d.min_term || null} />
              <SpecCard label="Deposit" value={d.deposit || null} />
            </div>
          </div>

          {/* ── 05: THE BUILDING ── */}
          <div {...panelProps("building")}>
            <div className="panel-content">
              <div style={{marginBottom:"32px"}}>
                <div style={{fontFamily:"var(--font-mono)", fontSize:"12px", color:"var(--text-muted)", letterSpacing:"0.12em", textTransform:"uppercase", marginBottom:"10px"}}>05 · Spatial Intelligence & Building</div>
                <div style={{height:"1px", background:"var(--border)"}}/>
              </div>
              <p style={{ fontFamily: "var(--font-body)", fontSize: "18px", color: "var(--text-primary)", margin: "0 0 14px 0" }}>{property.title}</p>
              
              <SimpleDetail label="Technical & Spatial Intelligence">
              <div style={{ display: "flex", flexWrap: "wrap", gap: "10px", marginBottom: "16px" }}>
                <FloodRiskBadge floodRiskScore={property.flood_risk_score} floodZoneStatus={property.flood_zone_status} />
                {property.details?.spatial_intel?.peza?.is_accredited && (
                  <SemanticChip
                    label={`PEZA Certified · ${property.details.spatial_intel.peza.zone_name}`}
                    detail="Designated Philippine Economic Zone Authority Special Economic Zone. Registered IT parks and ecozones offer statutory fiscal incentives including Income Tax Holidays (ITH) and 5% Gross Income Tax."
                    statute="PEZA Law · RA 7916 Special Economic Zone Act"
                    tone="emerald"
                  />
                )}
                {property.details?.spatial_intel?.transit && (
                  <SemanticChip
                    label={`Transit · ${property.details.spatial_intel.transit.walk_minutes}m Walk to ${property.details.spatial_intel.transit.station_name}`}
                    detail={`Pedestrian-accessible rapid transit corridor. Direct walking envelope to ${property.details.spatial_intel.transit.station_name} transit node.`}
                    statute="DOTr Rail Transit Connectivity Envelope"
                    tone="sapphire"
                  />
                )}
                {property.details?.spatial_intel?.seismic && (
                  <SemanticChip
                    label={`Fault Buffer · ${property.details.spatial_intel.seismic.status}`}
                    detail="Seismic fault line distance verification grounded in the PHIVOLCS Valley Fault System (VFS) active atlas."
                    statute="PHIVOLCS Active Faults Database"
                    tone="amber"
                  />
                )}
              </div>

              <InViewport
                style={{ marginTop: "20px", marginBottom: "20px" }}
                fallback={
                  <div style={{ height: "420px", background: "var(--surface)", border: "0.5px solid var(--border)", borderRadius: "4px", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <span style={{ fontFamily: "var(--font-mono)", fontSize: "12px", letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--text-muted)" }}>Spatial command HUD</span>
                  </div>
                }
              >
                {(() => {
                  const rawLat = property.latitude ?? property.lat;
                  const rawLng = property.longitude ?? property.lng;
                  const latNum = rawLat !== null && rawLat !== undefined && String(rawLat).trim() !== "" ? Number(rawLat) : NaN;
                  const lngNum = rawLng !== null && rawLng !== undefined && String(rawLng).trim() !== "" ? Number(rawLng) : NaN;
                  return Number.isFinite(latNum) && Number.isFinite(lngNum) && (latNum !== 0 || lngNum !== 0);
                })() ? (
                  <SpatialCanvas
                    lat={Number(property.latitude ?? property.lat)}
                    lng={Number(property.longitude ?? property.lng)}
                    propertyTitle={property.title}
                    initialLens="command"
                    availableLenses={["command", "location", "flood", "transit"]}
                  />
                ) : (
                  <div style={{ height: "300px", background: "var(--surface)", border: "0.5px solid var(--border)", borderRadius: "4px", display: "flex", alignItems: "center", justifyContent: "center", padding: "24px", textAlign: "center" }}>
                    <span style={{ fontFamily: "var(--font-mono)", fontSize: "12px", letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--text-muted)" }}>
                      Verified building coordinates pending geocoding
                    </span>
                  </div>
                )}
              </InViewport>
              </SimpleDetail>

              <div style={{ marginTop: "24px" }}>
                <Link href={`/property/${property.slug}`} style={{ color: ACCENT, fontFamily: "var(--font-mono)", fontSize: "12px", letterSpacing: "0.1em", textTransform: "uppercase" }}>
                  View full building intelligence →
                </Link>
              </div>
            </div>

            <div className="panel-sidebar">
              <SpecCard label="Location" value={property.location || null} />
              <SpecCard label="Building Grade" value={property.building_grade || property.cm_building_grade || null} />
              <SpecCard label="Public Transport" value={property.public_transport || (property.details?.spatial_intel?.transit ? `${property.details.spatial_intel.transit.line} ${property.details.spatial_intel.transit.station_name}` : null)} />
              <SpecCard label="Nearest Highway" value={property.nearest_highway || null} />
            </div>
          </div>

          {/* ── 06: YOUR MOVE ── */}
          <div {...panelProps("yourmove")}>
            <div className="panel-content">
              <div style={{marginBottom:"32px"}}>
                <div style={{fontFamily:"var(--font-mono)", fontSize:"12px", color:"var(--text-muted)", letterSpacing:"0.12em", textTransform:"uppercase", marginBottom:"10px"}}>06 · Your Move</div>
                <div style={{height:"1px", background:"var(--border)"}}/>
              </div>
              
              <div className="broker-card" style={{ marginBottom: "24px", maxWidth: "400px" }}>
                <div className="broker-avatar">{(operatorName || property.broker_name || "S")[0]}</div>
                <div className="broker-info">
                  <div className="broker-name-el">{operatorName || property.broker_name || "Building Owner"}</div>
                  <div className="broker-meta">{operatorName ? "Delegated Operator" : "Direct Listing"}</div>
                </div>
              </div>

              <button onClick={() => openInquiry("")} className="move-cta" style={{ maxWidth: "400px", width: "100%", textDecoration: "none" }}>
                Contact {operatorName ? "This Operator" : "The Owner"} →
              </button>

              {operatorName ? (
                <button
                  type="button"
                  onClick={() => setIsCallModalOpen(true)}
                  style={{
                    marginTop: "10px",
                    maxWidth: "400px",
                    width: "100%",
                    background: "rgba(var(--accent-rgb), 0.08)",
                    border: "0.5px solid var(--accent)",
                    color: "var(--accent-bright)",
                    fontFamily: "var(--font-mono)",
                    fontSize: "12px",
                    letterSpacing: "0.12em",
                    textTransform: "uppercase",
                    fontWeight: "bold",
                    padding: "12px 16px",
                    borderRadius: "4px",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: "8px",
                    boxShadow: "0 0 10px rgba(var(--accent-rgb),0.12)"
                  }}
                  className="hover:bg-gold-accent hover:text-background transition-colors"
                >
                  <Phone size={14} /> Call Operator Hotline
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsOperatorRequestOpen(true)}
                  style={{
                    marginTop: "10px",
                    maxWidth: "400px",
                    width: "100%",
                    background: "transparent",
                    border: "0.5px solid var(--border)",
                    color: "var(--text-secondary)",
                    fontFamily: "var(--font-mono)",
                    fontSize: "12px",
                    letterSpacing: "0.1em",
                    textTransform: "uppercase",
                    padding: "12px 16px",
                    borderRadius: "4px",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: "8px"
                  }}
                  className="hover:border-gold-accent hover:text-gold-accent transition-colors"
                >
                  <Building2 size={14} aria-hidden="true" /> Apply to Operate This Space →
                </button>
              )}

              <button
                onClick={() => setIsPromoteOpen(true)}
                style={{
                  marginTop: "10px", maxWidth: "400px", width: "100%", background: "transparent",
                  border: "0.5px solid color-mix(in srgb, var(--accent) 60%, transparent)", color: "var(--accent)",
                  fontFamily: "var(--font-mono)", fontSize: "12px",
                  letterSpacing: "0.12em", textTransform: "uppercase", fontWeight: "bold",
                  padding: "12px 16px", borderRadius: "4px", cursor: "pointer",
                  display: "flex", alignItems: "center", justifyContent: "center", gap: "8px",
                  boxShadow: "0 0 10px rgba(var(--accent-rgb),0.15)"
                }}
                className="hover:bg-gold-accent hover:text-background transition-colors"
              >
                Promote ✦
              </button>
              
              {scenarios.length > 0 && (
                <button
                  onClick={() => openInquiry("I'd like to request a custom cut / configuration for this space that isn't listed.")}
                  style={{ display: "block", marginTop: "12px", maxWidth: "400px", width: "100%", background: "transparent", border: "0.5px solid var(--border)", color: "var(--text-muted)", fontFamily: "var(--font-mono)", fontSize: "12px", letterSpacing: "0.08em", textTransform: "uppercase", padding: "12px", borderRadius: "4px", cursor: "pointer" }}
                >
                  None of these fit? Request a custom cut →
                </button>
              )}
            </div>

            <div className="panel-sidebar">
              {unit.price ? (
                <SpecCard label="Listed Rate" value={unit.price} />
              ) : d.price ? (
                <SpecCard label="Building Rate" value={d.price} />
              ) : null}
              {activeScenario && activeScenario.price_each && (
                <SpecCard label={`Rate (${activeScenario.label})`} value={activeScenario.price_each} />
              )}
            </div>
          </div>

        </div>{/* /zone-story */}

      </div>{/* /page */}

      <UnitInquiryModal
        key={inquiryPrefill || "default"}
        isOpen={isInquiryOpen}
        onClose={() => setIsInquiryOpen(false)}
        propertyTitle={property.title}
        propertySlug={property.slug}
        unitId={unit.id}
        unitName={unitDisplayName}
        operatorDisplayName={operatorName}
        prefillMessage={inquiryPrefill}
      />

      <DirectCallModal
        isOpen={isCallModalOpen}
        onClose={() => setIsCallModalOpen(false)}
        operatorDisplayName={operatorName}
        unitName={unitDisplayName}
        propertyTitle={property.title}
        onLeaveMessage={() => {
          setIsCallModalOpen(false);
          openInquiry(`[Missed Call] I attempted to reach your branch hotline for ${unitDisplayName} at ${property.title}. Please contact me back regarding this space.`);
        }}
      />

      <OperatorRequestModal
        isOpen={isOperatorRequestOpen}
        onClose={() => setIsOperatorRequestOpen(false)}
        propertyTitle={property.title}
        propertySlug={property.slug}
        unitId={unit.id}
        unitName={unitDisplayName}
      />

      <PromoteModal
        isOpen={isPromoteOpen}
        onClose={() => setIsPromoteOpen(false)}
        propertyData={{
          // Merge building context into the unit so promo copy carries real
          // facts (location, category, size) instead of a bare unit row.
          ...unit,
          title: `${unitDisplayName} · ${property.title}`,
          location: property.location || property.city || "",
          city: property.city || "",
          spaceCategory: property.spaceCategory || property.category || "",
          sqm: unit.size || null,
          seating_capacity: cap?.value || null,
        }}
        link={typeof window !== 'undefined' ? window.location.href : `/property/${property.slug}/unit/${unit.id}`}
      />

      {/* Lightbox Overlay Modal */}
      {isLightboxOpen && hasPhotos && (
        <div 
          className="lightbox-overlay" 
          role="dialog"
          aria-modal="true"
          aria-label="Fullscreen photo viewer"
          onClick={() => setIsLightboxOpen(false)}
        >
          <button 
            className="lightbox-close" 
            onClick={(e) => { e.stopPropagation(); setIsLightboxOpen(false); }}
            aria-label="Close photo viewer"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
          
          {displayPhotos.length > 1 && (
            <>
              <button 
                className="lightbox-arrow left" 
                onClick={(e) => { e.stopPropagation(); goPrev(); }}
                aria-label="Previous photo"
              >
                <svg viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5"><polyline points="9,2 4,7 9,12"/></svg>
              </button>
              <button 
                className="lightbox-arrow right" 
                onClick={(e) => { e.stopPropagation(); goNext(); }}
                aria-label="Next photo"
              >
                <svg viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5"><polyline points="5,2 10,7 5,12"/></svg>
              </button>
            </>
          )}

          <div className="lightbox-content" onClick={(e) => e.stopPropagation()}>
            <img
              src={displayPhotos[currentImageIndex]}
              alt={`${unitDisplayName || "Unit"} fullscreen view`}
              className={`lightbox-image ${photoMode}`}
              width={1200}
              height={800}
              loading="lazy"
              decoding="async"
            />
          </div>

          <div className="lightbox-counter">
            {currentImageIndex + 1} / {displayPhotos.length}
          </div>
        </div>
      )}
    </>
  );
}
