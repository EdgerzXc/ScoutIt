"use client";

import { useState, useMemo, useRef, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import {
  Upload, Trash2, X, Plus, Copy, ChevronDown, ChevronRight, Search, Layers, Lock, Split, SlidersHorizontal,
} from "lucide-react";
import { useModalDialog } from "../ui/useModalDialog";
import { shouldSubmitOnEnter } from "@/lib/imeKeyGuard";
import PhotoUploader from "./PhotoUploader";
import UnitDetailsDrawer from "./UnitDetailsDrawer";
import { uploadPropertyPhoto } from "../../lib/storage";
import { useDashboard } from "../../context/DashboardContext";

const UNASSIGNED = "__unassigned__";
const MAX_BULK = 50;

// Stable-ish unique id for a new unit row.
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

const VERTICAL_INVENTORY_META = {
  restaurants: { badge: "F&B Zones", unitPlaceholder: "e.g. Main Dining / VIP Room" },
  hospitality: { badge: "Keys & Suites", unitPlaceholder: "e.g. Deluxe King 402" },
  venues: { badge: "Event Spaces", unitPlaceholder: "e.g. Grand Ballroom A" },
  str: { badge: "STR Units", unitPlaceholder: "e.g. Cliffside Villa 2" },
  residential: { badge: "Residential Units", unitPlaceholder: "e.g. Unit 12-A" },
  commercial: { badge: "Commercial Suites", unitPlaceholder: "e.g. Unit 12-A" },
};

// mode: "owner" (default, full CRUD) or "operator" — the restricted view
// used by OperatorMode.js for delegated units (SCOUTIT_MASTER_BUILD_SPEC.md
// §9.2): operators can rename, re-photo, and set availability on their own
// delegated units, but never touch size/floor/features, and can't add,
// duplicate, or delete units — those stay owner-only. Kept as one shared
// component with a mode prop rather than a fork, per the locked plan
// decision, to avoid the two grids drifting apart.
export default function InventoryGridManager({ units = [], onChange, isPro, onAutoSave, mode = "owner", propertyId, property, propertyCategory }) {
  const { addToast } = useDashboard();
  const isOperatorMode = mode === "operator";
  const resolvedCategory = String(
    propertyCategory || property?.spaceCategory || property?.category || property?.type || "commercial"
  ).toLowerCase();
  const verticalMeta =
    VERTICAL_INVENTORY_META[resolvedCategory] ||
    (resolvedCategory === "restaurant" ? VERTICAL_INVENTORY_META.restaurants : null) ||
    (resolvedCategory === "venue" ? VERTICAL_INVENTORY_META.venues : null) ||
    VERTICAL_INVENTORY_META.commercial;
  const [activePhotoUnit, setActivePhotoUnit] = useState(null);
  const [uploadingUnitId, setUploadingUnitId] = useState(null);
  const [uploadProgress, setUploadProgress] = useState(0);

  const [subdivideUnitId, setSubdivideUnitId] = useState(null);
  const [subdivideQty, setSubdivideQty] = useState(2);
  const [subdivideSqm, setSubdivideSqm] = useState("");

  // The unit whose rich Unit Master Page editor (drawer) is open.
  const [detailsUnitId, setDetailsUnitId] = useState(null);
  const [confirmDeleteUnitId, setConfirmDeleteUnitId] = useState(null);

  const [search, setSearch] = useState("");
  const [collapsedFloors, setCollapsedFloors] = useState(() => new Set());
  const [bulkQty, setBulkQty] = useState(5);
  const [bulkFloor, setBulkFloor] = useState("");

  const unitsRef = useRef(units);
  useEffect(() => {
    unitsRef.current = units;
  }, [units]);
  const dropTimersRef = useRef([]);
  useEffect(() => {
    const timers = dropTimersRef.current;
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, []);

  const photoDialogRef = useRef(null);
  const subdivideDialogRef = useRef(null);
  const closePhotoDialog = useCallback(() => setActivePhotoUnit(null), []);
  const closeSubdivideDialog = useCallback(() => setSubdivideUnitId(null), []);
  useModalDialog(photoDialogRef, { active: Boolean(activePhotoUnit), onClose: closePhotoDialog });
  useModalDialog(subdivideDialogRef, { active: Boolean(subdivideUnitId), onClose: closeSubdivideDialog });

  const maxPhotos = isPro ? 5 : 1;

  // ── Mutation helpers ──────────────────────────────────────────────
  // onChange = live local state. onAutoSave = commit a savepoint.
  // Typing only calls onChange (so keystrokes never trigger a save mid-edit);
  // structural changes + blur call commit() to persist.
  const commit = (newUnits) => {
    onChange(newUnits);
    onAutoSave(newUnits);
  };

  const makeUnit = (floor = "") => ({
    id: newId(),
    name: "",
    size: "",
    floor: floor || "",
    features: [],
    photos: [],
  });

  const addUnit = (floor = "") => commit([...units, makeUnit(floor)]);

  const bulkAdd = () => {
    const n = Math.max(1, Math.min(MAX_BULK, parseInt(bulkQty, 10) || 1));
    const batch = Array.from({ length: n }, () => makeUnit(bulkFloor.trim()));
    commit([...units, ...batch]);
    // Make sure the floor we just populated is expanded.
    if (bulkFloor.trim()) {
      setCollapsedFloors((prev) => {
        const next = new Set(prev);
        next.delete(bulkFloor.trim());
        return next;
      });
    }
  };

  const duplicateUnit = (id) => {
    const idx = units.findIndex((u) => u.id === id);
    if (idx === -1) return;
    const src = units[idx];
    const copy = {
      ...src,
      id: newId(),
      name: src.name ? `${src.name} (copy)` : "",
      features: [...(src.features || [])],
      photos: [], // photos don't carry over to a fresh unit
      // Deep-clone the rich fields so the duplicate carries the Master Page
      // details + subdivision scenarios (incl. any generated 3D data) without
      // sharing references — matches the spec's "Duplicate clones the 3D data".
      details: JSON.parse(JSON.stringify(src.details || {})),
      subdivisionScenarios: JSON.parse(JSON.stringify(src.subdivisionScenarios || [])),
    };
    commit([...units.slice(0, idx + 1), copy, ...units.slice(idx + 1)]);
  };

  const executeSubdivide = () => {
    if (!subdivideUnitId) return;
    const qty = Math.max(2, Math.min(20, parseInt(subdivideQty, 10) || 2));
    const sqm = subdivideSqm.trim().slice(0, 50) || "";
    
    const idx = units.findIndex((u) => u.id === subdivideUnitId);
    if (idx === -1) return;
    
    const src = units[idx];
    const newUnits = Array.from({ length: qty }, (_, i) => ({
      ...src,
      id: newId(),
      name: `${src.name || "Unit"} (Subdivided ${i + 1})`,
      size: sqm,
      features: [...(src.features || [])],
      photos: [],
      availabilityStatus: "available"
    }));
    
    commit([...units.slice(0, idx + 1), ...newUnits, ...units.slice(idx + 1)]);
    setSubdivideUnitId(null);
  };

  const removeUnit = (id) => {
    commit(units.filter((u) => u.id !== id));
    setConfirmDeleteUnitId(null);
  };

  const updateUnit = (id, field, value, shouldSave = false) => {
    const newUnits = units.map((u) => (u.id === id ? { ...u, [field]: value } : u));
    onChange(newUnits);
    if (shouldSave) onAutoSave(newUnits);
  };

  const handleFeatureAdd = (id, rawValue) => {
    const val = (rawValue || "").trim().slice(0, 50);
    if (!val) return;
    const unit = units.find((u) => u.id === id);
    if (unit && !(unit.features || []).includes(val)) {
      if ((unit.features || []).length >= 20) {
        if (addToast) addToast("Maximum 20 features allowed per unit.", "⚠️");
        return;
      }
      commit(
        units.map((u) =>
          u.id === id ? { ...u, features: [...(u.features || []), val] } : u
        )
      );
    }
  };

  const removeFeature = (id, feature) => {
    commit(
      units.map((u) =>
        u.id === id ? { ...u, features: (u.features || []).filter((f) => f !== feature) } : u
      )
    );
  };

  const handleDirectDrop = async (e, id) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (!file || !file.type.startsWith("image/")) return;

    setUploadingUnitId(id);
    setUploadProgress(0);
    const progressInterval = setInterval(() => {
      setUploadProgress((prev) => {
        const next = prev + Math.floor(Math.random() * 10) + 5;
        return next >= 90 ? 90 : next;
      });
    }, 300);

    try {
      const url = await uploadPropertyPhoto(file);
      clearInterval(progressInterval);
      setUploadProgress(100);
      const timer = setTimeout(() => {
        const latestUnits = unitsRef.current || [];
        const unit = latestUnits.find((u) => u.id === id);
        const existing = unit?.photos || [];
        const allowed = existing.filter(Boolean).slice(0, maxPhotos);
        if (allowed.length >= maxPhotos) {
          setUploadingUnitId(null);
          return;
        }
        const newPhotos = [...existing, url];
        commit(
          latestUnits.map((u) =>
            u.id === id ? { ...u, photos: newPhotos, image: newPhotos.find(Boolean) || "" } : u
          )
        );
        setUploadingUnitId(null);
      }, 400);
      dropTimersRef.current.push(timer);
    } catch (err) {
      clearInterval(progressInterval);
      console.error("Direct upload failed:", err);
      if (addToast) addToast("Failed to upload photo. Please check your connection and try again.", "❌");
      setUploadingUnitId(null);
    }
  };

  // ── Derived: search filter + floor grouping + counts ──────────────
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return units;
    return units.filter(
      (u) =>
        (u.name || "").toLowerCase().includes(q) ||
        (u.floor ?? "").toString().toLowerCase().includes(q) ||
        (u.features || []).some((f) => f.toLowerCase().includes(q))
    );
  }, [units, search]);

  const groups = useMemo(() => {
    const map = new Map();
    for (const u of filtered) {
      const key = (u.floor ?? "").toString().trim() || UNASSIGNED;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(u);
    }
    return [...map.entries()];
  }, [filtered]);

  const floorCount = useMemo(
    () => new Set(units.map((u) => (u.floor ?? "").toString().trim() || UNASSIGNED)).size,
    [units]
  );

  const toggleFloor = (key) =>
    setCollapsedFloors((prev) => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });

  const floorLabel = (key) => (key === UNASSIGNED ? "Unassigned" : `Floor ${key}`);

  // ── Render ────────────────────────────────────────────────────────
  return (
    <div className="w-full flex flex-col gap-5">
      {/* Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center gap-3 lg:gap-4 bg-surface border border-surface-variant rounded-lg p-3">
        <div className="flex items-center gap-2 font-label-caps text-[12px] tracking-widest text-gold-accent uppercase shrink-0">
          <Layers size={14} />
          <span>{units.length} {units.length === 1 ? "unit" : "units"}</span>
          <span className="text-text-muted">·</span>
          <span>{floorCount} {floorCount === 1 ? "floor" : "floors"}</span>
          <span
            data-testid="inventory-vertical-badge"
            className="ml-1 inline-flex items-center px-2 py-0.5 rounded-full border border-gold-accent/30 bg-gold-accent/10 text-gold-accent text-[12px] font-label-caps tracking-wider uppercase"
          >
            {verticalMeta.badge}
          </span>
        </div>

        {/* Search */}
        <div className="flex items-center gap-2 flex-1 min-w-0 bg-surface-alt border border-surface-variant rounded px-3 py-1.5 focus-within:border-gold-accent transition">
          <Search size={14} className="text-text-muted shrink-0" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, floor, or feature…"
            className="w-full bg-transparent text-sm text-text-primary focus:outline-none placeholder-text-muted/60"
          />
          {search && (
            <button onClick={() => setSearch("")} aria-label="Clear Search" className="min-h-11 min-w-11 inline-flex items-center justify-center -m-2 text-text-muted hover:text-gold-accent" title="Clear">
              <X size={14} />
            </button>
          )}
        </div>

        {/* Bulk add — owner only, operators can't add units */}
        {!isOperatorMode && (
          <div className="flex items-center gap-2 shrink-0">
            <span className="font-label-caps text-[12px] tracking-widest text-text-secondary uppercase hidden sm:block">Bulk add</span>
            <input
              type="number"
              min={1}
              max={MAX_BULK}
              value={bulkQty}
              onChange={(e) => setBulkQty(e.target.value)}
              className="w-14 bg-surface-alt border border-surface-variant rounded px-2 py-1.5 text-sm text-text-primary text-center focus:outline-none focus:border-gold-accent transition"
              title="How many units"
            />
            <input
              type="text"
              maxLength={50}
              value={bulkFloor}
              onChange={(e) => setBulkFloor(e.target.value)}
              placeholder="Floor"
              className="w-20 bg-surface-alt border border-surface-variant rounded px-2 py-1.5 text-sm text-text-primary focus:outline-none focus:border-gold-accent transition"
              title="Optional floor for the batch"
            />
            <button
              onClick={bulkAdd}
              className="min-h-11 bg-gold-accent text-background font-working-title font-bold px-3 py-1.5 rounded text-sm hover:bg-gold-accent-hover transition whitespace-nowrap"
            >
              Add
            </button>
          </div>
        )}
      </div>

      {/* Empty state */}
      {units.length === 0 ? (
        <div className="bg-surface border border-surface-variant rounded-lg p-10 text-center">
          <p className="text-text-secondary text-sm italic mb-4">
            {isOperatorMode
              ? "No units have been delegated to you yet."
              : (<>No units yet. Add them one at a time, or use <span className="text-gold-accent">Bulk add</span> for buildings with many similar spaces.</>)}
          </p>
          {!isOperatorMode && (
            <button
              onClick={() => addUnit()}
              className="inline-flex items-center gap-2 border border-gold-accent text-gold-accent hover:bg-gold-accent/10 px-4 py-2 rounded text-sm font-working-title transition"
            >
              <Plus size={16} /> Add your first unit
            </button>
          )}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-surface border border-surface-variant rounded-lg p-8 text-center text-text-secondary text-sm italic">
          No units match “{search}”.
        </div>
      ) : (
        groups.map(([floorKey, floorUnits]) => {
          const collapsed = collapsedFloors.has(floorKey);
          return (
            <div key={floorKey} className="bg-surface/40 backdrop-blur-xl border border-white/[0.04] shadow-[inset_0_1px_1px_rgba(var(--text-primary-rgb),0.05)] rounded-2xl overflow-hidden mb-4 transition-all duration-300">
              {/* Floor header */}
              <div className="flex items-center justify-between bg-white/[0.02] border-b border-white/[0.04] px-5 py-3.5">
                <button
                  onClick={() => toggleFloor(floorKey)}
                  className="flex items-center gap-2 text-gold-accent hover:text-gold-accent-hover transition"
                >
                  {collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
                  <span className="font-label-caps text-[12px] tracking-widest uppercase">{floorLabel(floorKey)}</span>
                  <span className="font-label-caps text-[12px] tracking-widest text-text-muted uppercase">
                    · {floorUnits.length} {floorUnits.length === 1 ? "unit" : "units"}
                  </span>
                </button>
                {!search && !isOperatorMode && (
                  <button
                    onClick={() => addUnit(floorKey === UNASSIGNED ? "" : floorKey)}
                    className="flex items-center gap-1 text-text-muted hover:text-gold-accent transition text-xs font-working-title"
                    title="Add a unit to this floor"
                  >
                    <Plus size={14} /> Add here
                  </button>
                )}
              </div>

              {!collapsed && (
                <>
                <div className="hidden lg:block overflow-x-auto custom-scrollbar">
                  <table className="w-full text-left border-collapse min-w-[820px]">
                    <thead>
                      <tr className="border-b border-white/[0.04]">
                        <th className="p-3 font-label-caps text-[12px] tracking-widest text-text-secondary uppercase w-[20%]">Unit Identifier</th>
                        <th className="p-3 font-label-caps text-[12px] tracking-widest text-text-secondary uppercase w-[10%]">Size (sqm)</th>
                        <th className="p-3 font-label-caps text-[12px] tracking-widest text-text-secondary uppercase w-[10%]">Floor</th>
                        <th className="p-3 font-label-caps text-[12px] tracking-widest text-text-secondary uppercase w-[24%]">Tags &amp; Features</th>
                        <th className="p-3 font-label-caps text-[12px] tracking-widest text-text-secondary uppercase text-center w-[8%]">Media</th>
                        <th className="p-3 font-label-caps text-[12px] tracking-widest text-text-secondary uppercase w-[10%]">Availability</th>
                        <th className="p-3 font-label-caps text-[12px] tracking-widest text-text-secondary uppercase w-[10%]">Operator</th>
                        <th className="p-3 w-[8%]" />
                      </tr>
                    </thead>
                    <tbody>
                      {floorUnits.map((unit) => {
                        const photoCount = (unit.photos || []).filter(Boolean).length;
                        const atPhotoLimit = photoCount >= maxPhotos;
                        // Delegated units (§9.2) are pinned in the owner's grid — the
                        // owner's route silently ignores edits/deletes to these, so
                        // the grid must show that plainly rather than let the owner
                        // type into a field that quietly never saves. In operator
                        // mode every row IS the operator's own delegated unit, so we
                        // don't apply the "someone else's unit" lock treatment — but
                        // structural fields (size/floor/features) stay read-only
                        // there regardless, per spec §9.2.
                        const isDelegated = Boolean(unit.operatorId);
                        const lockedForOwner = isDelegated && !isOperatorMode;
                        const structuralReadOnly = isOperatorMode || lockedForOwner;
                        return (
                          <tr key={unit.id} className={`border-b border-surface-variant/40 transition group ${lockedForOwner ? "bg-gold-accent/5" : "hover:bg-surface-variant/20"}`}>
                            {/* Name */}
                            <td className="p-2.5 align-top max-w-[200px] break-words">
                              {lockedForOwner ? (
                                <div className="px-2 py-1">
                                  <div className="text-sm text-text-primary">{unit.name || "Unnamed unit"}</div>
                                  <div className="flex items-center gap-1 text-[12px] text-gold-accent font-label-caps tracking-wide uppercase mt-0.5">
                                    <Lock size={9} /> Operated by {unit.operatorDisplayName || "another party"}
                                  </div>
                                </div>
                              ) : (
                                <input
                                  type="text"
                                  maxLength={100}
                                  value={unit.name || ""}
                                  onChange={(e) => updateUnit(unit.id, "name", e.target.value)}
                                  onBlur={(e) => updateUnit(unit.id, "name", e.target.value, true)}
                                  placeholder={verticalMeta.unitPlaceholder}
                                  className="w-full bg-transparent border border-transparent hover:border-surface-variant focus:border-gold-accent rounded px-2 py-1 text-sm text-text-primary focus:outline-none transition"
                                />
                              )}
                            </td>
                            {/* Size */}
                            <td className="p-2.5 align-top max-w-[100px] break-words">
                              {structuralReadOnly ? (
                                <span className="px-2 py-1 text-sm text-text-secondary block">{unit.size || "-"}</span>
                              ) : (
                                <input
                                  type="text"
                                  maxLength={50}
                                  value={unit.size || ""}
                                  onChange={(e) => updateUnit(unit.id, "size", e.target.value)}
                                  onBlur={(e) => updateUnit(unit.id, "size", e.target.value, true)}
                                  placeholder="30"
                                  className="w-full bg-transparent border border-transparent hover:border-surface-variant focus:border-gold-accent rounded px-2 py-1 text-sm text-text-primary focus:outline-none transition"
                                />
                              )}
                            </td>
                            {/* Floor */}
                            <td className="p-2.5 align-top max-w-[120px] break-words">
                              {structuralReadOnly ? (
                                <span className="px-2 py-1 text-sm text-text-secondary block">{unit.floor || "-"}</span>
                              ) : (
                                <input
                                  type="text"
                                  maxLength={50}
                                  value={unit.floor || ""}
                                  onChange={(e) => updateUnit(unit.id, "floor", e.target.value)}
                                  onBlur={(e) => updateUnit(unit.id, "floor", e.target.value, true)}
                                  placeholder="e.g. 3"
                                  className="w-full bg-transparent border border-transparent hover:border-surface-variant focus:border-gold-accent rounded px-2 py-1 text-sm text-text-primary focus:outline-none transition"
                                />
                              )}
                            </td>
                            {/* Features */}
                            <td className="p-2.5 align-top max-w-[250px] break-words">
                              {(unit.features || []).length > 0 && (
                                <div className="flex flex-wrap gap-1.5 mb-2">
                                  {(unit.features || []).map((feature, idx) => (
                                    <span key={idx} className="inline-flex items-center gap-1 px-2 py-1 bg-surface-variant border border-gold-accent/20 text-[12px] text-text-primary rounded uppercase tracking-wide font-working-title">
                                      {feature}
                                      {!structuralReadOnly && (
                                        <button onClick={() => removeFeature(unit.id, feature)} aria-label={`Remove ${feature}`} className="min-h-11 min-w-11 inline-flex items-center justify-center -m-3 text-text-muted hover:text-error transition">
                                          <X size={10} />
                                        </button>
                                      )}
                                    </span>
                                  ))}
                                </div>
                              )}
                              {!structuralReadOnly && (
                                <div className="flex gap-2 items-center">
                                  <input
                                    type="text"
                                    maxLength={50}
                                    onKeyDown={(e) => {
                                      if (shouldSubmitOnEnter(e)) {
                                        e.preventDefault();
                                        handleFeatureAdd(unit.id, e.target.value);
                                        e.target.value = "";
                                      }
                                    }}
                                    placeholder="Type a feature & press Enter…"
                                    className="bg-transparent text-sm text-text-secondary focus:outline-none placeholder-text-muted/50 border-b border-surface-variant focus:border-gold-accent transition flex-1"
                                  />
                                  <button
                                    onClick={(e) => {
                                      const input = e.currentTarget.previousElementSibling;
                                      if (input && input.value.trim() !== "") {
                                        handleFeatureAdd(unit.id, input.value);
                                        input.value = "";
                                      }
                                    }}
                                    className="text-text-muted hover:text-gold-accent transition"
                                    title="Add feature"
                                  >
                                    <Plus size={16} />
                                  </button>
                                </div>
                              )}
                            </td>
                            {/* Media */}
                            <td
                              className={`p-2.5 align-top text-center transition ${uploadingUnitId === unit.id ? "opacity-50" : ""}`}
                              onDragOver={(e) => !lockedForOwner && e.preventDefault()}
                              onDrop={(e) => !lockedForOwner && handleDirectDrop(e, unit.id)}
                            >
                                <button
                                    onClick={() => !lockedForOwner && setActivePhotoUnit(unit.id)}
                                    disabled={lockedForOwner}
                                    className={`relative min-h-11 px-4 flex items-center justify-center gap-2 rounded border ${photoCount > 0 ? "bg-gold-accent/20 border-gold-accent text-gold-accent" : "bg-surface-alt border-surface-variant text-text-muted hover:border-gold-accent hover:text-gold-accent"} transition mx-auto disabled:opacity-40 disabled:cursor-not-allowed`}
                                    title={lockedForOwner ? "Managed by the operator" : isPro ? "Upload photos" : "Free tier: 1 photo per unit"}
                                >
                                    <Upload size={16} /> <span className="text-sm font-working-title">Manage Photos</span>
                                </button>
                              <div className="text-[12px] text-text-secondary mt-1 flex items-center justify-center gap-1">
                                {!isPro && atPhotoLimit && <Lock size={9} className="text-text-muted" />}
                                {photoCount}/{maxPhotos}
                              </div>
                              {uploadingUnitId === unit.id && (
                                <div className="mt-1 w-full max-w-[80px] mx-auto">
                                  <div className="w-full h-1 bg-surface-variant rounded-full overflow-hidden">
                                    <div className="h-full bg-gold-accent transition duration-300 ease-out" style={{ width: `${uploadProgress}%` }} />
                                  </div>
                                </div>
                              )}
                            </td>
                            {/* Availability - unlocked for both owners and operators */}
                            <td className="p-2.5 align-top">
                              <select
                                value={unit.availabilityStatus || "available"}
                                onChange={(e) => updateUnit(unit.id, "availabilityStatus", e.target.value, true)}
                                className="w-full bg-surface-alt border border-surface-variant rounded px-2 py-1.5 text-sm text-text-primary focus:outline-none focus:border-gold-accent transition"
                              >
                                <option value="available">Available</option>
                                <option value="occupied">Occupied</option>
                                <option value="coming_soon">Coming Soon</option>
                              </select>
                            </td>
                            {/* Operator Delegation */}
                            <td className="p-2.5 align-top">
                              <span className="inline-flex min-h-9 items-center text-xs text-text-secondary">
                                {unit.operatorDisplayName || (unit.operatorId ? "Delegated operator" : "Owner-managed")}
                              </span>
                            </td>
                            {/* Row actions */}
                            <td className="p-2.5 align-top text-center whitespace-nowrap">
                              {(isOperatorMode || !lockedForOwner) && (
                                <div className="inline-flex items-center gap-1">
                                  {/* Always visible to the active party — the drill-in Unit Master Page editor */}
                                  <button
                                    type="button"
                                    onClick={() => setDetailsUnitId(unit.id)}
                                    className="p-2 rounded border border-surface-variant text-text-secondary hover:bg-gold-accent/10 hover:text-gold-accent hover:border-gold-accent transition"
                                    aria-label="Edit Unit Master Page"
                                    title="Edit Unit Master Page (details & subdivision options)"
                                  >
                                    <SlidersHorizontal size={15} />
                                  </button>
                                  
                                  {!isOperatorMode && !lockedForOwner && (
                                    <span className="inline-flex gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100 transition-opacity">
                                      <button
                                        type="button"
                                        onClick={() => duplicateUnit(unit.id)}
                                        className="p-2 rounded hover:bg-gold-accent/10 text-text-muted hover:text-gold-accent transition"
                                        aria-label="Duplicate unit"
                                        title="Duplicate unit"
                                      >
                                        <Copy size={15} />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setSubdivideUnitId(unit.id)}
                                        className="p-2 rounded hover:bg-gold-accent/10 text-text-muted hover:text-gold-accent transition"
                                        aria-label="Subdivide unit"
                                        title="Subdivide unit"
                                      >
                                        <Split size={15} />
                                      </button>
                                      {confirmDeleteUnitId === unit.id ? (
                                        <span className="inline-flex items-center gap-1">
                                          <button
                                            type="button"
                                            onClick={() => removeUnit(unit.id)}
                                            className="px-2 py-1 rounded border border-error/40 bg-error/15 text-error text-xs font-label-caps uppercase hover:bg-error/25 transition"
                                          >
                                            Confirm
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setConfirmDeleteUnitId(null)}
                                            className="px-2 py-1 rounded text-text-secondary text-xs font-label-caps uppercase hover:text-on-surface transition"
                                          >
                                            Cancel
                                          </button>
                                        </span>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteUnitId(unit.id)}
                                          className="p-2 rounded hover:bg-error/10 text-text-muted hover:text-error transition"
                                          aria-label="Delete unit"
                                          title="Delete unit"
                                        >
                                          <Trash2 size={15} />
                                        </button>
                                      )}
                                    </span>
                                  )}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Card View (lg:hidden) */}
                <div className="flex flex-col gap-4 lg:hidden p-4">
                  {floorUnits.map((unit) => {
                    const photoCount = (unit.photos || []).filter(Boolean).length;
                    const atPhotoLimit = photoCount >= maxPhotos;
                    const isDelegated = Boolean(unit.operatorId);
                    const lockedForOwner = isDelegated && !isOperatorMode;
                    const structuralReadOnly = isOperatorMode || lockedForOwner;

                    return (
                      <div key={unit.id} className={`flex flex-col gap-4 rounded-2xl border border-white/[0.04] p-5 transition-all duration-300 group shadow-[inset_0_1px_1px_rgba(var(--text-primary-rgb),0.05)] ${lockedForOwner ? "bg-gold-accent/5 backdrop-blur-xl" : "bg-surface/40 hover:bg-surface/60 backdrop-blur-xl hover:shadow-[0_8px_32px_rgba(var(--bg-rgb),0.4)]"}`}>
                        {/* Name & Actions Header */}
                        <div className="flex justify-between items-start gap-2">
                          <div className="flex-1">
                            <span className="font-label-caps text-[12px] text-text-secondary uppercase tracking-widest block mb-1">Unit Name</span>
                            {lockedForOwner ? (
                                <div>
                                  <div className="text-sm text-text-primary font-working-title">{unit.name || "Unnamed unit"}</div>
                                  <div className="flex items-center gap-1 text-[12px] text-gold-accent font-label-caps tracking-wide uppercase mt-1">
                                    <Lock size={9} /> Operated by {unit.operatorDisplayName || "another party"}
                                  </div>
                                </div>
                              ) : (
                                <input
                                  type="text"
                                  maxLength={100}
                                  value={unit.name || ""}
                                  onChange={(e) => updateUnit(unit.id, "name", e.target.value)}
                                  onBlur={(e) => updateUnit(unit.id, "name", e.target.value, true)}
                                  placeholder={verticalMeta.unitPlaceholder}
                                  className="w-full bg-transparent border border-transparent hover:border-surface-variant focus:border-gold-accent rounded px-2 py-1 text-sm font-working-title text-text-primary focus:outline-none transition -ml-2"
                                />
                              )}
                          </div>
                          {(isOperatorMode || !lockedForOwner) && (
                            <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => setDetailsUnitId(unit.id)}
                                  aria-label="Edit Unit Master Page"
                                  className="min-h-11 min-w-11 inline-flex items-center justify-center rounded border border-surface-variant text-text-secondary hover:bg-gold-accent/10 hover:text-gold-accent hover:border-gold-accent transition"
                                  title="Edit Unit Master Page"
                                >
                                  <SlidersHorizontal size={15} />
                                </button>
                                {!isOperatorMode && !lockedForOwner && (
                                  <>
                                    <button
                                      aria-label="Duplicate this unit"
                                      onClick={() => duplicateUnit(unit.id)}
                                      className="min-h-11 min-w-11 inline-flex items-center justify-center rounded hover:bg-gold-accent/10 text-text-muted hover:text-gold-accent transition"
                                    >
                                      <Copy size={15} />
                                    </button>
                                    <button
                                      aria-label="Subdivide this unit"
                                      onClick={() => setSubdivideUnitId(unit.id)}
                                      className="min-h-11 min-w-11 inline-flex items-center justify-center rounded hover:bg-gold-accent/10 text-text-muted hover:text-gold-accent transition"
                                    >
                                      <Split size={15} />
                                    </button>
                                    {confirmDeleteUnitId === unit.id ? (
                                      <span className="inline-flex items-center gap-1.5">
                                        <button
                                          type="button"
                                          onClick={() => removeUnit(unit.id)}
                                          className="min-h-11 px-2.5 rounded border border-error/40 bg-error/15 text-error text-xs font-label-caps uppercase hover:bg-error/25 transition"
                                        >
                                          Confirm
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteUnitId(null)}
                                          className="min-h-11 px-2.5 rounded text-text-secondary text-xs font-label-caps uppercase hover:text-on-surface transition"
                                        >
                                          Cancel
                                        </button>
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        aria-label="Remove this unit"
                                        onClick={() => setConfirmDeleteUnitId(unit.id)}
                                        className="min-h-11 min-w-11 inline-flex items-center justify-center rounded hover:bg-error/10 text-text-muted hover:text-error transition"
                                      >
                                        <Trash2 size={15} />
                                      </button>
                                    )}
                                  </>
                                )}
                            </div>
                          )}
                        </div>
                        
                        {/* Size and Floor */}
                        <div className="grid grid-cols-2 gap-4">
                            <div>
                                <span className="font-label-caps text-[12px] text-text-secondary uppercase tracking-widest block mb-1">Size (sqm)</span>
                                {structuralReadOnly ? (
                                    <span className="text-sm text-text-secondary block">{unit.size || "-"}</span>
                                ) : (
                                    <input
                                      type="text"
                                      maxLength={50}
                                      value={unit.size || ""}
                                      onChange={(e) => updateUnit(unit.id, "size", e.target.value)}
                                      onBlur={(e) => updateUnit(unit.id, "size", e.target.value, true)}
                                      placeholder="30"
                                      className="w-full bg-surface-alt border border-surface-variant focus:border-gold-accent rounded px-2 py-1.5 text-sm text-text-primary focus:outline-none transition"
                                    />
                                )}
                            </div>
                            <div>
                                <span className="font-label-caps text-[12px] text-text-secondary uppercase tracking-widest block mb-1">Floor</span>
                                {structuralReadOnly ? (
                                    <span className="text-sm text-text-secondary block">{unit.floor || "-"}</span>
                                ) : (
                                    <input
                                      type="text"
                                      maxLength={50}
                                      value={unit.floor || ""}
                                      onChange={(e) => updateUnit(unit.id, "floor", e.target.value)}
                                      onBlur={(e) => updateUnit(unit.id, "floor", e.target.value, true)}
                                      placeholder="e.g. 3"
                                      className="w-full bg-surface-alt border border-surface-variant focus:border-gold-accent rounded px-2 py-1.5 text-sm text-text-primary focus:outline-none transition"
                                    />
                                )}
                            </div>
                        </div>

                        {/* Features */}
                        <div>
                            <span className="font-label-caps text-[12px] text-text-secondary uppercase tracking-widest block mb-2">Tags & Features</span>
                            {(unit.features || []).length > 0 && (
                              <div className="flex flex-wrap gap-1.5 mb-2">
                                {(unit.features || []).map((feature, idx) => (
                                  <span key={idx} className="inline-flex items-center gap-1 px-2 py-1 bg-surface-alt border border-gold-accent/20 text-[12px] text-text-primary rounded uppercase tracking-wide font-working-title">
                                    {feature}
                                    {!structuralReadOnly && (
                                        <button
                                        aria-label={`Remove the feature ${feature}`}
                                        onClick={() => removeFeature(unit.id, feature)}
                                        className="min-h-11 min-w-11 inline-flex items-center justify-center -m-3 text-text-muted hover:text-error transition"
                                      >
                                        <X size={10} />
                                      </button>
                                    )}
                                  </span>
                                ))}
                              </div>
                            )}
                            {!structuralReadOnly && (
                                <div className="flex gap-2 items-center">
                                  <input
                                    type="text"
                                    maxLength={50}
                                    aria-label="Add feature"
                                    onKeyDown={(e) => {
                                      if (shouldSubmitOnEnter(e)) {
                                        e.preventDefault();
                                        handleFeatureAdd(unit.id, e.target.value);
                                        e.target.value = "";
                                      }
                                    }}
                                    placeholder="Type a feature & press Enter…"
                                    className="min-h-11 bg-transparent text-base md:text-sm text-text-secondary focus:outline-none placeholder-text-muted/50 border-b border-surface-variant focus:border-gold-accent transition flex-1"
                                  />
                                  <button
                                    type="button"
                                    aria-label="Add feature"
                                    onClick={(e) => {
                                      const input = e.currentTarget.previousElementSibling;
                                      if (input && input.value.trim() !== "") {
                                        handleFeatureAdd(unit.id, input.value);
                                        input.value = "";
                                      }
                                    }}
                                    className="min-h-11 min-w-11 inline-flex items-center justify-center rounded text-text-muted hover:text-gold-accent transition"
                                    title="Add feature"
                                  >
                                    <Plus size={16} />
                                  </button>
                                </div>
                            )}
                        </div>
                        
                        {/* Media, Availability, Operator Grid */}
                        <div className="grid grid-cols-2 gap-4 mt-2 border-t border-surface-variant/40 pt-4">
                            <div>
                                <span className="font-label-caps text-[12px] text-text-secondary uppercase tracking-widest block mb-1">Availability</span>
                                <select
                                    value={unit.availabilityStatus || "available"}
                                    onChange={(e) => updateUnit(unit.id, "availabilityStatus", e.target.value, true)}
                                    className="w-full bg-surface-alt border border-surface-variant rounded px-2 py-1.5 text-sm text-text-primary focus:outline-none focus:border-gold-accent transition"
                                >
                                    <option value="available">Available</option>
                                    <option value="occupied">Occupied</option>
                                    <option value="coming_soon">Coming Soon</option>
                                </select>
                            </div>
                            <div>
                                <span className="font-label-caps text-[12px] text-text-secondary uppercase tracking-widest block mb-1">Operator</span>
                                <span className="inline-flex min-h-10 items-center text-sm text-text-secondary">
                                  {unit.operatorDisplayName || (unit.operatorId ? "Delegated operator" : "Owner-managed")}
                                </span>
                            </div>
                        </div>
                        <div className="mt-2">
                            <span className="font-label-caps text-[12px] text-text-secondary uppercase tracking-widest block mb-1">Media ({photoCount}/{maxPhotos})</span>
                            <div className={`flex items-center gap-3 transition ${uploadingUnitId === unit.id ? "opacity-50" : ""}`}
                                onDragOver={(e) => !lockedForOwner && e.preventDefault()}
                                onDrop={(e) => !lockedForOwner && handleDirectDrop(e, unit.id)}
                            >
                                <button
                                    onClick={() => !lockedForOwner && setActivePhotoUnit(unit.id)}
                                    disabled={lockedForOwner}
                                    className={`relative h-10 px-4 flex items-center justify-center gap-2 rounded border ${photoCount > 0 ? "bg-gold-accent/20 border-gold-accent text-gold-accent" : "bg-surface-alt border-surface-variant text-text-muted hover:border-gold-accent hover:text-gold-accent"} transition disabled:opacity-40 disabled:cursor-not-allowed`}
                                >
                                    <Upload size={16} /> <span className="text-sm font-working-title">Manage Photos</span>
                                </button>
                                {!isPro && atPhotoLimit && <Lock size={12} className="text-text-muted" />}
                                {uploadingUnitId === unit.id && (
                                    <div className="flex-1 max-w-[100px]">
                                    <div className="w-full h-1 bg-surface-variant rounded-full overflow-hidden">
                                        <div className="h-full bg-gold-accent transition duration-300 ease-out" style={{ width: `${uploadProgress}%` }} />
                                    </div>
                                    </div>
                                )}
                            </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
                </>
              )}
            </div>
          );
        })
      )}

      {/* Add single unit — owner only */}
      {units.length > 0 && !isOperatorMode && (
        <button
          onClick={() => addUnit()}
          className="self-start min-h-11 inline-flex items-center border border-gold-accent text-gold-accent hover:bg-gold-accent/10 px-4 py-2 gap-2 rounded text-sm font-working-title transition"
        >
          <Plus size={16} /> Add Unit
        </button>
      )}

      {/* Photo Uploader Modal */}
      {activePhotoUnit && (() => {
        const photoModal = (
        <div
          className="fixed inset-0 z-[1100] bg-background/90 backdrop-blur-md flex items-center justify-center p-4 motion-safe:animate-[fadeIn_0.2s_ease]"
          onClick={(e) => { if (e.target === e.currentTarget) setActivePhotoUnit(null); }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => e.preventDefault()}
        >
          <div
            ref={photoDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="unit-media-modal-title"
            className="bg-surface border border-gold-accent/30 rounded-lg p-6 max-w-2xl w-full shadow-2xl"
          >
            <div className="flex justify-between items-center mb-6">
              <h3 id="unit-media-modal-title" className="font-display-md text-2xl text-gold-accent">Unit Media</h3>
              <button
                type="button"
                onClick={() => setActivePhotoUnit(null)}
                aria-label="Close"
                className="min-h-11 min-w-11 inline-flex items-center justify-center text-text-secondary hover:text-on-surface bg-surface-variant hover:bg-surface rounded transition"
              >
                <X size={20} />
              </button>
            </div>

            {(() => {
              const u = units.find((unit) => unit.id === activePhotoUnit);
              if (!u) return null;

              const photosArray = [...(u.photos || (u.image ? [u.image] : Array(maxPhotos).fill("")))];
              while (photosArray.length < maxPhotos) photosArray.push("");
              if (photosArray.length > maxPhotos) photosArray.length = maxPhotos;

              const handlePhotoChange = (newPhotos) => {
                commit(
                  units.map((un) =>
                    un.id === activePhotoUnit
                      ? { ...un, photos: newPhotos, image: newPhotos.find(Boolean) || "" }
                      : un
                  )
                );
              };

              return (
                <div>
                  <div className="mb-4">
                    <PhotoUploader
                      photos={photosArray}
                      onChange={handlePhotoChange}
                      isPro={isPro}
                      maxFreePhotos={maxPhotos}
                    />
                  </div>
                  {!isPro && (
                    <div className="mt-4 p-4 border border-gold-accent/20 bg-gold-accent/5 rounded-lg text-sm text-text-secondary">
                      <span className="text-gold-accent font-bold uppercase tracking-wide text-xs mb-1 block">Free Tier Limit</span>
                      You can add 1 photo per unit. Upgrade to unlock up to 5 photos per unit.
                    </div>
                  )}
                  <div className="mt-6 flex justify-end">
                    <button
                      type="button"
                      onClick={() => setActivePhotoUnit(null)}
                      className="min-h-11 bg-gold-accent text-background font-working-title font-bold px-6 py-2 rounded uppercase tracking-wider text-sm hover:bg-surface-tint transition"
                    >
                      Done
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
        );
        return typeof document !== "undefined" ? createPortal(photoModal, document.body) : photoModal;
      })()}

      {/* Unit Master Page drill-in editor */}
      {detailsUnitId && (() => {
        const du = units.find((u) => u.id === detailsUnitId);
        if (!du) return null;
        return (
          <UnitDetailsDrawer
            unit={du}
            mode={mode}
            isPro={isPro}
            propertyId={propertyId}
            property={property}
            onClose={() => setDetailsUnitId(null)}
            onField={(key, value) => updateUnit(detailsUnitId, key, value, true)}
            onDetail={(key, value) => {
              const cur = units.find((u) => u.id === detailsUnitId);
              updateUnit(detailsUnitId, "details", { ...(cur?.details || {}), [key]: value }, true);
            }}
            onScenarios={(arr) => updateUnit(detailsUnitId, "subdivisionScenarios", arr, true)}
          />
        );
      })()}

      {/* Subdivide Modal */}
      {subdivideUnitId && (() => {
        const subdivideModal = (
        <div
          className="fixed inset-0 z-[1100] bg-background/90 backdrop-blur-md flex items-center justify-center p-4 motion-safe:animate-[fadeIn_0.2s_ease]"
          onClick={(e) => { if (e.target === e.currentTarget) setSubdivideUnitId(null); }}
        >
          <div
            ref={subdivideDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="subdivide-modal-title"
            className="bg-surface border border-gold-accent/30 rounded-lg p-6 max-w-sm w-full shadow-2xl"
          >
            <h3 id="subdivide-modal-title" className="font-display-md text-xl text-gold-accent mb-4">Subdivide Space</h3>
            <div className="mb-4">
              <label htmlFor="subdivide-qty-input" className="block text-[12px] text-text-secondary uppercase tracking-widest font-label-caps mb-1">How many spaces are you dividing this into?</label>
              <input
                id="subdivide-qty-input"
                type="number"
                min={2}
                max={20}
                value={subdivideQty}
                onChange={(e) => setSubdivideQty(e.target.value)}
                className="w-full min-h-11 bg-surface-alt border border-surface-variant rounded px-3 py-2 text-base md:text-sm text-text-primary focus:outline-none focus:border-gold-accent transition"
              />
            </div>
            <div className="mb-6">
              <label htmlFor="subdivide-sqm-input" className="block text-[12px] text-text-secondary uppercase tracking-widest font-label-caps mb-1">Average Sqm per space?</label>
              <input
                id="subdivide-sqm-input"
                type="text"
                maxLength={50}
                placeholder="e.g. 50"
                value={subdivideSqm}
                onChange={(e) => setSubdivideSqm(e.target.value)}
                className="w-full min-h-11 bg-surface-alt border border-surface-variant rounded px-3 py-2 text-base md:text-sm text-text-primary focus:outline-none focus:border-gold-accent transition"
              />
            </div>
            <div className="flex flex-wrap justify-end gap-3">
              <button
                type="button"
                onClick={() => setSubdivideUnitId(null)}
                className="min-h-11 px-4 py-2 text-sm text-text-muted hover:text-text-primary transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={executeSubdivide}
                className="min-h-11 bg-gold-accent text-background font-working-title font-bold px-4 py-2 rounded text-sm hover:bg-gold-accent-hover transition"
              >
                Subdivide
              </button>
            </div>
          </div>
        </div>
        );
        return typeof document !== "undefined" ? createPortal(subdivideModal, document.body) : subdivideModal;
      })()}
    </div>
  );
}
