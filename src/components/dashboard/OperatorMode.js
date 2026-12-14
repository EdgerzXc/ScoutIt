"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Building2, Cog, X, DoorOpen, MessageSquare, Compass, ChevronRight, SlidersHorizontal, Radio, Plus } from "lucide-react";
import { useModalDialog } from "../ui/useModalDialog";
import InventoryGridManager from "./InventoryGridManager";
import BuildingShellAttachModal from "./BuildingShellAttachModal";
import { useDashboard } from "../../context/DashboardContext";
import { registerMobileBackAction } from "@/lib/mobileBackStack";
import InfoTip from "@/components/ui/InfoTip";
import UnitSaveFeedback from "./UnitSaveFeedback";
import {getSession} from "@/lib/authClient";

// Operator's "Operated Spaces" dashboard (SCOUTIT_MASTER_BUILD_SPEC.md §9.2/§9.6):
// a filtered view showing only units delegated to this user, grouped by
// building, never the rest of any building they don't own. Reuses
// InventoryGridManager in its restricted "operator" mode rather than forking
// a second grid component.
export default function OperatorMode() {
  const { currentUser, authedFetch } = useDashboard();
  const [buildings, setBuildings] = useState(null); // null = loading
  const [actionModalOpen, setActionModalOpen] = useState(false);
  const [shellModalOpen, setShellModalOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [savingIds, setSavingIds] = useState(() => new Set());
  const [saveFeedback, setSaveFeedback] = useState({});
  const [loadError, setLoadError] = useState("");
  const [loadedActor, setLoadedActor] = useState(null);
  const savingRef = useRef(new Set());
  const blockedRef = useRef(new Set());
  const saveTimersRef = useRef(new Map());
  const buildingsRef = useRef(buildings);
  const actionModalRef = useRef(null);
  const closeActionModal = useCallback(() => setActionModalOpen(false), []);
  useModalDialog(actionModalRef, { active: actionModalOpen, onClose: closeActionModal });
  useEffect(() => { setMounted(true); }, []);
  useEffect(() => { buildingsRef.current = buildings; }, [buildings]);
  useEffect(() => {
    const timers = saveTimersRef.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  // Mobile Back button undo integration for Operator action modal
  useEffect(() => {
    if (actionModalOpen) {
      return registerMobileBackAction(() => {
        setActionModalOpen(false);
      }, { action: "operator_modal" });
    }
  }, [actionModalOpen]);

  const load = useCallback(async () => {
    if (savingRef.current.size) return;
    const actorId = currentUser?.id;
    try {
      const auth = await getSession();
      if (!actorId || auth.data.session?.user?.id !== actorId) throw new Error("Session changed");
      const res = await authedFetch("/api/dashboard/operator/units");
      const data = await res.json();
      const active = await getSession();
      if (active.data.session?.user?.id !== actorId) return;
      if (res.ok && Array.isArray(data.buildings)) {
        blockedRef.current = new Set(data.buildings.filter(building => building.reviewRequired).map(building => building.propertyId));
        buildingsRef.current = data.buildings;
        setBuildings(data.buildings);
        setLoadedActor(actorId);
        setSaveFeedback({});
        setLoadError("");
      } else {
        console.error("Failed to load operated spaces", data.error);
        setLoadError("Could not confirm your operated inventory. Reload it before making changes.");
        setLoadedActor(actorId);
        setBuildings(prev => prev || []);
      }
    } catch (e) {
      console.error("Failed to load operated spaces", e);
      setLoadError("Could not confirm your operated inventory. Reload it before making changes.");
      setLoadedActor(actorId);
      setBuildings(prev => prev || []);
    }
  }, [authedFetch, currentUser?.id]);

  useEffect(() => {if (loadedActor !== currentUser?.id && !savingIds.size) load();}, [load, loadedActor, currentUser?.id, savingIds.size]);

  // Primary action button listener (Units FAB in Dashboard)
  useEffect(() => {
    const onPrimary = (e) => {
      if (!e?.detail?.mode || e.detail?.mode === "operator") {
        setActionModalOpen(true);
        const el = document.getElementById("operated-buildings-list");
        if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    };
    window.addEventListener("scoutit:primary-action", onPrimary);
    return () => window.removeEventListener("scoutit:primary-action", onPrimary);
  }, []);

  const saveBuildingUnits = useCallback(async (propertyId, units) => {
    if (savingRef.current.has(propertyId) || blockedRef.current.has(propertyId) || loadError) return;
    savingRef.current.add(propertyId);
    setSavingIds(new Set(savingRef.current));
    const actorId = currentUser?.id;
    try {
      const auth = await getSession();
      if (!actorId || auth.data.session?.user?.id !== actorId) throw new Error("Session changed");
      const res = await authedFetch("/api/dashboard/operator/units", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ propertyId, units }),
      });
      const data = await res.json();
      const active = await getSession();
      if (active.data.session?.user?.id !== actorId) throw new Error("Session changed");
      const ok = res.ok && data.success && Array.isArray(data.units);
      const held = !ok || data.reservationPending || data.retryable === false;
      if (held) blockedRef.current.add(propertyId);
      setSaveFeedback(prev => ({...prev, [propertyId]: {held, message: data.warning || (!ok ? data.error || "Could not confirm these changes. Reload saved inventory before another save." : "")}}));
      if (!ok) return;
      // Reconcile this one building's slice with the server's authoritative state.
      setBuildings((prev) =>
        (prev || []).map((b) => (b.propertyId === propertyId ? { ...b, units: data.units } : b))
      );
    } catch (e) {
      console.error("Failed to save operated unit changes", e);
      blockedRef.current.add(propertyId);
      setSaveFeedback(prev => ({...prev, [propertyId]: {held: true, message: "Could not confirm these changes. Reload saved inventory before another save."}}));
    } finally {
      savingRef.current.delete(propertyId);
      setSavingIds(new Set(savingRef.current));
    }
  }, [authedFetch, currentUser?.id, loadError]);

  const scheduleSaveBuildingUnits = useCallback((propertyId, newUnits) => {
    const timers = saveTimersRef.current;
    if (timers.has(propertyId)) clearTimeout(timers.get(propertyId));
    const timer = setTimeout(() => {
      timers.delete(propertyId);
      const latestBuilding = (buildingsRef.current || []).find((b) => b.propertyId === propertyId);
      saveBuildingUnits(propertyId, latestBuilding?.units || newUnits);
    }, 750);
    timers.set(propertyId, timer);
  }, [saveBuildingUnits]);

  const updateBuildingLocal = (propertyId, newUnits) => {
    setBuildings((prev) => {
      const next = (prev || []).map((b) => (b.propertyId === propertyId ? { ...b, units: newUnits } : b));
      buildingsRef.current = next;
      return next;
    });
  };

  if (buildings === null || loadedActor !== currentUser?.id) {
    return (
      <div className="w-full flex flex-col items-center justify-center py-24">
        <h1 className="sr-only">Operated Spaces</h1>
        <span className="text-text-muted font-working-title animate-pulse">Loading operated spaces…</span>
      </div>
    );
  }

  return (
    <div className="w-full flex flex-col gap-6">
      <div className="border-b border-surface-variant pb-6">
        <span className="font-label-caps text-gold-accent tracking-widest uppercase text-xs mb-1 block">
          Command Center
        </span>
        <h1 className="font-headline-editorial text-3xl md:text-5xl text-gradient-gold">Operated Spaces</h1>
        <p className="text-sm text-text-secondary mt-2 max-w-2xl">
          Units delegated to you across every building you operate (commercial, restaurant, retail, flex spaces).
          You can rename units, manage photos, and set availability here; everything else about the building stays with its owner.
        </p>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl bg-surface/50 border border-white/[0.06] backdrop-blur-md">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-gold-accent/10 border border-gold-accent/20 flex items-center justify-center text-gold-accent shrink-0 mt-0.5">
            <Building2 size={20} />
          </div>
          <div>
            <div className="text-sm font-medium text-on-surface">Branch Operations Center</div>
            <div className="text-xs text-text-muted mt-0.5">Inbound tenant inquiries and callback requests route directly to your Deal Room Inbox.</div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setShellModalOpen(true)}
            className="w-full sm:w-auto min-h-11 justify-center px-4 py-2 rounded-lg bg-gold-accent text-background hover:bg-gold-accent-bright text-xs font-mono tracking-wider uppercase font-semibold transition-all flex items-center gap-2 cursor-pointer"
          >
            <Plus size={14} aria-hidden="true" />
            <span>Add Unit in Building</span>
          </button>
          <div className="inline-flex items-center gap-1">
            <Link
              href="/stratosphere?view=radar&role=operator"
              className="min-h-11 justify-center px-4 py-2 rounded-lg bg-gold-accent/10 hover:bg-gold-accent/20 border border-gold-accent/40 text-xs font-mono tracking-wider uppercase text-gold-accent transition-all flex items-center gap-2"
            >
              <Radio size={14} aria-hidden="true" />
              <span>Live Radar</span>
            </Link>
            <InfoTip tipId="signalRadarOwners" label="About Live Radar" />
          </div>
          <Link
            href="/dashboard/inbox"
            className="w-full sm:w-auto min-h-11 justify-center px-4 py-2 rounded-lg bg-white/[0.04] hover:bg-gold-accent hover:text-background border border-white/[0.08] hover:border-gold-accent text-xs font-mono tracking-wider uppercase text-text-primary transition-all flex items-center gap-2"
          >
            <span>Open Operations Inbox →</span>
          </Link>
        </div>
      </div>

      <div id="operated-buildings-list" className="flex flex-col gap-6">
      <UnitSaveFeedback message={loadError} held={false} onReload={load} busy={savingIds.size > 0} />
      {buildings.length === 0 && !loadError ? (
        <div className="bg-surface/40 backdrop-blur-xl border border-white/[0.04] shadow-[inset_0_1px_1px_rgba(var(--text-primary-rgb),0.05)] rounded-2xl p-8 md:p-16 flex flex-col items-center text-center gap-2 relative overflow-hidden transition-all duration-300 mx-auto w-full max-w-xl break-words">
          <div className="absolute top-0 left-1/2 -translate-x-1/2 w-64 h-32 bg-gold-accent/5 rounded-full blur-[60px]" />
          <div className="w-14 h-14 rounded-full bg-surface-alt border border-surface-variant flex items-center justify-center text-gold-accent mb-4 relative z-10 shadow-md">
            <Cog size={28} className="animate-spin-slow" />
          </div>
          <p className="text-on-surface font-working-title text-xl mb-2 relative z-10 tracking-tight">
            No units have been delegated to you yet.
          </p>
          <p className="text-xs text-text-secondary max-w-md relative z-10">
            Find a commercial building or unit you would like to operate, open its property or unit master page, and use{" "}
            <span className="text-gold-accent">Apply to Operate This Space</span> to reach out to the owner or property management, or add a unit inside an unlisted building.
          </p>
          <button
            type="button"
            onClick={() => setShellModalOpen(true)}
            className="mt-5 relative z-10 min-h-11 px-5 py-2.5 rounded-lg bg-gold-accent text-background hover:bg-gold-accent-bright text-xs font-mono tracking-wider uppercase font-semibold inline-flex items-center gap-2 cursor-pointer transition-all"
          >
            <Plus size={14} aria-hidden="true" />
            <span>Add Unit in Building</span>
          </button>
        </div>
      ) : (
        buildings.map((b) => (
          <div key={b.propertyId} className="card-atmosphere hov-card rounded-lg p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-working-title text-lg text-on-surface">{b.propertyTitle || "Untitled Building"}</h2>
              {b.propertySlug && (
                <Link
                  href={`/property/${b.propertySlug}`}
                  className="min-h-11 inline-flex items-center text-xs text-text-secondary hover:text-gold-accent transition"
                >
                  View property page →
                </Link>
              )}
            </div>
            <UnitSaveFeedback
              message={saveFeedback[b.propertyId]?.message || (b.reviewRequired ? "This inventory needs staff review before another save." : "")}
              held={Boolean(saveFeedback[b.propertyId]?.held || b.reviewRequired)}
              onReload={load} busy={savingIds.size > 0}
            />
            <fieldset disabled={Boolean(loadError || savingIds.has(b.propertyId) || b.reviewRequired || saveFeedback[b.propertyId]?.held)} className="min-w-0 border-0 p-0 m-0">
            <InventoryGridManager
              mode="operator"
              isPro={true}
              propertyId={b.propertyId}
              property={{ id: b.propertyId, title: b.propertyTitle, slug: b.propertySlug }}
              units={b.units}
              onChange={(newUnits) => updateBuildingLocal(b.propertyId, newUnits)}
              onAutoSave={(newUnits) => scheduleSaveBuildingUnits(b.propertyId, newUnits)}
            />
            </fieldset>
          </div>
        ))
      )}
      </div>

      {/* Operator Quick Actions Modal (Triggered by mobile "Units" FAB) */}
      {actionModalOpen && mounted && createPortal(
        <div
          className="fixed inset-0 z-[1100] backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4 motion-safe:animate-[fadeIn_0.2s_ease-out]"
          style={{ backgroundColor: "var(--modal-scrim)" }}
          onClick={(e) => { if (e.target === e.currentTarget) closeActionModal(); }}
        >
          <div
            ref={actionModalRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="operator-modal-title"
            className="w-full sm:max-w-md bg-surface border border-surface-variant rounded-t-2xl sm:rounded-2xl p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pb-6 shadow-2xl relative motion-safe:animate-[slideUp_0.25s_ease-out] flex flex-col gap-4 max-h-[90dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between pb-3 border-b border-surface-variant">
              <div>
                <span className="font-mono text-xs uppercase tracking-widest text-gold-accent font-semibold block mb-0.5">
                  Operations Menu
                </span>
                <h3 id="operator-modal-title" className="font-headline-editorial text-xl text-on-surface">
                  Unit & Space Operations
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setActionModalOpen(false)}
                className="w-10 h-10 min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center text-text-secondary hover:text-on-surface hover:bg-surface-alt transition active:scale-95 touch-manipulation"
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex flex-col gap-2.5 pt-1">
              <Link
                href="/property?type=commercial"
                onClick={() => setActionModalOpen(false)}
                className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-gold-accent/40 bg-gold-accent/10 hover:bg-gold-accent/20 transition-all text-left group min-h-[56px] active:scale-[0.99] touch-manipulation"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-gold-accent text-background flex items-center justify-center shrink-0 font-bold">
                    <Compass size={18} />
                  </div>
                  <div className="min-w-0">
                    <div className="font-working-title text-sm text-gold-bright font-semibold group-hover:underline">
                      Find Spaces to Operate
                    </div>
                    <div className="text-xs text-text-secondary truncate">
                      Browse commercial buildings & apply for unit delegation
                    </div>
                  </div>
                </div>
                <ChevronRight size={16} className="text-gold-accent shrink-0 group-hover:translate-x-0.5 transition-transform" />
              </Link>

              <Link
                href="/dashboard/inbox"
                onClick={() => setActionModalOpen(false)}
                className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-surface-variant/80 bg-surface-alt/40 hover:border-gold-accent/40 hover:bg-surface-alt transition-all text-left group min-h-[56px] active:scale-[0.99] touch-manipulation"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-surface border border-surface-variant flex items-center justify-center text-gold-accent shrink-0">
                    <MessageSquare size={18} />
                  </div>
                  <div className="min-w-0">
                    <div className="font-working-title text-sm text-on-surface font-semibold group-hover:text-gold-accent transition-colors">
                      Deal Room Inbox
                    </div>
                    <div className="text-xs text-text-secondary truncate">
                      Manage prospective tenant chats & tour requests
                    </div>
                  </div>
                </div>
                <ChevronRight size={16} className="text-text-muted shrink-0 group-hover:translate-x-0.5 transition-transform" />
              </Link>

              <Link
                href="/dashboard/open-gate"
                onClick={() => setActionModalOpen(false)}
                className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-surface-variant/80 bg-surface-alt/40 hover:border-gold-accent/40 hover:bg-surface-alt transition-all text-left group min-h-[56px] active:scale-[0.99] touch-manipulation"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-surface border border-surface-variant flex items-center justify-center text-gold-accent shrink-0">
                    <DoorOpen size={18} />
                  </div>
                  <div className="min-w-0">
                    <div className="font-working-title text-sm text-on-surface font-semibold group-hover:text-gold-accent transition-colors">
                      Open Gate
                    </div>
                    <div className="text-xs text-text-secondary truncate">
                      Toggle free inbound tenant contacts on delegated units
                    </div>
                  </div>
                </div>
                <ChevronRight size={16} className="text-text-muted shrink-0 group-hover:translate-x-0.5 transition-transform" />
              </Link>

              <button
                type="button"
                onClick={() => {
                  setActionModalOpen(false);
                  const el = document.getElementById("operated-buildings-list");
                  if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
                }}
                className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-surface-variant/80 bg-surface-alt/40 hover:border-gold-accent/40 hover:bg-surface-alt transition-all text-left group min-h-[56px] active:scale-[0.99] touch-manipulation"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-surface border border-surface-variant flex items-center justify-center text-gold-accent shrink-0">
                    <SlidersHorizontal size={18} />
                  </div>
                  <div className="min-w-0">
                    <div className="font-working-title text-sm text-on-surface font-semibold group-hover:text-gold-accent transition-colors">
                      Unit Inventory & Pricing
                    </div>
                    <div className="text-xs text-text-secondary truncate">
                      Scroll to building inventory manager
                    </div>
                  </div>
                </div>
                <ChevronRight size={16} className="text-text-muted shrink-0 group-hover:translate-x-0.5 transition-transform" />
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      <BuildingShellAttachModal
        isOpen={shellModalOpen}
        onClose={() => setShellModalOpen(false)}
        onAttached={() => load()}
      />
    </div>
  );
}

