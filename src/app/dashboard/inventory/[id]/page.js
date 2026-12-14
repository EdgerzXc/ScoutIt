"use client";

import { useEffect, useState, use, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Loader2, Check, AlertTriangle } from "lucide-react";
import { DashboardProvider, useDashboard } from "../../../../context/DashboardContext";
import VerifiedWorkspaceBoundary from "@/components/auth/VerifiedWorkspaceBoundary";
import InventoryGridManager from "../../../../components/dashboard/InventoryGridManager";
import DelegationRequests from "../../../../components/dashboard/DelegationRequests";
import { getSession } from "../../../../lib/authClient";
import { getCurrentTier as getFallbackTier } from "@/lib/entitlements";
import UnitSaveFeedback from "@/components/dashboard/UnitSaveFeedback";

function InventoryInner({ params }) {
  const { id } = use(params);
  const { listings, getCurrentTier, isInventoryLoading, inventoryError, refetchInventory } = useDashboard();

  const listing = listings.find(l => String(l.id) === String(id));
  const tierGetter = getCurrentTier || getFallbackTier;
  const isPro = tierGetter ? tierGetter() !== "starry" : true;

  // State must be above early return
  const [localUnits, setLocalUnits] = useState([]);
  const [unitsLoaded, setUnitsLoaded] = useState(false);
  const [loadedForId, setLoadedForId] = useState(null);
  // Save lifecycle for the button animation: idle → saving → saved → idle (or error)
  const [saveState, setSaveState] = useState("idle");
  const [reviewRequired, setReviewRequired] = useState(false);
  const [feedback, setFeedback] = useState("");
  const blockedRef = useRef(false);
  const mountedRef = useRef(true);
  const autoSaveTimeout = useRef(null);
  const savedResetTimeout = useRef(null);

  // Track which listing ID we've already loaded units for.
  // Using the ID (not a boolean) means navigating to a different listing
  // re-loads correctly without an extra reset effect.
  const initializedForId = useRef(null);

  // Keep a live ref to listing so the auto-save timeout never reads a stale closure.
  const listingRef = useRef(listing);
  useEffect(() => {
    listingRef.current = listing;
  });

  // Live ref to the latest localUnits + in-flight guard. Newly-added units get
  // client-side temp ids until the server assigns real ones; if a second save
  // fires while one is still in flight, we must NOT resend the old temp ids
  // after reconciliation (that would insert the same unit twice). Instead we
  // queue a flag and, once the in-flight save settles, re-run persist against
  // whatever localUnits looks like *then* (via the ref, never a stale closure).
  const localUnitsRef = useRef(localUnits);
  useEffect(() => {
    localUnitsRef.current = localUnits;
  }, [localUnits]);
  const isSavingRef = useRef(false);
  const pendingSaveRef = useRef(false);

  // Load real property_units rows (not details.units_inventory). Exposed as a
  // stable function so DelegationRequests can trigger a reload after an
  // accept stamps operator_id on units this page is currently showing.
  const fetchUnits = useCallback(async ({ silent = false } = {}) => {
    if (!listingRef.current) return;
    const target = listingRef.current;
    try {
      const { data: { session } } = await getSession();
      const token = session?.access_token;
      if (!token || session.user?.id !== target.ownerId) throw new Error("Session changed");
      const params = new URLSearchParams({ propertyId: target.id });

      const res = await fetch(`/api/dashboard/units?${params.toString()}`, {
        headers: { Authorization: token ? `Bearer ${token}` : "" },
      });
      const data = await res.json();
      const active = await getSession();
      if (listingRef.current?.id !== target.id || active.data.session?.user?.id !== target.ownerId) return;
      if (!res.ok || !Array.isArray(data.units)) throw new Error("Inventory unavailable");
      localUnitsRef.current = data.units;
      setLocalUnits(data.units);
      blockedRef.current = Boolean(data.reviewRequired);
      setReviewRequired(blockedRef.current);
      setSaveState(blockedRef.current ? "review" : "idle");
      setFeedback(blockedRef.current ? "This inventory needs staff review before another save." : "");
    } catch (e) {
      if (!silent) console.error("Failed to load units", e);
      if (listingRef.current?.id !== target.id) return;
      blockedRef.current = true;
      setReviewRequired(true);
      setFeedback("Could not confirm the saved inventory. Reload it before making changes.");
    } finally {
      if (listingRef.current?.id === target.id) {setLoadedForId(target.id); setUnitsLoaded(true);}
    }
  }, []);

  useEffect(() => {
    if (!listing || initializedForId.current === id) return;
    initializedForId.current = id;
    localUnitsRef.current = [];
    setLocalUnits([]);
    blockedRef.current = true;
    fetchUnits();
  }, [listing, id, fetchUnits]);

  // Clear pending timers on unmount so we never set state on a dead component.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (autoSaveTimeout.current) clearTimeout(autoSaveTimeout.current);
      if (savedResetTimeout.current) clearTimeout(savedResetTimeout.current);
    };
  }, []);

  if (!listing && isInventoryLoading) {
    return (
      <main className="min-h-screen bg-background pt-24 pb-12 px-6" aria-busy="true" aria-label="Loading inventory">
        <div className="max-w-5xl mx-auto space-y-6 animate-pulse" aria-hidden="true">
          <div className="h-4 w-32 rounded bg-gold-accent/20" />
          <div className="h-9 w-72 rounded bg-surface-variant/60" />
          <div className="rounded-2xl border border-surface-variant bg-surface/50 p-6 space-y-4">
            <div className="h-6 w-48 rounded bg-surface-variant/50" />
            <div className="h-24 w-full rounded-xl bg-surface-variant/30" />
            <div className="h-24 w-full rounded-xl bg-surface-variant/30" />
          </div>
        </div>
      </main>
    );
  }

  if (!listing && inventoryError) {
    return (
      <main className="min-h-screen bg-background pt-24 pb-12 px-6">
        <div className="max-w-xl mx-auto rounded-2xl border border-error/40 bg-surface p-6 space-y-4" role="alert">
          <h1 className="font-display-md text-2xl text-on-surface">Could not load property inventory</h1>
          <p className="text-sm text-text-secondary">
            Check your connection and retry loading this portfolio item.
          </p>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => refetchInventory?.()}
              className="min-h-11 px-5 py-2 rounded-full bg-gold-accent text-background font-mono text-xs font-bold uppercase tracking-wider hover:bg-gold-bright transition"
            >
              Retry
            </button>
            <Link
              href="/dashboard"
              className="min-h-11 px-5 py-2 rounded-full border border-surface-variant text-text-secondary hover:text-on-surface inline-flex items-center font-mono text-xs uppercase tracking-wider transition"
            >
              Back to Dashboard
            </Link>
          </div>
        </div>
      </main>
    );
  }

  if (!listing) {
    return (
      <main className="min-h-screen bg-background pt-24 pb-12 px-6">
        <div className="max-w-xl mx-auto rounded-2xl border border-surface-variant bg-surface p-6 space-y-4">
          <h1 className="font-display-md text-2xl text-on-surface">Property not found</h1>
          <p className="text-sm text-text-secondary">
            This property is not part of your current owner portfolio.
          </p>
          <Link
            href="/dashboard"
            className="min-h-11 px-5 py-2 rounded-full border border-gold-accent/40 text-gold-accent inline-flex items-center font-mono text-xs uppercase tracking-wider hover:bg-gold-accent/10 transition"
          >
            Back to Dashboard
          </Link>
        </div>
      </main>
    );
  }

  if (!unitsLoaded || loadedForId !== listing.id) {
    return (
      <main className="min-h-screen bg-background pt-24 pb-12 px-6" aria-busy="true" aria-label="Loading inventory">
        <div className="max-w-5xl mx-auto space-y-6 animate-pulse" aria-hidden="true">
          <div className="h-4 w-32 rounded bg-gold-accent/20" />
          <div className="h-9 w-72 rounded bg-surface-variant/60" />
          <div className="rounded-2xl border border-surface-variant bg-surface/50 p-6 space-y-4">
            <div className="h-6 w-48 rounded bg-surface-variant/50" />
            <div className="h-24 w-full rounded-xl bg-surface-variant/30" />
            <div className="h-24 w-full rounded-xl bg-surface-variant/30" />
          </div>
        </div>
      </main>
    );
  }

  // Single persistence path for both auto-save and manual save.
  // Drives the button animation and returns once the server confirms.
  // Writes to the real property_units table via /api/dashboard/units, not the
  // legacy details.units_inventory blob — see SCOUTIT_MASTER_BUILD_SPEC.md §9.
  const persist = async (units) => {
    if (blockedRef.current || !mountedRef.current) return false;
    // A save is already in flight: don't fire a concurrent request (it could
    // resend not-yet-reconciled temp ids and insert duplicate rows). Record
    // that another save is wanted; the in-flight one will pick up the latest
    // state via localUnitsRef once it settles.
    if (isSavingRef.current) {
      pendingSaveRef.current = true;
      return true;
    }
    isSavingRef.current = true;

    if (savedResetTimeout.current) {
      clearTimeout(savedResetTimeout.current);
    }
    setSaveState("saving");

    let ok = false;
    const target = listingRef.current;
    try {
      const { data: { session } } = await getSession();
      const token = session?.access_token;
      if (!token || session.user?.id !== target.ownerId) throw new Error("Session changed");
      const res = await fetch("/api/dashboard/units", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: token ? `Bearer ${token}` : "",
        },
        body: JSON.stringify({
          propertyId: target.id,
          units,
        }),
      });
      const data = await res.json();
      const active = await getSession();
      if (listingRef.current?.id !== target.id || active.data.session?.user?.id !== target.ownerId) throw new Error("Session changed");
      ok = res.ok && data.success;
      if (ok) {
        // Reconcile: server-assigned real ids replace client temp ids so the
        // next save updates rather than re-inserting these rows.
        localUnitsRef.current = data.units || units;
        setLocalUnits(localUnitsRef.current);
      }
      blockedRef.current = !ok || Boolean(data.reservationPending) || data.retryable === false;
      setReviewRequired(blockedRef.current);
      setFeedback(data.warning || (!ok ? data.error || "Could not confirm these changes. Reload saved inventory before another save." : ""));
    } catch (e) {
      console.error("Failed to save inventory", e);
      ok = false;
      blockedRef.current = true;
      setReviewRequired(true);
      setFeedback("Could not confirm these changes. Reload saved inventory before another save.");
    }

    setSaveState(blockedRef.current ? "review" : ok ? "saved" : "error");

    // Settle the button back to idle after the confirmation has been seen.
    if (!blockedRef.current) savedResetTimeout.current = setTimeout(() => {if (!blockedRef.current) setSaveState("idle");}, ok ? 1800 : 2800);

    isSavingRef.current = false;
    if (pendingSaveRef.current && ok && !blockedRef.current && mountedRef.current) {
      pendingSaveRef.current = false;
      // Re-run against the freshest state, not the (possibly stale) `units`
      // this call closed over.
      persist(localUnitsRef.current);
    }
    if (blockedRef.current) pendingSaveRef.current = false;
    return ok;
  };

  const handleAutoSave = (newUnits) => {
    localUnitsRef.current = newUnits;
    setLocalUnits(newUnits);
    if (blockedRef.current) return;

    if (autoSaveTimeout.current) {
      clearTimeout(autoSaveTimeout.current);
    }
    autoSaveTimeout.current = setTimeout(() => persist(localUnitsRef.current), 1000);
  };

  const manualSave = () => {
    if (saveState === "saving") return;
    if (autoSaveTimeout.current) {
      clearTimeout(autoSaveTimeout.current);
    }
    persist(localUnitsRef.current);
  };

  return (
    <main className="min-h-screen bg-background pt-24 pb-12 px-4 md:px-8">
      <div className="max-w-[1400px] mx-auto animate-[fadeIn_0.3s_ease]">
        
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between border-b border-surface-variant pb-6 mb-8 gap-4">
          <div>
            <Link 
              href="/dashboard"
              className="text-text-secondary hover:text-gold-accent text-sm font-working-title inline-flex items-center gap-2 mb-4 min-h-11 transition"
            >
              ← Back to Dashboard
            </Link>
            <span className="font-label-caps text-[12px] tracking-widest text-gold-accent uppercase mb-1 block">
              Inventory Manager
            </span>
            <h1 className="font-display-md text-3xl md:text-5xl text-on-surface break-words [overflow-wrap:anywhere] min-w-0">
              {listing.title || 'Untitled Property'}
            </h1>
          </div>
          <div className="flex flex-col items-stretch md:items-end gap-2">
            <button
              onClick={manualSave}
              disabled={saveState === 'saving' || reviewRequired}
              className={`w-full md:w-auto md:min-w-[150px] min-h-11 text-sm font-working-title font-bold px-6 py-2 rounded-full border transition duration-300 flex items-center justify-center gap-2 ${
                saveState === 'saving'
                  ? 'bg-surface-variant text-text-muted border-surface-variant cursor-wait'
                  : saveState === 'saved'
                  ? 'bg-success/15 text-success border-success'
                  : saveState === 'error'
                  ? 'bg-error/15 text-error border-error hover:bg-error/25'
                  : 'bg-gold-accent text-background border-gold-accent hover:bg-gold-accent-hover'
              }`}
            >
              {saveState === 'saving' && (
                <><Loader2 size={15} className="animate-spin" /> Saving…</>
              )}
              {saveState === 'saved' && (
                <span className="flex items-center gap-2 animate-[fadeIn_0.25s_ease]">
                  <Check size={15} strokeWidth={3} /> Saved
                </span>
              )}
              {saveState === 'error' && (
                <><AlertTriangle size={15} /> Retry Save</>
              )}
              {saveState === 'idle' && 'Save Changes'}
              {saveState === 'review' && <><AlertTriangle size={15} /> Review required</>}
            </button>
            <span className={`text-[12px] font-working-title uppercase tracking-wider transition ${
              saveState === 'saved' ? 'text-success' : saveState === 'error' ? 'text-error' : 'text-text-secondary'
            }`}>
              {saveState === 'saving' && 'Saving your changes…'}
              {saveState === 'saved' && 'All changes saved'}
              {saveState === 'error' && "Couldn't save: tap Retry"}
              {saveState === 'idle' && 'Auto-saves as you edit'}
              {saveState === 'review' && 'Saving paused'}
            </span>
          </div>
        </div>

        <UnitSaveFeedback message={feedback} held={reviewRequired} busy={saveState === "saving"} onReload={() => fetchUnits()} />
        <fieldset disabled={reviewRequired || saveState === "saving"} className="min-w-0 border-0 p-0 m-0">
        <DelegationRequests
          propertyId={listing.id}
          units={localUnits}
          onDelegated={() => fetchUnits({ silent: true })}
        />

        {/* Grid Manager */}
        <InventoryGridManager
          units={localUnits}
          onChange={(newUnits) => {localUnitsRef.current = newUnits; setLocalUnits(newUnits);}}
          onAutoSave={handleAutoSave}
          isPro={isPro}
          propertyId={listing.slug || listing.id}
          property={listing}
        />
        </fieldset>

      </div>
    </main>
  );
}

export default function InventoryPage({ params }) {
  return (
    <DashboardProvider>
      <VerifiedWorkspaceBoundary>
        <InventoryInner params={params} />
      </VerifiedWorkspaceBoundary>
    </DashboardProvider>
  );
}
