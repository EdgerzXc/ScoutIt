"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Building2,
  Briefcase,
  Search,
  ArrowUpRight,
  ArrowRight,
  Coins,
  Radio,
  Cog,
  Camera,
} from "lucide-react";
import InfoTip from "@/components/ui/InfoTip";
import { useDashboard } from "../../context/DashboardContext";
import { getUniversalWalletOverview } from "../../lib/connectsWallet";
import { normalizeDashboardModes } from "../../lib/dashboardModes";
import { loadDeals } from "../../lib/deals/dealsClient";
import { bucketOfDeal, isDeletedDeal } from "../../lib/deals/dealStatus";
import { normalizeLifecycleState, isPermanentlyRemoved, isStaffSuspended } from "../../lib/propertyLifecycle";

function inventoryLifecycle(listing) {
  const property = { pipeline_status: listing.pipelineStatus, lifecycle_state: listing.lifecycleState };
  if (isPermanentlyRemoved(property)) return "permanently_removed";
  if (isStaffSuspended(property)) return "staff_suspended";
  return normalizeLifecycleState(property);
}

function resolveDealLensBadge(myRole) {
  const r = String(myRole || "owner").trim().toLowerCase();
  if (r === "photographer") return { label: "FOR YOUR PHOTOGRAPHER LENS", filterKey: "provider" };
  if (r === "designer") return { label: "FOR YOUR DESIGNER LENS", filterKey: "provider" };
  if (r === "researcher") return { label: "FOR YOUR RESEARCHER LENS", filterKey: "provider" };
  if (r === "provider") return { label: "FOR YOUR CREATOR LENS", filterKey: "provider" };
  if (r === "operator") return { label: "FOR YOUR OPERATOR LENS", filterKey: "operator" };
  if (r === "broker" || r === "salesperson") return { label: "FOR YOUR BROKER LENS", filterKey: "broker" };
  if (r === "buyer" || r === "seeker") return { label: "YOUR SEEKER INQUIRY", filterKey: "buyer" };
  return { label: "FOR YOUR OWNER LENS", filterKey: "owner" };
}

const FILTER_PILLS = [
  { id: "all", label: "All Lenses" },
  { id: "owner", label: "Owner" },
  { id: "broker", label: "Broker" },
  { id: "operator", label: "Operator" },
  { id: "provider", label: "Creator" },
  { id: "buyer", label: "Seeker" },
];

export default function UnifiedOverviewMode({ onSelectLens, heldRoles = [] }) {
  const dashboard = useDashboard();
  const listings = dashboard?.listings || [];
  const savedIds = dashboard?.savedIds || [];
  const catalogue = dashboard?.catalogue || [];
  const currentUser = dashboard?.currentUser || null;
  const isInventoryLoading = Boolean(dashboard?.isInventoryLoading);
  const inventoryError = Boolean(dashboard?.inventoryError);
  const connects = dashboard?.connects;
  const walletBreakdown = dashboard?.walletBreakdown;

  const [deals, setDeals] = useState([]);
  const [dealsLoading, setDealsLoading] = useState(true);
  const [dealsError, setDealsError] = useState(false);
  const [dealLensFilter, setDealLensFilter] = useState("all");
  const currentUserId = currentUser?.id || null;
  const readVersionRef = useRef(0);

  const fetchUnifiedDeals = useCallback(async () => {
    const version = ++readVersionRef.current;
    setDealsLoading(true);
    setDealsError(false);
    try {
      const rows = await loadDeals({ mockUserId: currentUserId });
      if (version !== readVersionRef.current) return;
      setDeals(Array.isArray(rows) ? rows.filter((d) => !isDeletedDeal(d?.status)) : []);
    } catch {
      if (version !== readVersionRef.current) return;
      setDeals([]);
      setDealsError(true);
    } finally {
      if (version === readVersionRef.current) {
        setDealsLoading(false);
      }
    }
  }, [currentUserId]);

  useEffect(() => {
    fetchUnifiedDeals();
    return () => {
      readVersionRef.current += 1;
    };
  }, [fetchUnifiedDeals]);

  const safeListings = Array.isArray(listings) ? listings : [];
  const safeSavedIds = Array.isArray(savedIds) ? savedIds : [];
  const safeCatalogue = Array.isArray(catalogue) ? catalogue : [];
  const safeDeals = Array.isArray(deals) ? deals : [];

  const heldModes = normalizeDashboardModes(heldRoles);
  const normalizedRawHeld = (Array.isArray(heldRoles) ? heldRoles : [])
    .map((r) => String(r || "").trim().toLowerCase())
    .filter(Boolean);
  const firstHeldCreatorRole =
    ["photographer", "designer", "researcher"].find((r) => normalizedRawHeld.includes(r)) || "photographer";

  const visibleFilterPills = FILTER_PILLS.filter(
    (pill) => pill.id === "all" || heldModes.includes(pill.id)
  );
  const activeLensFilter =
    dealLensFilter === "all" || heldModes.includes(dealLensFilter) ? dealLensFilter : "all";

  const inventoryStates = safeListings
    .filter((item) => currentUser?.id && item?.ownerId === currentUser.id)
    .map(inventoryLifecycle)
    .filter((state) => state !== "permanently_removed");
  const liveCount = inventoryStates.filter((state) => state === "live").length;
  const draftCount = inventoryStates.filter((state) => state === "draft" || state === "pdf_verification").length;
  const otherCount = inventoryStates.length - liveCount - draftCount;

  const brokerDeals = safeDeals.filter((d) => {
    const role = String(d?.myRole || "").trim().toLowerCase();
    return role === "broker" || role === "salesperson";
  });
  const activeBrokerDeals = brokerDeals.filter((d) => bucketOfDeal(d) !== "closed");
  const operatorDeals = safeDeals.filter((d) => String(d?.myRole || "").trim().toLowerCase() === "operator");
  const creatorDeals = safeDeals.filter((d) =>
    ["provider", "photographer", "designer", "researcher"].includes(String(d?.myRole || "").trim().toLowerCase())
  );

  const savedSpaces = safeCatalogue.filter((item) => safeSavedIds.includes(item?.id));
  const tier = String(currentUser?.subscription_tier || currentUser?.tier || "starry").toLowerCase();
  const walletOverview = getUniversalWalletOverview(heldRoles, tier) || {
    purchased: 0,
    earned: 0,
    totalGranted: 0,
    universalTotal: 0,
    roleBuckets: [],
  };

  const displayConnects = typeof connects === "number" ? connects : (walletOverview.universalTotal ?? 0);
  const displayGranted =
    typeof walletBreakdown?.granted === "number" ? walletBreakdown.granted : (walletOverview.totalGranted || 0);
  const displayUniversal =
    typeof walletBreakdown?.purchased === "number" || typeof walletBreakdown?.reward === "number"
      ? (walletBreakdown?.purchased || 0) + (walletBreakdown?.reward || 0)
      : (walletOverview.purchased || 0) + (walletOverview.earned || 0);

  const filteredDeals = safeDeals.filter((deal) => {
    if (activeLensFilter === "all") return true;
    const meta = resolveDealLensBadge(deal?.myRole);
    return meta.filterKey === activeLensFilter;
  });

  const waitingCount = safeDeals.filter((d) => bucketOfDeal(d) === "waiting").length;
  const activeDealCount = safeDeals.filter((d) => bucketOfDeal(d) === "active").length;
  const dealCountDisplay = dealsLoading || dealsError ? "—" : activeDealCount + waitingCount;

  return (
    <section aria-label="Unified workspace overview" className="space-y-6">
      <div className="rounded-2xl border border-surface-variant bg-surface/90 p-5 md:p-6 shadow-[0_12px_32px_rgba(0,0,0,0.35)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-headline-editorial text-2xl md:text-3xl text-on-surface">All workspaces</h1>
          <div className="inline-flex items-center gap-1.5 shrink-0 self-start md:self-center">
            <Link
              href="/stratosphere?view=radar"
              className="min-h-11 inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-gold-accent/40 bg-gold-accent/10 hover:bg-gold-accent/20 text-gold-accent font-mono text-xs uppercase tracking-wider transition"
            >
              <Radio size={14} aria-hidden="true" />
              <span>Live Radar</span>
            </Link>
            <InfoTip tipId="stratosphereWorkspace" label="About Live Radar" />
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t border-surface-variant pt-3">
          <span className="inline-flex items-center gap-1.5 font-mono text-xs uppercase text-gold-accent">
            <Coins size={15} aria-hidden="true" /> Connects
          </span>
          <strong className="font-mono text-lg text-gold-bright tabular-nums">{displayConnects}</strong>
          <span className="font-mono text-xs text-text-secondary">
            {displayUniversal} universal · {displayGranted} monthly
          </span>
        </div>
      </div>

      {/* Embedded Master CRM & Cross-Lens Deal Feed */}
      <div className="rounded-2xl border border-surface-variant bg-surface/90 p-5 md:p-6 shadow-[0_12px_32px_rgba(0,0,0,0.35)]">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 pb-4 border-b border-surface-variant">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-working-title text-lg md:text-xl font-semibold text-on-surface">
              Inquiries, pitches &amp; bookings ({dealCountDisplay})
            </h2>
            {!dealsLoading && !dealsError && waitingCount > 0 && (
              <span className="px-2 py-0.5 rounded bg-gold-accent/20 border border-gold-accent/40 font-mono text-xs font-bold text-gold-bright">
                {waitingCount} WAITING
              </span>
            )}
          </div>

          {/* 1-Tap Lens Filter Pills for the Master CRM Feed */}
          <div
            role="group"
            aria-label="Filter unified deals by lens"
            className="flex items-center gap-1 overflow-x-auto no-scrollbar"
          >
            {visibleFilterPills.map((pill) => {
              const active = activeLensFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setDealLensFilter(pill.id)}
                  aria-pressed={active}
                  className={`min-h-11 px-3 py-1.5 rounded-lg font-mono text-xs uppercase tracking-wider shrink-0 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-accent ${
                    active
                      ? "bg-gold-accent text-background font-bold"
                      : "bg-surface-alt text-text-secondary hover:text-on-surface border border-surface-variant"
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-4">
          {dealsLoading ? (
            <div className="space-y-2.5" aria-busy="true">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-16 rounded-xl bg-surface-alt/60 border border-surface-variant animate-pulse" />
              ))}
            </div>
          ) : dealsError ? (
            <div
              role="alert"
              className="rounded-xl border border-error/40 bg-error/10 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div>
                <p className="font-working-title text-sm font-semibold text-on-surface">
                  Could not load your unified deal feed
                </p>
                <p className="text-xs text-text-secondary mt-0.5">
                  Your inquiries and bookings are safe. Retry to sync the latest status.
                </p>
              </div>
              <button
                type="button"
                onClick={fetchUnifiedDeals}
                className="min-h-11 px-4 py-2 rounded-xl border border-gold-accent/40 bg-gold-accent text-background font-mono text-xs font-bold uppercase tracking-wider hover:opacity-95 transition shrink-0"
              >
                Retry
              </button>
            </div>
          ) : filteredDeals.length === 0 ? (
            <div className="rounded-xl border border-dashed border-surface-variant bg-surface-alt/30 p-6 text-center">
              <p className="font-working-title text-sm text-on-surface font-semibold">
                No deals in this lens filter yet
              </p>
              <p className="text-xs text-text-secondary mt-1 max-w-md mx-auto">
                New inquiries, broker pitches, and bookings appear here automatically.
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <Link
                  href="/dashboard/crm"
                  className="min-h-11 px-4 py-2 rounded-xl border border-gold-accent/40 bg-gold-accent/15 hover:bg-gold-accent/25 text-gold-bright font-mono text-xs uppercase tracking-wider inline-flex items-center gap-1.5 transition"
                >
                  <span>Open CRM Pipeline</span>
                  <ArrowUpRight size={14} aria-hidden="true" />
                </Link>
                <Link
                  href="/settings#open-gate"
                  className="min-h-11 px-4 py-2 rounded-xl border border-surface-variant bg-surface-alt hover:border-gold-accent/40 text-on-surface font-mono text-xs uppercase tracking-wider inline-flex items-center gap-1.5 transition"
                >
                  <span>Open Gate in Settings</span>
                  <ArrowUpRight size={14} aria-hidden="true" />
                </Link>
              </div>
            </div>
          ) : (
            <div className="divide-y divide-surface-variant/60">
              {filteredDeals.slice(0, 6).map((deal) => {
                const lensMeta = resolveDealLensBadge(deal.myRole);
                const bucket = bucketOfDeal(deal);
                const statusLabel =
                  bucket === "waiting"
                    ? "WAITING GATE"
                    : bucket === "active"
                      ? "ACTIVE DEAL ROOM"
                      : "CLOSED";
                return (
                  <div
                    key={deal.id}
                    className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-gold-accent/15 border border-gold-accent/35 font-mono text-xs font-semibold uppercase tracking-wider text-gold-accent">
                          {deal.intentBadge || lensMeta.label}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-surface-alt border border-surface-variant font-mono text-xs uppercase tracking-wider text-text-secondary">
                          {statusLabel}
                        </span>
                        {deal.open_gate_inbound && (
                          <span className="px-2 py-0.5 rounded bg-gold-accent/10 border border-gold-accent/30 font-mono text-xs uppercase tracking-wider text-gold-bright">
                            OPEN GATE
                          </span>
                        )}
                      </div>
                      <div className="font-working-title text-base font-semibold text-on-surface truncate">
                        {deal.propertyTitle || "Untitled Space Inquiry"}
                      </div>
                      {deal.intentSummary && (
                        <div className="text-xs font-semibold text-gold-accent/90 truncate">
                          {deal.intentSummary}
                        </div>
                      )}
                      <div className="text-xs text-text-secondary truncate">
                        Counterparty: <span className="text-on-surface">{deal.otherParty || deal.otherPartyRole || "Verified Party"}</span>
                        {deal.lastMessage ? ` · "${deal.lastMessage}"` : ""}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Link
                        href={`/dashboard/inbox?dealId=${encodeURIComponent(deal.id)}`}
                        className="min-h-11 px-3.5 py-2 rounded-xl bg-surface-alt hover:bg-gold-accent hover:text-background border border-surface-variant hover:border-gold-accent font-mono text-xs font-semibold uppercase tracking-wider text-on-surface inline-flex items-center gap-1.5 transition"
                      >
                        <span>Open Thread</span>
                        <ArrowRight size={13} aria-hidden="true" />
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        {heldModes.includes("owner") && (
          <button
            type="button"
            onClick={() => onSelectLens?.("owner")}
            className="min-h-[104px] text-left rounded-xl border border-surface-variant bg-surface-alt/60 hover:border-gold-accent/40 p-3.5 transition group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-accent"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs uppercase tracking-wider text-text-secondary">Owner Inventory</span>
              <Building2 size={15} className="text-gold-accent" aria-hidden="true" />
            </div>
            <div className="font-mono text-2xl font-bold text-on-surface tabular-nums mt-1">
              {isInventoryLoading || inventoryError ? "—" : inventoryStates.length}
            </div>
            <div className="font-mono text-xs text-gold-accent mt-1 group-hover:underline">
              {isInventoryLoading ? "Loading inventory" : inventoryError ? "Inventory unavailable →" :
                `${liveCount} live · ${draftCount} draft${otherCount ? ` · ${otherCount} other` : ""} →`}
            </div>
          </button>
        )}

        {heldModes.includes("broker") && (
          <button
            type="button"
            onClick={() => onSelectLens?.("broker")}
            className="min-h-[104px] text-left rounded-xl border border-surface-variant bg-surface-alt/60 hover:border-gold-accent/40 p-3.5 transition group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-accent"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs uppercase tracking-wider text-text-secondary">Broker Pipeline</span>
              <Briefcase size={15} className="text-gold-accent" aria-hidden="true" />
            </div>
            <div className="font-mono text-2xl font-bold text-on-surface tabular-nums mt-1">
              {dealsLoading || dealsError ? "—" : activeBrokerDeals.length}
            </div>
            <div className="font-mono text-xs text-gold-accent mt-1 group-hover:underline">
              {dealsLoading ? "Loading pipeline" : dealsError ? "Pipeline unavailable →" : `${brokerDeals.length} total mandates →`}
            </div>
          </button>
        )}

        {heldModes.includes("buyer") && (
          <button
            type="button"
            onClick={() => onSelectLens?.("buyer")}
            className="min-h-[104px] text-left rounded-xl border border-surface-variant bg-surface-alt/60 hover:border-gold-accent/40 p-3.5 transition group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-accent"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs uppercase tracking-wider text-text-secondary">Seeker Board</span>
              <Search size={15} className="text-gold-accent" aria-hidden="true" />
            </div>
            <div className="font-mono text-2xl font-bold text-on-surface tabular-nums mt-1">
              {safeSavedIds.length}
            </div>
            <div className="font-mono text-xs text-gold-accent mt-1 group-hover:underline">
              {savedSpaces.length} matched in catalogue →
            </div>
          </button>
        )}

        {heldModes.includes("operator") && (
          <button
            type="button"
            onClick={() => onSelectLens?.("operator")}
            className="min-h-[104px] text-left rounded-xl border border-surface-variant bg-surface-alt/60 hover:border-gold-accent/40 p-3.5 transition group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-accent"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs uppercase tracking-wider text-text-secondary">Operator Units</span>
              <Cog size={15} className="text-gold-accent" aria-hidden="true" />
            </div>
            <div className="font-mono text-2xl font-bold text-on-surface tabular-nums mt-1">
              {dealsLoading || dealsError ? "—" : operatorDeals.length}
            </div>
            <div className="font-mono text-xs text-gold-accent mt-1 group-hover:underline">
              {dealsLoading ? "Loading units" : dealsError ? "Units unavailable →" : "Manage unit operations →"}
            </div>
          </button>
        )}

        {heldModes.includes("provider") && (
          <button
            type="button"
            onClick={() => onSelectLens?.(firstHeldCreatorRole)}
            className="min-h-[104px] text-left rounded-xl border border-surface-variant bg-surface-alt/60 hover:border-gold-accent/40 p-3.5 transition group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-accent"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs uppercase tracking-wider text-text-secondary">Creator Studio</span>
              <Camera size={15} className="text-gold-accent" aria-hidden="true" />
            </div>
            <div className="font-mono text-2xl font-bold text-on-surface tabular-nums mt-1">
              {dealsLoading || dealsError ? "—" : creatorDeals.length}
            </div>
            <div className="font-mono text-xs text-gold-accent mt-1 group-hover:underline">
              {dealsLoading ? "Loading briefs" : dealsError ? "Briefs unavailable →" : "Open creator lens →"}
            </div>
          </button>
        )}
      </div>
    </section>
  );
}
