"use client";

import { useState, useMemo, useRef, useEffect } from "react";
import { getSession } from "@/lib/authClient";
import { 
  Search, 
  Sparkles, 
  Check, 
  RotateCcw, 
  X, 
  Building2, 
  UploadCloud
} from "lucide-react";
import { 
  SYNONYM_MAP, 
  FIELD_LABELS, 
  formatPhp, 
  parseShorthandNumber, 
  matchFieldFromQuery,
  parseHeuristicUpdates
} from "@/lib/propertyUpdateParser";
import { sanitizeError } from "@/lib/sanitizeError";
import { useDashboard } from "@/context/DashboardContext";
import { requestPropertyPdfProcessing, submitPropertyPdfDraft } from "@/lib/propertyPdfQueueClient";

export default function PropertyUpdateHub({ 
  listings = [], 
  onUpdateListing, 
  onSaveUnits,
  addToast
}) {
  const { currentUser, refetchInventory } = useDashboard();
  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState("auto"); // "auto" | "paste" | "queue"
  const [undoStack, setUndoStack] = useState(null); // { id, type, propertyId, field, previousValue, expiresAt }
  const [savingId, setSavingId] = useState(null);
  const [editError, setEditError] = useState(null);
  const [editValues, setEditValues] = useState({});
  const [loadedUnitsByProp, setLoadedUnitsByProp] = useState({});

  // Tier 2: Paste / Chat Copilot State
  const [pastedText, setPastedText] = useState("");
  const [isParsingIntent, setIsParsingIntent] = useState(false);
  const [proposedUpdates, setProposedUpdates] = useState([]);
  const [isApplyingUpdates, setIsApplyingUpdates] = useState(false);

  // Tier 3: Queue State
  const [isUploadingQueue, setIsUploadingQueue] = useState(false);
  const [isProcessingQueue, setIsProcessingQueue] = useState(false);
  const [queueInfo, setQueueInfo] = useState(null); // { queueNumber, propertyId, status }
  const fileInputRef = useRef(null);
  const fetchedUnitPropIdsRef = useRef(new Set());
  const listingIdsKey = useMemo(
    () => listings.map(p => p?.id).filter(Boolean).join(","),
    [listings]
  );

  async function buildAuthHeaders(extra = {}) {
    const headers = { ...extra };
    try {
      const { data: { session } = {} } = await getSession();
      if (session?.access_token) {
        headers.Authorization = `Bearer ${session.access_token}`;
      }
    } catch {
      // Fall back to cookie/anonymous headers if session lookup fails
    }
    return headers;
  }

  // Fetch real property_units rows once per listing ID without refiring on unrelated re-renders
  useEffect(() => {
    const idsToFetch = listingIdsKey
      .split(",")
      .filter((id) => id && !fetchedUnitPropIdsRef.current.has(id));
    if (idsToFetch.length === 0) return undefined;

    let isMounted = true;
    const controller = new AbortController();
    async function loadUnits() {
      const headers = await buildAuthHeaders();
      for (const propId of idsToFetch) {
        if (!isMounted || controller.signal.aborted) break;
        try {
          const res = await fetch(`/api/dashboard/units?propertyId=${encodeURIComponent(propId)}`, {
            headers,
            signal: controller.signal,
          });
          if (res.ok) {
            fetchedUnitPropIdsRef.current.add(propId);
            const data = await res.json().catch(() => ({}));
            if (isMounted && Array.isArray(data.units)) {
              setLoadedUnitsByProp(prev => ({ ...prev, [propId]: data.units }));
            }
          }
        } catch {
          // Non-blocking unit fetch (including AbortError on unmount/navigation)
        }
      }
    }
    loadUnits();
    return () => {
      isMounted = false;
      controller.abort();
    };
  }, [listingIdsKey]);

  // Undo expiration timer (10 seconds)
  useEffect(() => {
    if (!undoStack) return;
    const timer = setTimeout(() => {
      setUndoStack(null);
    }, 10000);
    return () => clearTimeout(timer);
  }, [undoStack]);

  // Clean, memoized property summary list for matching
  const propertiesList = useMemo(() => {
    return listings.map(l => ({
      id: l.id,
      title: l.title || "Untitled Property",
      location: l.location || "",
      price: l.price || l.details?.price || 0,
      parking: l.parking || l.details?.parking_slots || l.details?.parking || 0,
      contact: l.details?.contact_number || l.contactNumber || "",
      status: l.pipelineStatus || "published",
      units: loadedUnitsByProp[l.id] || l.units || l.details?.units_inventory || []
    }));
  }, [listings, loadedUnitsByProp]);

  // Detect mode based on query input (Auto-adaptation for pasted text)
  useEffect(() => {
    if (query.includes("\n") || query.length > 60) {
      setActiveTab("paste");
      setPastedText(query);
    }
  }, [query]);

  // Tier 1: Search & Filter Matching Logic
  const searchResults = useMemo(() => {
    if (!query.trim()) return [];
    const q = query.trim().toLowerCase();

    const matchedField = matchFieldFromQuery(q);
    const results = [];

    propertiesList.forEach(prop => {
      const propMatches = prop.title.toLowerCase().includes(q) || prop.location.toLowerCase().includes(q);

      // 1. Matched a specific field (e.g. "rent", "parking", "status")
      if (matchedField) {
        let currentVal = "";
        let inputType = "text";
        if (matchedField === "price_php") {
          currentVal = prop.price;
          inputType = "currency";
        } else if (matchedField === "parking_slots") {
          currentVal = prop.parking;
          inputType = "number";
        } else if (matchedField === "contact_number") {
          currentVal = prop.contact;
          inputType = "tel";
        } else if (matchedField === "status") {
          currentVal = prop.status;
          inputType = "select";
        }

        results.push({
          id: `prop_${prop.id}_${matchedField}`,
          propertyId: prop.id,
          propertyTitle: prop.title,
          field: matchedField,
          fieldLabel: FIELD_LABELS[matchedField] || matchedField,
          currentValue: currentVal,
          inputType,
          type: "property"
        });
      }

      // 2. Matched unit number or property title
      if (propMatches || q.match(/\b([0-9]{2,4}[A-Za-z]?|[A-Za-z]-[0-9]+)\b/)) {
        if (Array.isArray(prop.units) && prop.units.length > 0) {
          prop.units.forEach(u => {
            const uName = u.name || u.unitNumber || "";
            if (uName.toLowerCase().includes(q) || propMatches) {
              // Add rent editor for this unit
              results.push({
                id: `unit_${prop.id}_${u.id || uName}_price`,
                propertyId: prop.id,
                propertyTitle: prop.title,
                unitId: u.id,
                unitName: uName,
                field: "unit_price",
                fieldLabel: `Unit ${uName} Rent`,
                currentValue: u.price || u.rent || prop.price,
                inputType: "currency",
                type: "unit"
              });

              // Add status editor for this unit if query mentions status or is a direct unit search
              if (matchedField === "status" || q.includes(uName.toLowerCase())) {
                results.push({
                  id: `unit_${prop.id}_${u.id || uName}_status`,
                  propertyId: prop.id,
                  propertyTitle: prop.title,
                  unitId: u.id,
                  unitName: uName,
                  field: "unit_status",
                  fieldLabel: `Unit ${uName} Status`,
                  currentValue: u.availabilityStatus || u.status || "available",
                  inputType: "select",
                  type: "unit"
                });
              }
            }
          });
        } else if (propMatches && !matchedField) {
          // General property card match
          results.push({
            id: `prop_general_${prop.id}`,
            propertyId: prop.id,
            propertyTitle: prop.title,
            field: "price_php",
            fieldLabel: FIELD_LABELS.price_php,
            currentValue: prop.price,
            inputType: "currency",
            type: "property"
          });
        }
      }
    });

    return results.slice(0, 10); // Top 10 most relevant
  }, [query, propertiesList]);

  // Handle Quick Pill Click
  const handleQuickPill = (fieldKey) => {
    setActiveTab("auto");
    setQuery(SYNONYM_MAP[fieldKey]?.[0] || fieldKey);
  };

  // Tier 1: Save Single Field Change
  const handleSaveField = async (item) => {
    const rawVal = editValues[item.id] !== undefined ? editValues[item.id] : item.currentValue;
    setSavingId(item.id);
    setEditError(null);

    try {
      let finalVal = rawVal;
      if (item.inputType === "currency" || item.inputType === "number") {
        finalVal = parseShorthandNumber(rawVal);
        if (finalVal == null) throw new Error("Please enter a valid number");
      }

      const listing = listings.find(l => l.id === item.propertyId);
      if (!listing) throw new Error("Property not found");

      if (item.type === "property") {
        const updatedDetails = { ...(listing.details || {}) };
        const patch = { details: updatedDetails };
        if (item.field === "price_php") {
          updatedDetails.price = finalVal;
          patch.price = finalVal;
        } else if (item.field === "parking_slots") {
          updatedDetails.parking_slots = finalVal;
          updatedDetails.parking = finalVal;
        } else if (item.field === "sqm") {
          updatedDetails.sqm = finalVal;
          patch.sqm = finalVal;
        } else if (item.field === "contact_number") {
          updatedDetails.contact_number = finalVal;
        } else if (item.field === "status") {
          updatedDetails.status = finalVal;
        }

        if (onUpdateListing) {
          const updated = await onUpdateListing(item.propertyId, patch, { coalesce: true, returnReceipt: true });
          if (updated === false) {
            const msg = "Could not save property update. Please try again.";
            setEditError(msg);
            addToast?.(msg);
            return;
          }
          if (updated?.ok === false) {
            const msg = updated.error?.message;
            if (msg) setEditError(msg);
            // DashboardContext already surfaced the specific conflict, hold, or refusal toast.
            return;
          }
        }
      } else if (item.type === "unit" && onSaveUnits) {
        // Unit update
        const existingUnits = loadedUnitsByProp[item.propertyId] || listing.units || listing.details?.units_inventory || [];
        const normalizedAvail =
          finalVal === "coming_soon" || finalVal === "pending"
            ? "coming_soon"
            : finalVal === "occupied"
              ? "occupied"
              : "available";
        
        const updatedUnits = existingUnits.map(u => {
          const isTarget = u.id === item.unitId || (u.name && u.name === item.unitName) || (u.unitNumber && u.unitNumber === item.unitName);
          if (isTarget) {
            if (item.field === "unit_status") {
              return { ...u, availabilityStatus: normalizedAvail, status: finalVal };
            }
            return { ...u, price: finalVal, rent: finalVal };
          }
          return u;
        });

        const saved = await onSaveUnits(item.propertyId, updatedUnits);
        if (saved === false) {
          throw new Error("Could not save unit update. Please try again.");
        }
        setLoadedUnitsByProp(prev => ({ ...prev, [item.propertyId]: updatedUnits }));
      }

      // Record in undo stack
      setUndoStack({
        id: item.id,
        type: item.type,
        propertyId: item.propertyId,
        unitId: item.unitId,
        field: item.field,
        previousValue: item.currentValue,
        newValue: finalVal,
        label: item.fieldLabel
      });

      addToast?.(`Updated ${item.fieldLabel} successfully`);
    } catch (err) {
      addToast?.(sanitizeError(err));
    } finally {
      setSavingId(null);
    }
  };

  // Tier 1: Undo Last Change
  const handleUndo = async () => {
    if (!undoStack) return;
    const { propertyId, field, previousValue, type, unitId, label } = undoStack;
    try {
      const listing = listings.find(l => l.id === propertyId);
      if (!listing) return;

      if (type === "property" && onUpdateListing) {
        const details = { ...(listing.details || {}) };
        const patch = { details };
        if (field === "price_php") {
          details.price = previousValue;
          if (previousValue !== undefined) patch.price = previousValue;
        }
        if (field === "sqm") {
          details.sqm = previousValue;
          if (previousValue !== undefined) patch.sqm = previousValue;
        }
        if (field === "parking_slots") details.parking_slots = previousValue;
        if (field === "contact_number") details.contact_number = previousValue;
        if (field === "status") details.status = previousValue;
        const ok = await onUpdateListing(propertyId, patch, { silent: true, returnReceipt: true });
        if (ok === false || ok?.ok === false) {
          addToast?.(ok?.error?.message || "Failed to undo change");
          return;
        }
      } else if (type === "unit" && onSaveUnits) {
        const existingUnits = loadedUnitsByProp[propertyId] || listing.units || listing.details?.units_inventory || [];
        const revertedUnits = existingUnits.map(u => {
          if (u.id === unitId) {
            if (field === "unit_status") {
              return { ...u, availabilityStatus: previousValue, status: previousValue };
            }
            return { ...u, price: previousValue, rent: previousValue };
          }
          return u;
        });
        const ok = await onSaveUnits(propertyId, revertedUnits);
        if (ok === false) throw new Error("Failed to undo change");
        setLoadedUnitsByProp(prev => ({ ...prev, [propertyId]: revertedUnits }));
      }

      setUndoStack(null);
      addToast?.(`Reverted ${label} to ${previousValue}`);
    } catch (err) {
      addToast?.("Failed to undo change");
    }
  };

  // Tier 2: Parse Pasted Text / Viber Chat
  const handleParseIntent = async () => {
    if (!pastedText.trim()) return;
    setIsParsingIntent(true);
    setProposedUpdates([]);

    try {
      const headers = await buildAuthHeaders({ "Content-Type": "application/json" });
      const res = await fetch("/api/properties/updates/intent", {
        method: "POST",
        headers,
        body: JSON.stringify({
          text: pastedText,
          properties: propertiesList
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to parse notes");

      if (data.updates && data.updates.length > 0) {
        setProposedUpdates(data.updates);
        addToast?.(`Detected ${data.updates.length} updates from notes`);
      } else {
        const localParsed = parseHeuristicUpdates(pastedText, propertiesList);
        setProposedUpdates(localParsed);
        if (localParsed.length > 0) {
          addToast?.(`Extracted ${localParsed.length} updates from notes`);
        } else {
          addToast?.("No clear property or unit updates detected. Please check wording.");
        }
      }
    } catch (err) {
      const localParsed = parseHeuristicUpdates(pastedText, propertiesList);
      setProposedUpdates(localParsed);
      if (localParsed.length > 0) {
        addToast?.(`Parsed ${localParsed.length} updates locally`);
      } else {
        addToast?.(sanitizeError(err));
      }
    } finally {
      setIsParsingIntent(false);
    }
  };

  // Tier 2: Approve & Apply All Updates (Distinguishes Unit vs Property updates)
  const handleApproveBatch = async () => {
    if (proposedUpdates.length === 0) return;
    setIsApplyingUpdates(true);

    let successCount = 0;
    try {
      // Group updates by target property
      const updatesByProp = {};
      for (const update of proposedUpdates) {
        const targetPropId = update.propertyId || (propertiesList.length === 1 ? propertiesList[0].id : null);
        if (!targetPropId) continue;
        if (!updatesByProp[targetPropId]) updatesByProp[targetPropId] = [];
        updatesByProp[targetPropId].push(update);
      }

      for (const [propId, propUpdates] of Object.entries(updatesByProp)) {
        const listing = listings.find(l => l.id === propId);
        if (!listing) continue;

        let detailsChanged = false;
        const details = { ...(listing.details || {}) };
        let units = [...(loadedUnitsByProp[propId] || listing.units || listing.details?.units_inventory || [])];
        let unitsChanged = false;

        for (const u of propUpdates) {
          if (u.unitIdentifier) {
            // Unit-level update
            const targetUnitName = String(u.unitIdentifier).trim().toLowerCase();
            const normAvail =
              u.newValue === "coming_soon" || u.newValue === "pending"
                ? "coming_soon"
                : u.newValue === "occupied"
                  ? "occupied"
                  : "available";
            let matchedThisUnit = false;
            units = units.map(unit => {
              const uName = String(unit.name || unit.unitNumber || "").trim().toLowerCase();
              if (uName && uName === targetUnitName) {
                matchedThisUnit = true;
                unitsChanged = true;
                if (u.field === "status") {
                  return { ...unit, availabilityStatus: normAvail, status: u.newValue };
                }
                return { ...unit, price: u.newValue, rent: u.newValue };
              }
              return unit;
            });
            if (matchedThisUnit) successCount++;
          } else {
            // Property-level update
            detailsChanged = true;
            if (u.field === "price_php") details.price = u.newValue;
            if (u.field === "status") details.status = u.newValue;
            if (u.field === "parking_slots") details.parking_slots = u.newValue;
            if (u.field === "contact_number") details.contact_number = u.newValue;
            if (u.field === "sqm") details.sqm = u.newValue;
            successCount++;
          }
        }

        if (detailsChanged && onUpdateListing) {
          const patch = { details };
          if (propUpdates.some((u) => !u.unitIdentifier && u.field === "price_php")) {
            patch.price = details.price;
          }
          if (propUpdates.some((u) => !u.unitIdentifier && u.field === "sqm")) {
            patch.sqm = details.sqm;
          }
          const updated = await onUpdateListing(propId, patch, { silent: true });
          if (updated === false) {
            throw new Error("Could not apply property updates.");
          }
        }
        if (unitsChanged && onSaveUnits) {
          const saved = await onSaveUnits(propId, units);
          if (saved === false) {
            throw new Error("Could not apply unit updates.");
          }
          setLoadedUnitsByProp(prev => ({ ...prev, [propId]: units }));
        }
      }

      addToast?.(`Successfully applied ${successCount} updates across your properties`);
      setProposedUpdates([]);
      setPastedText("");
      setQuery("");
      setActiveTab("auto");
    } catch (err) {
      addToast?.(sanitizeError(err));
    } finally {
      setIsApplyingUpdates(false);
    }
  };

  // Tier 3: Drop / Upload PDF into Single-Use Queue
  const processQueuedPdf = async (propertyId) => {
    setIsProcessingQueue(true);
    try {
      const status = await requestPropertyPdfProcessing(propertyId, currentUser?.id);
      setQueueInfo((previous) => ({ ...previous, status }));
      if (status !== "queued") refetchInventory();
    } catch (error) {
      if (error.code === "session_changed") setQueueInfo(null);
      else setQueueInfo((previous) => ({ ...previous, status: "queued" }));
      addToast?.(sanitizeError(error, "Could not check PDF processing. Try again."));
    } finally {
      setIsProcessingQueue(false);
    }
  };

  const handleQueueUpload = async (file) => {
    if (!file || isUploadingQueue || isProcessingQueue) return;
    if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
      addToast?.("Please upload a valid PDF document.");
      return;
    }

    setIsUploadingQueue(true);
    setQueueInfo(null);

    try {
      const propertyId = await submitPropertyPdfDraft(file, currentUser?.id);
      setQueueInfo({
        propertyId,
        filename: file.name,
        status: "queued",
      });
      await processQueuedPdf(propertyId);
    } catch (err) {
      addToast?.(sanitizeError(err));
    } finally {
      setIsUploadingQueue(false);
    }
  };

  return (
    <div className="w-full bg-surface/50 backdrop-blur-xl border border-surface-variant hover:border-gold-accent/30 rounded-2xl p-4 sm:p-5 mb-8 transition-all duration-300 shadow-[0_4px_24px_rgba(0,0,0,0.4)]">
      
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3 pb-3 border-b border-surface-variant">
        <h2 className="text-[12px] font-mono tracking-widest uppercase text-gold-accent font-bold">
          Listing updates
        </h2>

        {/* 3 Hybrid Mode Switchers */}
        <div className="grid grid-cols-3 gap-1 rounded-lg border border-surface-variant bg-surface p-1 sm:flex">
          <button
            type="button"
            onClick={() => setActiveTab("auto")}
            aria-pressed={activeTab === "auto"}
            className={`min-h-11 rounded px-2 py-1 text-xs font-mono uppercase tracking-wider transition-colors sm:px-3 ${
              activeTab === "auto" 
                ? "bg-gold-accent text-background font-bold shadow-[0_0_10px_rgba(var(--accent-rgb),0.3)]" 
                : "text-text-secondary hover:text-on-surface"
            }`}
          >
            Edit a field
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("paste")}
            aria-pressed={activeTab === "paste"}
            className={`min-h-11 rounded px-2 py-1 text-xs font-mono uppercase tracking-wider transition-colors sm:px-3 ${
              activeTab === "paste" 
                ? "bg-gold-accent text-background font-bold shadow-[0_0_10px_rgba(var(--accent-rgb),0.3)]" 
                : "text-text-secondary hover:text-on-surface"
            }`}
          >
            Paste an update
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("queue")}
            aria-pressed={activeTab === "queue"}
            className={`min-h-11 rounded px-2 py-1 text-xs font-mono uppercase tracking-wider transition-colors sm:px-3 ${
              activeTab === "queue" 
                ? "bg-gold-accent text-background font-bold shadow-[0_0_10px_rgba(var(--accent-rgb),0.3)]" 
                : "text-text-secondary hover:text-on-surface"
            }`}
          >
            Upload PDF
          </button>
        </div>
      </div>

      {/* Undo Toast Notification Bar */}
      {editError && (
        <div role="alert" className="mb-3 px-4 py-2.5 rounded-xl bg-destructive/15 border border-destructive/40 flex items-center justify-between gap-3">
          <span className="text-xs text-on-surface">{editError}</span>
          <button
            type="button"
            onClick={() => setEditError(null)}
            className="min-h-11 px-3 py-1 rounded border border-surface-variant text-xs font-mono uppercase tracking-wider text-text-secondary hover:text-on-surface shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}
      {undoStack && (
        <div className="mb-3 px-4 py-2.5 rounded-xl bg-gold-accent/15 border border-gold-accent/30 flex items-center justify-between animate-fadeIn">
          <div className="flex items-center gap-2">
            <Check size={16} className="text-gold-accent" />
            <span className="text-xs text-on-surface font-mono">
              Updated {undoStack.label}. Made a mistake?
            </span>
          </div>
          <button
            type="button"
            onClick={handleUndo}
            className="flex items-center gap-1.5 px-3 py-1 rounded bg-gold-accent text-background text-xs font-mono uppercase font-bold hover:bg-gold-bright transition-all"
          >
            <RotateCcw size={12} /> Undo
          </button>
        </div>
      )}

      {/* ══ TIER 1: SEMI-AUTOMATIC (INSTANT SEARCH & INLINE EDIT) ══ */}
      {activeTab === "auto" && (
        <div className="flex flex-col gap-3">
          {/* Main Command Input */}
          <div className="relative flex items-center">
            <Search size={18} className="absolute left-4 text-gold-accent/70 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Find a listing or field"
              placeholder='Try "1201 rent 45k" or "parking"'
              style={{ paddingLeft: "2.75rem", paddingRight: "2.5rem" }}
              className="w-full bg-background border border-surface-variant focus:border-gold-accent rounded-xl pl-11 pr-10 py-3.5 text-base md:text-sm text-on-surface placeholder:text-text-muted focus:outline-none focus:ring-1 focus:ring-gold-accent transition-all min-h-[48px]"
            />
            {query && (
              <button 
                type="button"
                onClick={() => setQuery("")}
                className="absolute right-3 p-1.5 text-text-muted hover:text-on-surface transition-colors"
                aria-label="Clear input"
              >
                <X size={16} />
              </button>
            )}
          </div>

          {/* Quick Action Shortcut Pills */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => handleQuickPill("price_php")}
              className="px-2.5 py-1 rounded-full bg-surface-alt border border-white/[0.06] hover:border-gold-accent/40 text-text-secondary hover:text-gold-accent font-mono shrink-0 transition-colors min-h-11"
            >
              Rent / Price
            </button>
            <button
              type="button"
              onClick={() => handleQuickPill("status")}
              className="px-2.5 py-1 rounded-full bg-surface-alt border border-white/[0.06] hover:border-gold-accent/40 text-text-secondary hover:text-gold-accent font-mono shrink-0 transition-colors min-h-11"
            >
              Availability
            </button>
            <button
              type="button"
              onClick={() => handleQuickPill("parking_slots")}
              className="px-2.5 py-1 rounded-full bg-surface-alt border border-white/[0.06] hover:border-gold-accent/40 text-text-secondary hover:text-gold-accent font-mono shrink-0 transition-colors min-h-11"
            >
              Parking
            </button>
            <button
              type="button"
              onClick={() => handleQuickPill("contact_number")}
              className="px-2.5 py-1 rounded-full bg-surface-alt border border-white/[0.06] hover:border-gold-accent/40 text-text-secondary hover:text-gold-accent font-mono shrink-0 transition-colors min-h-11"
            >
              Phone
            </button>
          </div>

          {/* Search Result Matches (Direct Inline Editors) */}
          {query.trim() && searchResults.length > 0 && (
            <div className="mt-2 flex flex-col gap-2.5 max-h-[360px] overflow-y-auto pr-1">
              <span className="text-[12px] font-mono uppercase tracking-wider text-text-muted">
                Matching Inventory ({searchResults.length}):
              </span>
              {searchResults.map(item => {
                const currentEditVal = editValues[item.id] !== undefined ? editValues[item.id] : item.currentValue;
                const isSaving = savingId === item.id;

                return (
                  <div 
                    key={item.id}
                    className="p-3.5 rounded-xl bg-surface-alt/70 border border-white/[0.06] hover:border-gold-accent/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-all"
                  >
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <div className="flex items-center gap-2">
                        <Building2 size={14} className="text-gold-accent shrink-0" />
                        <span className="text-sm font-working-title text-on-surface font-bold truncate">
                          {item.propertyTitle} {item.unitName ? `· Unit ${item.unitName}` : ""}
                        </span>
                      </div>
                      <span className="text-xs text-text-secondary font-mono">
                        {item.fieldLabel}: currently{" "}
                        <strong className="text-gold-bright">
                          {item.inputType === "currency" ? formatPhp(item.currentValue) : String(item.currentValue)}
                        </strong>
                      </span>
                    </div>

                    {/* Inline Edit Inputs */}
                    <div className="flex items-center gap-2 shrink-0">
                      {item.inputType === "select" ? (
                        <select
                          aria-label={`Set ${item.fieldLabel}`}
                          value={currentEditVal}
                          onChange={(e) => setEditValues({ ...editValues, [item.id]: e.target.value })}
                          className="bg-background border border-surface-variant rounded-lg px-3 py-2 text-base md:text-xs text-on-surface font-mono focus:border-gold-accent focus:outline-none min-h-[44px]"
                        >
                          <option value="available">AVAILABLE</option>
                          <option value="occupied">OCCUPIED</option>
                          <option value="coming_soon">COMING SOON</option>
                          <option value="pending">PENDING</option>
                        </select>
                      ) : (
                        <input
                          type="text"
                          aria-label={`Edit ${item.fieldLabel}`}
                          value={currentEditVal}
                          onChange={(e) => setEditValues({ ...editValues, [item.id]: e.target.value })}
                          placeholder="e.g. 45k"
                          className="w-32 bg-background border border-surface-variant rounded-lg px-3 py-2 text-base md:text-xs text-on-surface font-mono focus:border-gold-accent focus:outline-none min-h-[44px]"
                        />
                      )}

                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => handleSaveField(item)}
                        className="px-4 py-2 rounded-lg bg-gold-accent text-background font-mono text-xs uppercase font-bold hover:bg-gold-bright active:scale-95 disabled:opacity-50 transition-all min-h-[44px]"
                      >
                        {isSaving ? "Saving..." : "Save"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {query.trim() && searchResults.length === 0 && (
            <div className="p-4 rounded-xl bg-surface-alt/40 border border-surface-variant text-center text-xs text-text-muted font-mono">
              No matches. Try &quot;parking&quot; or &quot;rent&quot;.
            </div>
          )}
        </div>
      )}

      {/* ══ TIER 2: AUTOMATIC (CHAT & COPY-PASTE COPILOT) ══ */}
      {activeTab === "paste" && (
        <div className="flex flex-col gap-3">
          <textarea
            rows={4}
            value={pastedText}
            onChange={(e) => setPastedText(e.target.value)}
            aria-label="Listing update"
            placeholder="Example: Unit 1201 is vacant. Rent is 48k."
            className="w-full bg-background border border-surface-variant focus:border-gold-accent rounded-xl p-3.5 text-base md:text-sm text-on-surface placeholder:text-text-muted focus:outline-none focus:ring-1 focus:ring-gold-accent transition-colors font-mono"
          />

          <div className="flex justify-end">
            <button
              type="button"
              disabled={isParsingIntent || !pastedText.trim()}
              onClick={handleParseIntent}
              className="flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[var(--accent-fill)] text-[var(--on-accent)] font-mono text-xs uppercase font-bold hover:bg-[var(--accent-fill-hover)] active:scale-95 disabled:opacity-40 transition-all min-h-[44px]"
            >
              <Sparkles size={14} />
              {isParsingIntent ? "Checking…" : "Review changes"}
            </button>
          </div>

          {/* Diff & Approval Card */}
          {proposedUpdates.length > 0 && (
            <div className="mt-3 p-4 rounded-xl bg-surface-alt/80 border border-gold-accent/40 flex flex-col gap-3 animate-fadeIn">
              <div className="flex items-center justify-between border-b border-surface-variant pb-2">
                <span className="text-xs font-mono uppercase tracking-wider text-gold-accent font-bold">
                  Proposed Updates ({proposedUpdates.length}):
                </span>
                <span className="text-[12px] text-text-muted font-mono">
                  Review before applying
                </span>
              </div>

              <div className="flex flex-col gap-2 max-h-[220px] overflow-y-auto pr-1">
                {proposedUpdates.map((u, i) => (
                  <div key={u.id || i} className="p-2.5 rounded-lg bg-surface border border-surface-variant flex items-center justify-between text-xs font-mono">
                    <div className="flex items-center gap-2">
                      <span className="text-text-secondary truncate max-w-[140px] sm:max-w-xs">
                        {u.propertyTitle} {u.unitIdentifier ? `· Unit ${u.unitIdentifier}` : ""}
                      </span>
                      <span className="text-text-muted">›</span>
                      <span className="text-on-surface font-bold">{u.fieldLabel}:</span>
                    </div>
                    <span className="text-gold-bright font-bold">
                      → {u.displayValue}
                    </span>
                  </div>
                ))}
              </div>

              <div className="flex gap-2 justify-end pt-2 border-t border-surface-variant">
                <button
                  type="button"
                  onClick={() => setProposedUpdates([])}
                  className="px-4 py-2 rounded-lg border border-surface-variant text-text-secondary hover:text-on-surface text-xs font-mono uppercase min-h-[44px]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isApplyingUpdates}
                  onClick={handleApproveBatch}
                  className="px-5 py-2 rounded-lg bg-[var(--accent-fill)] text-[var(--on-accent)] font-mono text-xs uppercase font-bold hover:bg-[var(--accent-fill-hover)] active:scale-95 transition-all min-h-[44px]"
                >
                  {isApplyingUpdates ? "Applying..." : "Approve All Updates"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ══ TIER 3: QUEUE-ASSISTED (SINGLE-USE PDF INGESTION) ══ */}
      {activeTab === "queue" && (
        <div className="flex flex-col gap-3">
          <button
            type="button"
            aria-disabled={isUploadingQueue || isProcessingQueue}
            onClick={() => {
              if (!isUploadingQueue && !isProcessingQueue) fileInputRef.current?.click();
            }}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              void handleQueueUpload(event.dataTransfer.files[0]);
            }}
            className="border-2 border-dashed border-surface-variant hover:border-gold-accent/50 rounded-2xl p-6 sm:p-8 flex flex-col items-center justify-center text-center gap-3 cursor-pointer bg-surface-alt hover:bg-surface transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent aria-disabled:cursor-wait"
          >
            <UploadCloud aria-hidden="true" className="text-accent" size={24} />
            <span className="text-sm font-mono uppercase tracking-wide text-on-surface font-bold">Upload a PDF brochure</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,application/pdf"
            hidden
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              void handleQueueUpload(file);
            }}
          />
          <p className="text-xs text-text-secondary">Drop a file here or choose one. ScoutIt keeps it private until staff verify the draft, then deletes it.</p>

          <div role="status" className="text-sm text-text-secondary break-words">
            {queueInfo && (
              <div className="p-4 rounded-xl border border-accent-muted">
                <p className="font-medium text-on-surface">{queueInfo.filename}</p>
                {isProcessingQueue && <p>PDF accepted. Parsing your document.</p>}
                {!isProcessingQueue && queueInfo.status === "queued" && <p>Still queued. You can retry processing.</p>}
                {queueInfo.status === "pending" && <p>Draft created. Staff verification is required before publication.</p>}
                {queueInfo.status === "quarantined" && <p>ScoutIt could not process this PDF. Try a readable PDF.</p>}
                {!isProcessingQueue && !["queued", "pending", "quarantined"].includes(queueInfo.status) && <p>Processing has ended. Check your listings for the latest status.</p>}
              </div>
            )}
          </div>
          {queueInfo?.status === "queued" && !isProcessingQueue && (
            <button
              type="button"
              onClick={() => void processQueuedPdf(queueInfo.propertyId)}
              className="self-start min-h-11 px-3 rounded border border-accent-muted text-accent font-mono text-xs uppercase focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Retry processing
            </button>
          )}
        </div>
      )}
    </div>
  );
}
