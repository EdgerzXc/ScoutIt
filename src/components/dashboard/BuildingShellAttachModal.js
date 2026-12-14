"use client";

import { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Search, Building2, Plus, ArrowLeft, X, CheckCircle2, MapPin } from "lucide-react";
import { useModalDialog } from "@/components/ui/useModalDialog";
import { useDashboard } from "../../context/DashboardContext";
import {
  UNIT_CATEGORIES,
  UNIT_CATEGORY_LABELS,
  LISTING_PURPOSES,
} from "@/lib/unitCategory";

const PARENT_CATEGORIES = ["Residential", "Commercial", "Hospitality", "STR"];

export default function BuildingShellAttachModal({ isOpen, onClose, onAttached }) {
  const { authedFetch } = useDashboard();
  const dialogRef = useRef(null);
  useModalDialog(dialogRef, { active: isOpen, onClose });

  const [step, setStep] = useState("search"); // search | create_shell | unit_details
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [matches, setMatches] = useState([]);
  const [schemaPending, setSchemaPending] = useState(false);
  const [selectedShell, setSelectedShell] = useState(null);

  const [buildingTitle, setBuildingTitle] = useState("");
  const [buildingLocation, setBuildingLocation] = useState("");
  const [buildingCity, setBuildingCity] = useState("");
  const [spaceCategory, setSpaceCategory] = useState("Residential");

  const [unitName, setUnitName] = useState("");
  const [unitFloor, setUnitFloor] = useState("");
  const [unitSize, setUnitSize] = useState("");
  const [unitPrice, setUnitPrice] = useState("");
  const [unitCategory, setUnitCategory] = useState("str");
  const [listingPurpose, setListingPurpose] = useState("short_stay");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [searchError, setSearchError] = useState("");
  const [searchNonce, setSearchNonce] = useState(0);
  const skipNextSearchRef = useRef(false);

  useEffect(() => {
    if (!isOpen) return;
    setStep("search");
    setQuery("");
    setMatches([]);
    setSelectedShell(null);
    setBuildingTitle("");
    setBuildingLocation("");
    setBuildingCity("");
    setSpaceCategory("Residential");
    setUnitName("");
    setUnitFloor("");
    setUnitSize("");
    setUnitPrice("");
    setUnitCategory("str");
    setListingPurpose("short_stay");
    setError("");
    setSearchError("");
    setSubmitting(false);
    skipNextSearchRef.current = false;
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || step !== "search") return;
    if (skipNextSearchRef.current) {
      skipNextSearchRef.current = false;
      setSearching(false);
      return;
    }
    const clean = query.trim();
    if (clean.length < 2) {
      setMatches([]);
      setSearching(false);
      setSearchError("");
      return;
    }
    let alive = true;
    const timer = setTimeout(async () => {
      setSearching(true);
      setSearchError("");
      try {
        const res = await authedFetch(`/api/dashboard/building-shell?q=${encodeURIComponent(clean)}`);
        const json = await res.json().catch(() => ({}));
        if (!alive) return;
        if (res.ok && json.ok) {
          setMatches(Array.isArray(json.matches) ? json.matches : []);
          setSchemaPending(Boolean(json.schemaPending));
        } else {
          setSearchError(json.error || "Could not check the building registry.");
        }
      } catch {
        if (alive) setSearchError("Network error while searching buildings.");
      } finally {
        if (alive) setSearching(false);
      }
    }, 260);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [isOpen, step, query, searchNonce, authedFetch]);

  if (!isOpen || typeof document === "undefined") return null;

  const submitUnit = async (e) => {
    e.preventDefault();
    setError("");
    if (!unitName.trim()) {
      setError("Enter a unit name or number before saving.");
      return;
    }
    setSubmitting(true);
    try {
      let body;
      if (selectedShell) {
        body = {
          action: "attach",
          shellPropertyId: selectedShell.id,
          unit: {
            name: unitName.trim(),
            floor: unitFloor.trim(),
            size: unitSize.trim(),
            price: unitPrice.trim(),
            unitCategory: unitCategory || null,
            listingPurpose: listingPurpose || null,
          },
        };
      } else {
        if (!buildingTitle.trim() || !buildingLocation.trim()) {
          setError("Enter both the building name and street or district address.");
          setSubmitting(false);
          return;
        }
        let lat = null;
        let lng = null;
        try {
          const geoRes = await fetch(
            `/api/mapbox?op=geocode&q=${encodeURIComponent(`${buildingTitle.trim()}, ${buildingLocation.trim()}`)}`
          );
          const geoJson = await geoRes.json().catch(() => null);
          const coords = geoJson?.features?.[0]?.center;
          if (Array.isArray(coords) && coords.length === 2) {
            lng = Number(coords[0]);
            lat = Number(coords[1]);
          }
        } catch {
          // Optional geocode best effort
        }
        body = {
          action: "create_shell_and_unit",
          building: {
            title: buildingTitle.trim(),
            location: buildingLocation.trim(),
            city: buildingCity.trim(),
            spaceCategory,
            lat: Number.isFinite(lat) ? lat : null,
            lng: Number.isFinite(lng) ? lng : null,
          },
          unit: {
            name: unitName.trim(),
            floor: unitFloor.trim(),
            size: unitSize.trim(),
            price: unitPrice.trim(),
            unitCategory: unitCategory || null,
            listingPurpose: listingPurpose || null,
          },
        };
      }

      const res = await authedFetch("/api/dashboard/building-shell", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        if (json.code === "BUILDING_EXISTS" && json.candidate) {
          skipNextSearchRef.current = true;
          setMatches([json.candidate]);
          setSelectedShell(null);
          setStep("search");
          setQuery(json.candidate.title || buildingTitle);
        }
        setError(json.error || "Could not add this space. Please try again.");
        setSubmitting(false);
        return;
      }

      onAttached?.(json);
      onClose?.();
    } catch {
      setError("Network error while saving this child space.");
      setSubmitting(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[1100] bg-background/85 backdrop-blur-md flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="shell-modal-title"
        className="w-full max-w-lg bg-surface border border-surface-variant rounded-xl p-6 shadow-2xl max-h-[90vh] overflow-y-auto flex flex-col gap-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-surface-variant">
          <div>
            <span className="font-mono text-xs uppercase tracking-widest text-gold-accent block mb-1">
              Add a Unit
            </span>
            <h3 id="shell-modal-title" className="font-headline-editorial text-xl text-on-surface">
              {step === "search" && "Find the Building First"}
              {step === "create_shell" && "Add an Unlisted Building"}
              {step === "unit_details" && (selectedShell ? `Add Unit inside ${selectedShell.title}` : `First Unit inside ${buildingTitle}`)}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center text-text-secondary hover:text-on-surface hover:bg-surface-alt transition"
          >
            <X size={18} />
          </button>
        </div>

        {schemaPending && (
          <div className="p-3 rounded-lg border border-gold-accent/40 bg-gold-accent/10 text-xs text-text-secondary leading-relaxed">
            Adding units to unlisted buildings is temporarily unavailable while this feature is being set up. You can still browse listed buildings to request unit management.
          </div>
        )}

        {error && (
          <div role="alert" className="p-3 rounded-lg border border-destructive/40 bg-destructive/10 text-xs text-on-surface leading-relaxed">
            {error}
          </div>
        )}

        {step === "search" && (
          <div className="flex flex-col gap-4">
            <p className="text-xs text-text-secondary leading-relaxed">
              Search ScoutIt first to avoid duplicate buildings. If your condo or commercial building is not listed yet, add it as an unlisted building so your unit can go live right away.
            </p>
            <label className="flex flex-col gap-1.5">
              <span className="font-mono text-xs uppercase tracking-wider text-text-secondary">
                Building or Complex Name
              </span>
              <div className="relative">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" aria-hidden="true" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="e.g. The Rise Makati or SM City Marilao"
                  className="w-full min-h-[44px] pl-9 pr-3 py-2 rounded-lg bg-surface-alt border border-surface-variant text-sm text-on-surface focus:outline-none focus:border-gold-accent"
                />
              </div>
            </label>

            {searching && (
              <p className="text-xs font-mono text-text-muted">Checking ScoutIt building registry...</p>
            )}

            {searchError && !searching && (
              <div role="alert" className="p-3 rounded-lg border border-destructive/40 bg-destructive/10 text-xs text-on-surface flex items-center justify-between gap-3">
                <span>{searchError}</span>
                <button
                  type="button"
                  onClick={() => setSearchNonce((n) => n + 1)}
                  className="min-h-11 px-3 py-1 rounded border border-gold-accent/40 text-gold-accent font-mono uppercase tracking-wider shrink-0 hover:bg-gold-accent/10 transition"
                >
                  Retry
                </button>
              </div>
            )}

            {matches.length > 0 && (
              <div className="flex flex-col gap-2 max-h-60 overflow-y-auto">
                {matches.map((m) => (
                  <div
                    key={m.id}
                    className="p-3 rounded-lg border border-surface-variant bg-surface-alt/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-on-surface flex items-center gap-2">
                        <Building2 size={14} className="text-gold-accent shrink-0" aria-hidden="true" />
                        <span className="truncate">{m.title}</span>
                      </div>
                      <div className="text-xs text-text-muted mt-0.5 truncate">
                        {m.location || "Location pending"}{m.spaceCategory ? ` · ${m.spaceCategory}` : ""}
                      </div>
                    </div>
                    {m.isBuildingShell && !m.claimed ? (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedShell(m);
                          setError("");
                          setStep("unit_details");
                        }}
                        className="min-h-[44px] px-3 py-2 rounded-lg bg-gold-accent text-background font-mono text-xs uppercase tracking-wider font-semibold shrink-0 cursor-pointer hover:bg-gold-accent-bright transition"
                      >
                        Add Unit Here
                      </button>
                    ) : m.slug ? (
                      <Link
                        href={`/property/${m.slug}`}
                        onClick={onClose}
                        className="min-h-[44px] px-3 py-2 rounded-lg border border-gold-accent/40 text-gold-accent font-mono text-xs uppercase tracking-wider flex items-center justify-center shrink-0 hover:bg-gold-accent/10 transition"
                      >
                        Request Delegation →
                      </Link>
                    ) : null}
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              disabled={schemaPending}
              onClick={() => {
                setSelectedShell(null);
                setBuildingTitle(query.trim());
                setError("");
                setStep("create_shell");
              }}
              className="min-h-[44px] w-full px-4 py-2.5 rounded-lg border border-dashed border-gold-accent/50 bg-gold-accent/5 hover:bg-gold-accent/10 text-gold-accent font-mono text-xs uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer transition disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Plus size={14} aria-hidden="true" />
              <span>Building Not Listed Yet? Add Unlisted Building</span>
            </button>
          </div>
        )}

        {step === "create_shell" && (
          <div className="flex flex-col gap-4">
            <p className="text-xs text-text-secondary leading-relaxed">
              This creates a hidden building entry so your unit can go live right away. When the building owner or property manager joins later, they can claim the building without touching your unit.
            </p>
            <label className="flex flex-col gap-1.5">
              <span className="font-mono text-xs uppercase tracking-wider text-text-secondary">Building Name *</span>
              <input
                type="text"
                value={buildingTitle}
                onChange={(e) => setBuildingTitle(e.target.value)}
                placeholder="e.g. The Rise Makati"
                className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-surface-alt border border-surface-variant text-sm text-on-surface"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="font-mono text-xs uppercase tracking-wider text-text-secondary">Street & District Address *</span>
              <input
                type="text"
                value={buildingLocation}
                onChange={(e) => setBuildingLocation(e.target.value)}
                placeholder="e.g. Malugay St, San Antonio, Makati"
                className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-surface-alt border border-surface-variant text-sm text-on-surface"
              />
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex flex-col gap-1.5">
                <span className="font-mono text-xs uppercase tracking-wider text-text-secondary">City</span>
                <input
                  type="text"
                  value={buildingCity}
                  onChange={(e) => setBuildingCity(e.target.value)}
                  placeholder="e.g. Makati"
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-surface-alt border border-surface-variant text-sm text-on-surface"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="font-mono text-xs uppercase tracking-wider text-text-secondary">Building Type</span>
                <select
                  value={spaceCategory}
                  onChange={(e) => setSpaceCategory(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-surface-alt border border-surface-variant text-sm text-on-surface"
                >
                  {PARENT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="flex items-center justify-between gap-3 pt-2">
              <button
                type="button"
                onClick={() => setStep("search")}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-surface-variant text-xs font-mono uppercase tracking-wider text-text-secondary flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft size={13} /> Back
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!buildingTitle.trim() || !buildingLocation.trim()) {
                    setError("Enter both the building name and address first.");
                    return;
                  }
                  setError("");
                  setStep("unit_details");
                }}
                className="min-h-[44px] px-5 py-2 rounded-lg bg-gold-accent text-background font-mono text-xs uppercase tracking-wider font-semibold cursor-pointer hover:bg-gold-accent-bright transition"
              >
                Continue to Your Unit
              </button>
            </div>
          </div>
        )}

        {step === "unit_details" && (
          <form onSubmit={submitUnit} className="flex flex-col gap-4">
            <div className="p-3 rounded-lg bg-surface-alt/60 border border-surface-variant flex items-center gap-2 text-xs text-text-secondary">
              <MapPin size={14} className="text-gold-accent shrink-0" aria-hidden="true" />
              <span>
                Building: <strong className="text-on-surface">{selectedShell ? selectedShell.title : buildingTitle}</strong>
              </span>
            </div>
            <label className="flex flex-col gap-1.5">
              <span className="font-mono text-xs uppercase tracking-wider text-text-secondary">Unit / Space Name *</span>
              <input
                type="text"
                value={unitName}
                onChange={(e) => setUnitName(e.target.value)}
                placeholder="e.g. Unit 12B or Ground Floor Cafe Stall"
                className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-surface-alt border border-surface-variant text-sm text-on-surface"
              />
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex flex-col gap-1.5">
                <span className="font-mono text-xs uppercase tracking-wider text-text-secondary">Space Category</span>
                <select
                  value={unitCategory}
                  onChange={(e) => setUnitCategory(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-surface-alt border border-surface-variant text-sm text-on-surface"
                >
                  {UNIT_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>{UNIT_CATEGORY_LABELS[cat] || cat}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="font-mono text-xs uppercase tracking-wider text-text-secondary">Purpose</span>
                <select
                  value={listingPurpose}
                  onChange={(e) => setListingPurpose(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-surface-alt border border-surface-variant text-sm text-on-surface"
                >
                  {LISTING_PURPOSES.map((p) => (
                    <option key={p} value={p}>{p === "short_stay" ? "Short Stay" : p.charAt(0).toUpperCase() + p.slice(1)}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="flex flex-col gap-1.5">
                <span className="font-mono text-xs uppercase tracking-wider text-text-secondary">Floor</span>
                <input
                  type="text"
                  value={unitFloor}
                  onChange={(e) => setUnitFloor(e.target.value)}
                  placeholder="e.g. 12"
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-surface-alt border border-surface-variant text-sm text-on-surface"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="font-mono text-xs uppercase tracking-wider text-text-secondary">Size (sqm)</span>
                <input
                  type="number"
                  min="1"
                  value={unitSize}
                  onChange={(e) => setUnitSize(e.target.value)}
                  placeholder="e.g. 38"
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-surface-alt border border-surface-variant text-sm text-on-surface"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="font-mono text-xs uppercase tracking-wider text-text-secondary">Rate / Price</span>
                <input
                  type="text"
                  value={unitPrice}
                  onChange={(e) => setUnitPrice(e.target.value)}
                  placeholder="e.g. ₱4,500 / night"
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-surface-alt border border-surface-variant text-sm text-on-surface"
                />
              </label>
            </div>

            <div className="flex items-center justify-between gap-3 pt-2">
              <button
                type="button"
                onClick={() => setStep(selectedShell ? "search" : "create_shell")}
                disabled={submitting}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-surface-variant text-xs font-mono uppercase tracking-wider text-text-secondary flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft size={13} /> Back
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 py-2 rounded-lg bg-gold-accent text-background font-mono text-xs uppercase tracking-wider font-semibold flex items-center gap-2 cursor-pointer hover:bg-gold-accent-bright transition disabled:opacity-50"
              >
                <CheckCircle2 size={14} aria-hidden="true" />
                <span>{submitting ? "Saving..." : "Save Unit"}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body,
  );
}
