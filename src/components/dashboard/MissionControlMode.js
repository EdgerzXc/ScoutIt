"use client";

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import Link from "next/link";
import { 
  LayoutDashboard, Building2, Users, ClipboardList, 
  UsersRound, Box, BadgeDollarSign, LineChart, 
  Bot, Settings, AlertTriangle, ArrowRight, Activity,
  CalendarDays, HardHat, Warehouse, BellRing, MessageSquareQuote
} from "lucide-react";
import { useDashboard } from "../../context/DashboardContext";
import { computeListingStrength } from "../../lib/listingStrength";
import GlassPanel from "../ui/GlassPanel";
import TeamManagementPanel from "./panels/TeamManagementPanel";
import ProjectManagementPanel from "./panels/ProjectManagementPanel";
import TaskRail from "./crm/TaskRail";
import InventoryGridManager from "./InventoryGridManager";
import DelegationRequests from "./DelegationRequests";
import FAQReviewQueue from "./panels/FAQReviewQueue";
import PropertySectionEditor from "./PropertySectionEditor";
import { categoryKeyFor } from "../../lib/propertyFieldRegistry";

// ENTERPRISE CONSOLE (customer-facing, future paid tier)
//
// ⚠️ NAMING — do not reintroduce "Mission Control" here. That name belongs to
// exactly ONE thing: the separate staff console in `mission-control/`, which
// deploys to its own site and is where STAFF work. This component is the
// ENTERPRISE surface: a customer's own portfolio, in the main app.
//
// Both were called "Mission Control" until 2026-07-30, and the collision cost
// real time — a handoff sent someone to "Mission Control → Portfolio" looking
// for the property editor, which is here, while the staff console (the app they
// opened) has no Portfolio page at all. See NEW_IDEAS_TO_CLAUDE_CODE B7.
//
// ⚠️ DEV-TOOLBOX PREVIEW ONLY. Real Enterprise account isolation
// needs a real `organizations` table + enforced RLS. This
// component fakes "your company's portfolio" as "properties you happen to own".

const STATUS_STYLES = {
  approved: { label: "Approved", textClass: "text-success", bgClass: "bg-success" },
  pending: { label: "Pending", textClass: "text-gold-accent", bgClass: "bg-gold-accent" },
  draft: { label: "Draft", textClass: "text-text-secondary", bgClass: "bg-surface-variant" },
  ai_drafting: { label: "Team Queue", textClass: "text-tertiary", bgClass: "bg-tertiary" },
};

function statusStyle(status) {
  return STATUS_STYLES[status] || { label: status || "Unknown", textClass: "text-text-muted", bgClass: "bg-surface-variant" };
}

// Shared by the desktop sidebar and the mobile tab bar so the two nav
// surfaces can't drift out of sync.
const NAV_ITEMS = [
  { id: "dashboard", icon: LayoutDashboard, label: "Dashboard" },
  { id: "portfolio", icon: Building2, label: "Portfolio" },
  { id: "crm", icon: Users, label: "CRM" },
  { id: "faqs", icon: MessageSquareQuote, label: "Q&A Review", mobileLabel: "Q&A" },
  { id: "projects", icon: ClipboardList, label: "Projects" },
  { id: "team", icon: UsersRound, label: "Team" },
  { id: "inventory", icon: Box, label: "Inventory" },
  { id: "finance", icon: BadgeDollarSign, label: "Finance" },
  { id: "analytics", icon: LineChart, label: "Analytics" },
  { id: "ai", icon: Bot, label: "AI Center" },
  { id: "administration", icon: Settings, label: "Administration", mobileLabel: "Admin" },
];

// Editor for the selected Portfolio listing.
//
// The `listings` objects from DashboardContext are summaries — they carry no
// `details`, so the full record is fetched on expand rather than up front. That
// keeps the Portfolio table cheap for a 200-listing portfolio: one request per
// row the staff member actually opens, not 200 on mount.
//
// Module-scoped for the same reason as NavButton below.
function SectionEditorPanel({ listing, fallbackProperty, onClose }) {
  const [state, setState] = useState({ loading: true });
  const panel = useRef(null);

  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: "start" });
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { getSession } = await import("@/lib/authClient");
        const { data: { session } } = await getSession();
        const token = session?.access_token;
        if (!token) {
          if (!cancelled) setState({ error: "Your session expired. Sign in again to edit." });
          return;
        }
        const res = await fetch(`/api/admin/property?id=${encodeURIComponent(listing.id)}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const json = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (res.status === 403 && fallbackProperty) {
          setState({
            property: {
              ...fallbackProperty,
              space_category: fallbackProperty.space_category ?? fallbackProperty.spaceCategory,
            },
            token,
            useOwnerEndpoint: true,
          });
          return;
        }
        if (!res.ok) {
          setState({ error: json.error || "Could not load this property." });
          return;
        }
        setState({ property: json.property, token, useOwnerEndpoint: false });
      } catch (err) {
        if (!cancelled) setState({ error: err.message || "Could not load this property." });
      }
    })();
    // Guard against a staff member collapsing the row mid-request.
    return () => { cancelled = true; };
  }, [listing.id, fallbackProperty]);

  return (
    <section ref={panel} tabIndex={-1} aria-label={`Edit ${listing.title}`} className="min-w-0 scroll-mt-24 rounded-2xl border border-white/[0.04] bg-surface/40 p-4 mt-4">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <span className="min-w-0 break-words text-[12px] font-mono uppercase tracking-widest text-gold-accent">
            Editing · {listing.title}
          </span>
          <button onClick={onClose} className="min-h-11 px-2 text-text-secondary hover:text-white text-xs">
            Close
          </button>
        </div>

        {state.loading && !state.property && !state.error && (
          <p className="text-text-secondary text-xs">Loading…</p>
        )}
        {state.error && <p className="text-red-400 text-xs">{state.error}</p>}
        {state.property && (
          <PropertySectionEditor
            property={state.property}
            // null category => shared fields only, rather than guessing wrong
            // and hiding the fields that actually apply.
            category={categoryKeyFor(state.property.space_category ?? state.property.spaceCategory)}
            isStaff={!state.useOwnerEndpoint}
            authToken={state.token}
            onUpdated={(next) => next && setState((prev) => ({ ...prev, property: next }))}
            onSaveSection={
              state.useOwnerEndpoint
                ? async (_sectionName, payload, prop) => {
                    const { getSession } = await import("@/lib/authClient");
                    const { data: { session } } = await getSession();
                    const currentToken = session?.access_token || state.token;
                    const res = await fetch("/api/dashboard/update", {
                      method: "POST",
                      headers: {
                        "Content-Type": "application/json",
                        ...(currentToken ? { Authorization: `Bearer ${currentToken}` } : {}),
                      },
                      body: JSON.stringify({
                        submissionId: prop.id,
                        data: { details: payload },
                      }),
                    });
                    const data = await res.json().catch(() => ({}));
                    if (!res.ok) {
                      throw new Error(data.error || data.warning || "Could not save section.");
                    }
                    return {
                      property: {
                        ...prop,
                        details: { ...(prop.details || {}), ...payload },
                      },
                      warning: data.warning,
                    };
                  }
                : undefined
            }
          />
        )}
    </section>
  );
}

// Module-scoped (not defined inside MissionControlMode) so it isn't recreated
// on every render — a component redeclared each render loses React's identity
// tracking and resets its own state/memoization on every parent re-render.
function NavButton({ id, icon: Icon, label, activeTab, onSelect, badge = 0 }) {
  const isActive = activeTab === id;
  return (
    <button
      onClick={() => onSelect(id)}
      className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition duration-300 text-left w-full relative overflow-hidden group ${
        isActive
          ? 'text-gold-accent bg-gold-accent/5'
          : 'text-text-secondary hover:text-white hover:bg-white/5'
      }`}
    >
      {isActive && (
        <div className="absolute left-0 top-0 bottom-0 w-0.5 bg-gold-accent shadow-[0_0_8px_rgba(var(--accent-rgb),0.8)]" />
      )}
      <Icon size={18} className={`transition-transform duration-300 ${isActive ? 'scale-110 drop-shadow-[0_0_5px_rgba(var(--accent-rgb),0.5)]' : 'group-hover:scale-110 opacity-70 group-hover:opacity-100'}`} />
      <span className={`font-mono uppercase tracking-wider text-[12px] ${isActive ? 'font-bold' : 'font-medium'}`}>{label}</span>
      {badge > 0 && (
        <span className="ml-auto shrink-0 min-w-[18px] h-[18px] px-1.5 rounded-full bg-gold-accent text-[12px] font-mono font-bold text-black flex items-center justify-center">
          {badge > 99 ? "99+" : badge}
        </span>
      )}
    </button>
  );
}

export default function MissionControlMode() {
  const { listings, pitches, connects, currentUser, addToast, closeListing, inventoryStats, refetchInventory, isLoading } = useDashboard();
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [isDeleting, setIsDeleting] = useState(false);
  const [confirmMassDelete, setConfirmMassDelete] = useState(false);
  const [confirmDeleteRowId, setConfirmDeleteRowId] = useState(null);
  const [activeTab, setActiveTab] = useState("dashboard");
  // Which Portfolio row has its section editor expanded. Only one at a time —
  // two open editors on the same property could hold conflicting drafts and
  // whichever saved last would silently win.
  const [editingId, setEditingId] = useState(null);
  // Surfaced by <FAQReviewQueue /> so the nav can badge unreviewed answers.
  // Also fetched once on mount with countOnly=1 — otherwise the badge would
  // only appear AFTER opening the tab, which defeats the point of a badge.
  const [faqPending, setFaqPending] = useState(0);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { getSession } = await import("@/lib/authClient");
        const { data: { session } } = await getSession();
        if (!session?.access_token) return;
        const res = await fetch("/api/faqs/review?countOnly=1", {
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        const json = await res.json();
        if (alive && json?.success) setFaqPending(json.pendingCount || 0);
      } catch {
        /* badge is decorative — never surface a failure here */
      }
    })();
    return () => { alive = false; };
  }, []);
  const [adminActiveTab, setAdminActiveTab] = useState('Organization Profile');
  const [orgName, setOrgName] = useState("");
  const [orgDomain, setOrgDomain] = useState("");

  const [isEnterprise, setIsEnterprise] = useState(false);
  const [activeEstateId, setActiveEstateId] = useState(null);
  const [enterpriseUnits, setEnterpriseUnits] = useState([]);

  const isEnterpriseAuthorized = Boolean(
    currentUser &&
      (currentUser?.subscription_tier === "universe" ||
        currentUser?.tier === "universe" ||
        (Array.isArray(currentUser?.active_roles) &&
          currentUser.active_roles.some((r) =>
            ["mc_enterprise", "enterprise", "admin", "staff"].includes(String(r).toLowerCase())
          )))
  );

  useEffect(() => {
    if (isEnterpriseAuthorized) {
      setIsEnterprise(true);
    }
  }, [isEnterpriseAuthorized]);

  useEffect(() => {
    if (currentUser?.user_metadata?.full_name) {
      setOrgName(currentUser.user_metadata.full_name);
    }
  }, [currentUser]);


  // Hard-scoped to only the Enterprise's own properties
  const scoped = useMemo(
    () => listings.filter((l) => l.ownerId === currentUser?.id),
    [listings, currentUser?.id]
  );
  const scopedPitches = useMemo(
    () => (pitches || []).filter((p) => p.isCurrentUserOwner),
    [pitches]
  );
  const inventoryMap = useMemo(
    () => new Map(scoped.map((item) => [item.id, item])),
    [scoped]
  );

  // Sync active estate when scoped changes
  useEffect(() => {
    if (scoped.length > 0 && (!activeEstateId || !scoped.some((s) => s.id === activeEstateId))) {
      setActiveEstateId(scoped[0].id);
    }
  }, [scoped, activeEstateId]);

  const activeEstate = useMemo(
    () => scoped.find((s) => s.id === activeEstateId) || null,
    [scoped, activeEstateId]
  );

  const loadEnterpriseUnits = useCallback(async () => {
    if (!activeEstateId) {
      setEnterpriseUnits([]);
      return;
    }
    const fallbackUnits = activeEstate?.details?.units || activeEstate?.units || [];
    try {
      const { getSession } = await import("@/lib/authClient");
      const { data: { session } } = await getSession();
      const token = session?.access_token;
      if (!token) {
        setEnterpriseUnits(fallbackUnits);
        return;
      }
      const res = await fetch(`/api/dashboard/units?propertyId=${encodeURIComponent(activeEstateId)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.units)) {
        setEnterpriseUnits(data.units);
      } else {
        setEnterpriseUnits(fallbackUnits);
      }
    } catch {
      setEnterpriseUnits(fallbackUnits);
    }
  }, [activeEstateId, activeEstate]);

  useEffect(() => {
    loadEnterpriseUnits();
  }, [loadEnterpriseUnits]);

  const handleUnitsAutoSave = useCallback(async (updatedUnits) => {
    if (!activeEstateId) return;
    try {
      const { getSession } = await import("@/lib/authClient");
      const { data: { session } } = await getSession();
      const token = session?.access_token;
      if (!token) return;
      const res = await fetch("/api/dashboard/units", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ propertyId: activeEstateId, units: updatedUnits }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.units)) {
        setEnterpriseUnits(data.units);
        if (data.warning) addToast(data.warning, "⚠️");
      } else if (!res.ok) {
        addToast(data.error || "Could not save unit inventory.", "❌");
      }
    } catch {
      addToast("Could not save unit inventory.", "❌");
    }
  }, [activeEstateId, addToast]);

  const kpis = {
    total: scoped.length,
    approved: scoped.filter((l) => l.pipelineStatus === "approved").length,
    pending: scoped.filter((l) => l.pipelineStatus === "pending" || l.pipelineStatus === "draft").length,
    newLeads: scopedPitches.filter((p) => p.status === "pending").length,
    drafting: scoped.filter((l) => l.pipelineStatus === "draft" || l.pipelineStatus === "ai_drafting").length,
  };

  // ── Honest, derived signals (no invented numbers — Honest Blank Rule) ──

  // Same strength engine OwnerMode uses (live field checklist, not the stale
  // DB completeness_score column), so scores match across dashboards.
  const strengthOf = (l) => computeListingStrength(l).score;

  // Portfolio health = average listing completeness across the company scope.
  const healthScore = scoped.length > 0
    ? Math.round(scoped.reduce((sum, l) => sum + strengthOf(l), 0) / scoped.length)
    : null;

  // Listings whose dossier is thin enough to hurt conversion.
  const weakListings = scoped.filter((l) => strengthOf(l) < 50);

  // Real alert feed: incomplete dossiers + unanswered broker pitches.
  const alerts = [
    ...weakListings.slice(0, 2).map((l) => ({
      tone: "warn",
      label: "Incomplete dossier",
      detail: l.title,
    })),
    ...(kpis.newLeads > 0
      ? [{ tone: "info", label: "Awaiting reply", detail: `${kpis.newLeads} broker ${kpis.newLeads === 1 ? "pitch" : "pitches"}` }]
      : []),
  ];

  // Plain-language portfolio digest built from live counts only.
  const portfolioSignal = scoped.length === 0
    ? "No properties in your company scope yet. Add or import your first asset from the Portfolio module."
    : [
        `Your portfolio holds ${kpis.total} ${kpis.total === 1 ? "listing" : "listings"}: ${kpis.approved} live, ${kpis.pending} in the pipeline.`,
        inventoryStats?.total > 0
          ? `${inventoryStats.total} units tracked: ${inventoryStats.occupied} occupied, ${inventoryStats.vacant} vacant${inventoryStats.maintenance ? `, ${inventoryStats.maintenance} in maintenance` : ""}.`
          : null,
        weakListings.length > 0
          ? `${weakListings.length} ${weakListings.length === 1 ? "dossier needs" : "dossiers need"} more detail to hit full strength.`
          : null,
        kpis.newLeads > 0 ? `${kpis.newLeads} broker ${kpis.newLeads === 1 ? "pitch is" : "pitches are"} waiting on your review.` : null,
      ].filter(Boolean).join(" ");

  const handleSelectAll = (e) => {
    if (e.target.checked) {
      setSelectedIds(new Set(scoped.map(l => l.id)));
    } else {
      setSelectedIds(new Set());
    }
  };

  const handleSelectOne = (id) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  const handleMassDelete = async () => {
    setIsDeleting(true);
    setConfirmMassDelete(false);
    
    const idsToDelete = Array.from(selectedIds);
    setSelectedIds(new Set());

    try {
      await Promise.all(idsToDelete.map(id => closeListing(id)));
      addToast(`Successfully deleted ${idsToDelete.length} properties.`, "✅");
    } catch {
      addToast("Error deleting some properties.", "❌");
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="flex h-full w-full animate-slide-up-fade relative">
      {!isEnterprise ? (
        <div className="flex-1 w-full min-h-[calc(100dvh-100px)] z-50 flex flex-col items-center justify-center p-6 bg-background overflow-y-auto">
          <div className="max-w-4xl w-full flex flex-col items-center text-center space-y-8 animate-in slide-in-from-bottom-8 duration-200">
            <div className="w-20 h-20 bg-gold-accent/10 border border-gold-accent/20 rounded-full flex items-center justify-center mb-4 relative">
               <div className="absolute inset-0 bg-gold-accent blur-3xl opacity-20 rounded-full" />
               <Building2 size={32} className="text-gold-accent relative z-10" />
            </div>
            
            <h1 className="font-display-md text-4xl md:text-6xl text-white tracking-tight drop-shadow-md">
              ScoutIt <span className="text-gold-accent">Enterprise OS</span>
            </h1>
            <p className="text-text-secondary max-w-2xl text-lg font-light">
              A unified workspace for real estate organizations to manage portfolios, unit inventory, leasing pipelines, and team workflows across 11 modules.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 w-full mt-8 text-left">
               <GlassPanel className="p-6 rounded-2xl border-white/10 hover:border-gold-accent/30 transition duration-300">
                 <Bot size={24} className="text-gold-accent mb-4" />
                 <h3 className="text-white font-medium mb-2">Intelligence Center</h3>
                 <p className="text-xs text-text-secondary leading-relaxed">Automate drafting, review pitches, and get AI summaries of your entire portfolio.</p>
               </GlassPanel>
               <GlassPanel className="p-6 rounded-2xl border-gold-accent/20 relative overflow-hidden ring-1 ring-gold-accent/20">
                 <div className="absolute top-0 right-0 w-32 h-32 bg-gold-accent/10 blur-2xl rounded-full" />
                 <LineChart size={24} className="text-gold-accent mb-4 relative z-10" />
                 <h3 className="text-white font-medium mb-2 relative z-10">Advanced Analytics</h3>
                 <p className="text-xs text-text-secondary leading-relaxed relative z-10">Historical location graphs, space demand trends, and precise market synergy.</p>
               </GlassPanel>
               <GlassPanel className="p-6 rounded-2xl border-white/10 hover:border-gold-accent/30 transition duration-300">
                 <UsersRound size={24} className="text-emerald-400 mb-4" />
                 <h3 className="text-white font-medium mb-2">Team & Permissions</h3>
                 <p className="text-xs text-text-secondary leading-relaxed">Granular control over agents, finance heads, and location managers with full audit logs.</p>
               </GlassPanel>
            </div>
            {/* Controlled-pilot preview: client state may reveal this demo, but
                it never creates an entitlement, checkout, or subscription. */}
            <div className="pt-10 flex flex-col items-center gap-4">
              <div className="text-3xl text-white font-display-md">Preview access</div>
              <button onClick={() => setIsEnterprise(true)} className="px-10 py-4 bg-gold-accent hover:bg-gold-accent-bright text-black rounded-full font-medium transition shadow-[0_0_20px_rgba(var(--accent-rgb),0.3)] hover:shadow-[0_0_30px_rgba(var(--accent-bright-rgb),0.5)] hover:-translate-y-1">
                Open the Enterprise preview
              </button>
              <p className="text-xs text-text-secondary font-mono tracking-widest uppercase mt-4">
                Enterprise registration is closed. Preview only, no account or billing change.
              </p>
            </div>
        </div>
        </div>
      ) : (
        <>
          {/* Left Sidebar */}
          <aside className="w-64 border-r border-white/5 p-4 flex-col overflow-y-auto hidden md:flex min-h-[calc(100dvh-80px)] custom-scrollbar">
        
        <div className="mb-5">
          <div className="text-[12px] tracking-widest text-gold-accent uppercase mb-3 px-3 opacity-70 font-label-caps">
            Enterprise Console
          </div>
          <div className="flex flex-col gap-1.5">
            {NAV_ITEMS.map((item) => (
              <NavButton
                key={item.id}
                {...item}
                activeTab={activeTab}
                onSelect={setActiveTab}
                badge={item.id === "faqs" ? faqPending : 0}
              />
            ))}
          </div>
        </div>

      </aside>

      {/* Main Content — this area scrolls internally, so it needs its own bottom
          padding on mobile to clear the fixed bottom nav (body padding can't reach
          an inner overflow container). */}
      <div className="flex-1 min-w-0 px-4 md:px-8 py-3 md:py-6 pb-28 md:pb-6 flex flex-col gap-5 md:gap-6 overflow-y-auto">
        {/* Mobile tab bar — the sidebar is hidden below md, so phones navigate here */}
        <div className="md:hidden -mx-4 px-4 flex gap-2 overflow-x-auto pb-2 border-b border-white/5 scrollbar-none" style={{ scrollbarWidth: "none" }}>
          {NAV_ITEMS.map(({ id, icon: Icon, label, mobileLabel }) => (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={`flex items-center gap-1.5 shrink-0 whitespace-nowrap px-3.5 py-2 rounded-full text-[12px] font-mono uppercase tracking-wider min-h-11 transition ${
                activeTab === id
                  ? "bg-gold-accent/10 text-gold-accent border border-gold-accent/30"
                  : "text-text-secondary border border-white/10 hover:text-white"
              }`}
            >
              <Icon size={13} />
              {mobileLabel || label}
            </button>
          ))}
        </div>
        {!isLoading && !inventoryStats && (
          <div role="status" className="flex items-center gap-3 text-sm text-text-secondary">
            Inventory totals are unavailable.
            <button type="button" onClick={refetchInventory} className="min-h-11 font-mono text-[12px] uppercase tracking-wider text-gold-accent underline">
              Retry
            </button>
          </div>
        )}
        {activeTab === "dashboard" ? (
          <div className="animate-in fade-in slide-in-from-bottom-4 duration-200 fill-mode-both">
            <div className="bg-gold-accent/5 border border-gold-accent/20 rounded-lg px-4 py-3 flex items-start gap-3 mb-5 backdrop-blur-md">
              <AlertTriangle className="text-gold-accent shrink-0 mt-0.5" size={16} />
              <div className="text-xs text-text-secondary leading-relaxed">
                <span className="text-gold-accent font-mono uppercase tracking-widest text-[12px]">Preview mode</span>
                <span className="ml-2">Registration is closed. You are viewing your own properties while organization controls are finalized.</span>
              </div>
            </div>

            <div>
              <span className="font-label-caps text-[12px] tracking-widest text-gold-accent uppercase drop-shadow-[0_0_10px_rgba(var(--accent-bright-rgb),0.5)]">
                Enterprise Console • Company Health
              </span>
              <h1 className="font-display-md text-3xl md:text-4xl mt-1 text-gradient-sapphire">
                Enterprise Dashboard
              </h1>
              <p className="text-sm text-text-secondary mt-2 max-w-xl">
                One view of your whole operation: every number below is read live from your portfolio.
              </p>
            </div>

            {/* Bento Grid Dashboard */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 md:gap-6 mt-6 auto-rows-[minmax(160px,auto)]">
              
              {/* Hero Metric: Company Health (2x2) */}
              <GlassPanel className="md:col-span-2 md:row-span-2 rounded-3xl p-5 sm:p-8 flex flex-col relative overflow-hidden group border-white/[0.04] hover:border-gold-accent/30 transition-all duration-300 ease-out shadow-[inset_0_1px_1px_rgba(var(--text-primary-rgb),0.05)] hover:shadow-[0_8px_40px_rgba(var(--accent-rgb),0.15)] bg-surface/40 backdrop-blur-xl">
                <div className="absolute top-0 right-0 w-64 h-64 bg-gold-accent/5 rounded-full blur-3xl group-hover:bg-gold-accent/10 transition duration-200 -translate-y-1/2 translate-x-1/3" />
                <div className="absolute bottom-0 left-0 w-full h-1/2 bg-gradient-to-t from-black/60 to-transparent" />
                
                <div className="flex items-start justify-between relative z-10 mb-auto">
                  <div>
                    <h3 className="text-white font-display-md text-xl sm:text-2xl tracking-wide mb-1">Portfolio Strength</h3>
                    <p className="text-text-secondary text-xs sm:text-sm font-mono uppercase tracking-widest">Average dossier completeness</p>
                  </div>
                  <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-2xl bg-surface-alt border border-white/10 flex items-center justify-center shadow-inner group-hover:scale-110 transition-transform duration-200 shrink-0">
                    <Activity className="text-gold-accent" size={22} />
                  </div>
                </div>

                <div className="relative z-10 mt-8 sm:mt-12">
                  {healthScore !== null ? (
                    <div className="flex items-baseline gap-3">
                      <span className="font-display-md text-5xl sm:text-7xl text-white tracking-tighter drop-shadow-md">{healthScore}</span>
                      <span className="text-gold-accent font-mono text-sm uppercase tracking-widest">/ 100</span>
                    </div>
                  ) : (
                    <div className="flex items-baseline gap-3">
                      <span className="font-display-md text-5xl sm:text-7xl text-white/70 tracking-tighter">-</span>
                      <span className="text-text-secondary font-mono text-sm uppercase tracking-widest">No assets yet</span>
                    </div>
                  )}
                  <div className="mt-6 flex flex-wrap items-center justify-between gap-3 text-xs text-text-secondary">
                    <div className="flex flex-wrap items-center gap-4">
                      <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-emerald-500 shadow-[0_0_8px_color-mix(in_srgb,var(--green)_50%,transparent)]"></span> {kpis.approved} live {kpis.approved === 1 ? "listing" : "listings"}</span>
                      <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-gold-accent shadow-[0_0_8px_rgba(var(--accent-rgb),0.5)]"></span> {weakListings.length} need{weakListings.length === 1 ? "s" : ""} attention</span>
                    </div>
                    {weakListings.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => setActiveTab("portfolio")}
                        className="min-h-11 px-3.5 py-2 rounded-lg border border-gold-accent/35 bg-gold-accent/10 hover:bg-gold-accent/20 text-gold-accent font-mono text-[12px] uppercase tracking-wider transition inline-flex items-center"
                      >
                        Review {weakListings.length} incomplete →
                      </button>
                    ) : scoped.length === 0 ? (
                      <button
                        type="button"
                        onClick={() => setActiveTab("portfolio")}
                        className="min-h-11 px-3.5 py-2 rounded-lg border border-gold-accent/35 bg-gold-accent/10 hover:bg-gold-accent/20 text-gold-accent font-mono text-[12px] uppercase tracking-wider transition inline-flex items-center"
                      >
                        Open Portfolio →
                      </button>
                    ) : null}
                  </div>
                </div>
              </GlassPanel>

              {/* Standard KPI Cards (1x1) */}
              {[
                { label: "Active Portfolio", value: kpis.total, glow: "color-mix(in srgb, var(--sapphire) 10%, transparent)", onClick: () => setActiveTab("portfolio"), icon: Building2 },
                { label: "Broker Pitches", value: kpis.newLeads.toString(), glow: "color-mix(in srgb, var(--green) 10%, transparent)", onClick: () => setActiveTab("crm"), icon: Users },
                { label: "In Pipeline", value: kpis.pending, glow: "rgba(var(--accent-bright-rgb),0.1)", onClick: () => setActiveTab("projects"), icon: ClipboardList },
                { label: "Team Seats", value: "-", glow: "rgba(var(--text-primary-rgb),0.05)", onClick: () => setActiveTab("team"), actionText: "Set up", icon: UsersRound },
              ].map((kpi) => (
                <GlassPanel 
                  key={kpi.label} 
                  className={`md:col-span-1 md:row-span-1 rounded-2xl p-6 flex flex-col justify-between hover:-translate-y-1 transition-all duration-300 ease-out relative group overflow-hidden bg-surface/40 backdrop-blur-xl shadow-[inset_0_1px_1px_rgba(var(--text-primary-rgb),0.05)] ${kpi.onClick ? 'cursor-pointer border-white/[0.04] hover:border-white/20 shadow-lg hover:shadow-[0_8px_30px_rgba(var(--text-primary-rgb),0.05)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-accent/70' : 'border-white/[0.04]'}`} 
                  glowColor={kpi.glow}
                  onClick={kpi.onClick}
                  role={kpi.onClick ? "button" : undefined}
                  tabIndex={kpi.onClick ? 0 : undefined}
                  aria-label={kpi.onClick ? `Open ${kpi.label}` : undefined}
                  onKeyDown={kpi.onClick ? ((e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); kpi.onClick(); } }) : undefined}
                >
                  <div className="absolute inset-0 bg-gradient-to-br from-white/[0.02] to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-200" />
                  <div className="flex items-center justify-between relative z-10 mb-4">
                    <kpi.icon className="text-text-secondary group-hover:text-gold-accent transition duration-300" size={18} />
                    {kpi.actionText && (
                      <span className="text-gold-accent text-[12px] font-mono uppercase tracking-widest opacity-0 group-hover:opacity-100 transition-opacity duration-300 flex items-center gap-1">
                        {kpi.actionText} <ArrowRight size={10} />
                      </span>
                    )}
                  </div>
                  <div className="relative z-10">
                    <div className="font-display-md text-4xl text-white tracking-tight mb-2 group-hover:scale-[1.02] origin-left transition-transform duration-300">{kpi.value}</div>
                    <div className="text-[12px] font-mono text-text-secondary uppercase tracking-widest line-clamp-1">
                      {kpi.label}
                    </div>
                  </div>
                </GlassPanel>
              ))}

              {/* Wide Card: Recent Activity (2x1) */}
              <GlassPanel className="md:col-span-2 md:row-span-1 rounded-2xl p-6 relative overflow-hidden group border-white/[0.04] hover:border-white/10 transition-all duration-300 ease-out flex flex-col justify-center bg-surface/40 backdrop-blur-xl shadow-[inset_0_1px_1px_rgba(var(--text-primary-rgb),0.05)] hover:shadow-[0_8px_32px_rgba(var(--bg-rgb),0.4)]">
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-8 h-8 rounded-full bg-gold-accent/10 border border-gold-accent/20 flex items-center justify-center">
                    <Activity className="text-gold-accent" size={14} />
                  </div>
                  <div>
                    <h4 className="text-white font-medium text-sm">Portfolio Signal</h4>
                    <p className="text-text-secondary text-[12px] font-mono tracking-widest uppercase">Live · read from your data</p>
                  </div>
                </div>
                <p className="text-sm text-text-secondary leading-relaxed pl-11">
                  {portfolioSignal}
                </p>
              </GlassPanel>

              {/* Schedule (1x2) */}
              <GlassPanel className="md:col-span-1 md:row-span-2 rounded-2xl p-6 relative overflow-hidden group border-white/[0.04] hover:border-white/20 transition-all duration-300 ease-out bg-surface/40 backdrop-blur-xl shadow-[inset_0_1px_1px_rgba(var(--text-primary-rgb),0.05)] hover:shadow-[0_8px_32px_rgba(var(--bg-rgb),0.4)]">
                <div className="flex items-center gap-2 mb-6">
                  <CalendarDays className="text-gold-accent opacity-80" size={18} />
                  <h4 className="text-white font-medium text-sm">Today&apos;s Schedule</h4>
                </div>
                <div className="flex flex-col items-center justify-center text-center py-10 gap-3">
                  <div className="w-12 h-12 rounded-full border border-white/10 bg-white/[0.02] flex items-center justify-center">
                    <CalendarDays className="text-text-secondary" size={20} />
                  </div>
                  <p className="text-text-secondary text-sm">Nothing booked today.</p>
                  <p className="text-text-secondary/60 text-xs leading-relaxed max-w-[180px]">
                    Site visits and client meetings will line up here once your calendar connects.
                  </p>
                  <Link href="/dashboard/calendar" className="min-h-11 inline-flex items-center px-2 text-gold-accent text-[12px] font-mono uppercase tracking-widest hover:underline mt-1">
                    Open Calendar →
                  </Link>
                </div>
              </GlassPanel>

              {/* System Alerts (1x1) */}
              <GlassPanel 
                onClick={() => setActiveTab("projects")}
                className="md:col-span-1 md:row-span-1 rounded-2xl p-6 relative overflow-hidden group border-white/[0.04] hover:border-red-500/20 transition-all duration-300 ease-out cursor-pointer active:scale-[0.98] bg-surface/40 backdrop-blur-xl shadow-[inset_0_1px_1px_rgba(var(--text-primary-rgb),0.05)] hover:shadow-[0_8px_32px_color-mix(in_srgb,var(--red)_15%,transparent)]"
              >
                <div className="absolute top-0 right-0 w-32 h-32 bg-red-500/5 rounded-full blur-2xl group-hover:bg-red-500/10 transition duration-200 -translate-y-1/2 translate-x-1/2" />
                <div className="flex items-center justify-between mb-4 relative z-10">
                  <BellRing className={`${alerts.length > 0 ? "text-red-400 group-hover:text-red-300" : "text-emerald-400"} transition duration-300`} size={18} />
                  {alerts.length > 0 && (
                    <span className="w-5 h-5 rounded-full bg-red-500/20 text-red-400 text-[12px] font-bold flex items-center justify-center">{alerts.length}</span>
                  )}
                </div>
                <div className="relative z-10">
                  <h4 className="text-white font-medium text-sm mb-1">Needs Attention</h4>
                  {alerts.length > 0 ? (
                    <p className="text-xs text-text-secondary line-clamp-3 leading-relaxed">
                      {alerts.slice(0, 2).map((a, i) => (
                        <span key={i} className="block">
                          <span className={`${a.tone === "warn" ? "text-gold-accent" : "text-gold-accent/80"} font-medium`}>{a.label}:</span> {a.detail}
                        </span>
                      ))}
                    </p>
                  ) : (
                    <p className="text-xs text-text-secondary leading-relaxed">
                      <span className="text-emerald-400 font-medium">All clear.</span> Every dossier is in shape and no pitches are waiting.
                    </p>
                  )}
                </div>
              </GlassPanel>

              {/* Inventory Overview (1x1) */}
              <GlassPanel 
                onClick={() => setActiveTab("inventory")}
                className="md:col-span-1 md:row-span-1 rounded-2xl p-6 relative overflow-hidden group border-white/[0.04] hover:border-white/20 transition-all duration-300 ease-out cursor-pointer active:scale-[0.98] bg-surface/40 backdrop-blur-xl shadow-[inset_0_1px_1px_rgba(var(--text-primary-rgb),0.05)] hover:shadow-[0_8px_32px_rgba(var(--bg-rgb),0.4)]"
              >
                <div className="flex items-center justify-between mb-4">
                  <Warehouse className="text-text-secondary group-hover:text-gold-accent transition duration-300" size={18} />
                  {inventoryStats?.total > 0 && (
                    <span className="text-emerald-400 text-[12px] font-mono font-bold">{inventoryStats.vacant} vacant</span>
                  )}
                </div>
                <div>
                  <div className="font-display-md text-3xl text-white tracking-tight mb-1 group-hover:scale-[1.02] origin-left transition-transform duration-300">{inventoryStats?.total ?? "—"}</div>
                  <div className="text-[12px] font-mono text-text-secondary uppercase tracking-widest">
                    Units Tracked
                  </div>
                </div>
              </GlassPanel>

              {/* Active Projects (1x1) */}
              <GlassPanel
                onClick={() => setActiveTab("projects")}
                className="md:col-span-1 md:row-span-1 rounded-2xl p-6 relative overflow-hidden group border-white/[0.04] hover:border-white/20 transition-all duration-300 ease-out cursor-pointer active:scale-[0.98] bg-surface/40 backdrop-blur-xl shadow-[inset_0_1px_1px_rgba(var(--text-primary-rgb),0.05)] hover:shadow-[0_8px_32px_rgba(var(--bg-rgb),0.4)]"
              >
                <div className="flex items-center justify-between mb-4">
                  <HardHat className="text-text-secondary group-hover:text-gold-accent transition duration-300" size={18} />
                </div>
                <div>
                  <div className="font-display-md text-3xl text-white tracking-tight mb-1 group-hover:scale-[1.02] origin-left transition-transform duration-300">{kpis.drafting}</div>
                  <div className="text-[12px] font-mono text-text-secondary uppercase tracking-widest">
                    Drafts in Progress
                  </div>
                </div>
              </GlassPanel>

              {/* Occupancy (1x1) — live unit data */}
              <GlassPanel
                onClick={() => setActiveTab("inventory")}
                className="md:col-span-1 md:row-span-1 rounded-2xl p-6 relative overflow-hidden group border-white/[0.04] hover:border-white/20 transition-all duration-300 ease-out cursor-pointer active:scale-[0.98] bg-surface/40 backdrop-blur-xl shadow-[inset_0_1px_1px_rgba(var(--text-primary-rgb),0.05)] hover:shadow-[0_8px_32px_rgba(var(--bg-rgb),0.4)]"
              >
                <div className="flex items-center justify-between mb-4">
                  <Activity className="text-text-secondary group-hover:text-emerald-400 transition duration-300" size={18} />
                </div>
                <div>
                  <div className="font-display-md text-3xl text-white tracking-tight mb-2 group-hover:scale-[1.02] origin-left transition-transform duration-300">
                    {inventoryStats?.total > 0 ? `${Math.round((inventoryStats.occupied / inventoryStats.total) * 100)}%` : "—"}
                  </div>
                  {inventoryStats?.total > 0 && (
                    <div className="w-full h-1.5 bg-white/5 rounded-full overflow-hidden mb-2">
                      <div className="h-full bg-emerald-500/60 rounded-full transition duration-200" style={{ width: `${Math.round((inventoryStats.occupied / inventoryStats.total) * 100)}%` }} />
                    </div>
                  )}
                  <div className="text-[12px] font-mono text-text-secondary uppercase tracking-widest">
                    Occupancy Rate
                  </div>
                </div>
              </GlassPanel>

              {/* Connections (1x1) — live deal chatboxes */}
              <GlassPanel
                onClick={() => setActiveTab("crm")}
                className="md:col-span-1 md:row-span-1 rounded-2xl p-6 relative overflow-hidden group border-white/[0.04] hover:border-white/20 transition-all duration-300 ease-out cursor-pointer active:scale-[0.98] bg-surface/40 backdrop-blur-xl shadow-[inset_0_1px_1px_rgba(var(--text-primary-rgb),0.05)] hover:shadow-[0_8px_32px_rgba(var(--bg-rgb),0.4)]"
              >
                <div className="flex items-center justify-between mb-4">
                  <Users className="text-text-secondary group-hover:text-gold-accent transition duration-300" size={18} />
                  {scopedPitches.filter((p) => p.status === "pending").length > 0 && (
                    <span className="text-gold-accent text-[12px] font-mono font-bold">
                      {scopedPitches.filter((p) => p.status === "pending").length} sealed
                    </span>
                  )}
                </div>
                <div>
                  <div className="font-display-md text-3xl text-white tracking-tight mb-1 group-hover:scale-[1.02] origin-left transition-transform duration-300">
                    {scopedPitches.filter((p) => p.status === "accepted" || p.status === "pending").length}
                  </div>
                  <div className="text-[12px] font-mono text-text-secondary uppercase tracking-widest">
                    Active Chatboxes
                  </div>
                </div>
              </GlassPanel>
            </div>
          </div>
        ) : activeTab === "portfolio" ? (
          <div className="animate-in fade-in slide-in-from-bottom-4 duration-200 fill-mode-both">
            <div>
              <span className="font-label-caps text-[12px] tracking-widest text-gold-accent uppercase drop-shadow-[0_0_10px_rgba(var(--accent-bright-rgb),0.5)]">
                Enterprise Console • Portfolio
              </span>
              <h1 className="font-display-md text-3xl md:text-4xl mt-1 text-gradient-sapphire">
                Manage Assets
              </h1>
              <p className="text-sm text-text-secondary mt-2 max-w-xl">
                Every property your company controls: edit, publish, or retire them from one table.
              </p>
            </div>

            {/* Bulk Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 mt-4">
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex min-h-11 items-center gap-3 cursor-pointer">
                  <input 
                    type="checkbox" 
                    checked={selectedIds.size === scoped.length && scoped.length > 0}
                    onChange={handleSelectAll}
                    className="w-5 h-5 rounded border-white/20 bg-black/50 text-gold-accent focus:ring-gold-accent focus:ring-offset-black"
                  />
                  <span className="text-sm text-text-secondary">
                    {selectedIds.size} selected
                  </span>
                </label>
                {selectedIds.size > 0 && (
                  confirmMassDelete ? (
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleMassDelete}
                        disabled={isDeleting}
                        className="min-h-11 text-xs text-error bg-error/15 border border-error/40 hover:bg-error/25 px-3 py-1.5 rounded font-label-caps uppercase transition disabled:opacity-50"
                      >
                        {isDeleting ? "Deleting..." : `Confirm Delete (${selectedIds.size})`}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmMassDelete(false)}
                        disabled={isDeleting}
                        className="min-h-11 text-xs text-text-secondary hover:text-on-surface px-2.5 py-1.5 rounded font-label-caps uppercase transition"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button 
                      type="button"
                      onClick={() => setConfirmMassDelete(true)}
                      disabled={isDeleting}
                      className="min-h-11 text-xs text-red-400 hover:text-red-300 bg-red-400/10 px-3 py-1.5 rounded transition disabled:opacity-50"
                    >
                      {isDeleting ? "Deleting..." : "Delete Selected"}
                    </button>
                  )
                )}
              </div>
            </div>

      {/* Property table */}
      <GlassPanel className="rounded-2xl overflow-hidden shadow-[inset_0_1px_1px_rgba(var(--text-primary-rgb),0.05)] border border-white/[0.04] mt-4 bg-surface/40 backdrop-blur-xl">
        <div className="px-5 py-4 border-b border-white/[0.04] bg-white/[0.02] flex justify-between items-center">
          <div className="flex items-center gap-4">
            <span className="font-label-caps text-[12px] tracking-widest uppercase text-gold-accent">
              Your Properties
            </span>
          </div>
          <span className="text-xs text-text-secondary">{scoped.length} {scoped.length === 1 ? "listing" : "listings"}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[12px] uppercase tracking-wider text-text-secondary border-b border-white/[0.04] bg-surface/60 backdrop-blur-md">
                <th className="px-4 py-2 font-normal w-10">
                  <input
                    type="checkbox"
                    className="rounded border-surface-variant bg-transparent text-gold-accent focus:ring-gold-accent focus:ring-offset-surface"
                    checked={scoped.length > 0 && selectedIds.size === scoped.length}
                    onChange={handleSelectAll}
                  />
                </th>
                <th className="px-4 py-2 font-normal">Title</th>
                <th className="px-4 py-2 font-normal">Category</th>
                <th className="px-4 py-2 font-normal">Status</th>
                <th className="px-4 py-2 font-normal">Completeness</th>
                <th className="px-4 py-2 font-normal text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {scoped.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-text-secondary text-xs">
                    No properties in your portfolio yet.
                  </td>
                </tr>
              ) : (
                scoped.map((l) => {
                  const status = statusStyle(l.pipelineStatus);
                  const isSelected = selectedIds.has(l.id);
                  const isEditing = editingId === l.id;
                  return (
                    <tr key={l.id} className={`border-b border-[rgba(var(--text-primary-rgb),0.05)] hover:bg-[rgba(var(--text-primary-rgb),0.02)] transition ${isSelected ? "bg-[rgba(var(--accent-bright-rgb),0.05)]" : ""}`}>
                      <td className="px-4 py-2.5">
                        <input
                          type="checkbox"
                          className="rounded border-surface-variant bg-transparent text-gold-accent focus:ring-gold-accent focus:ring-offset-surface"
                          checked={isSelected}
                          onChange={() => handleSelectOne(l.id)}
                        />
                      </td>
                      <td className="px-4 py-2.5 text-on-surface max-w-[200px] truncate" title={l.title}>{l.title}</td>
                      <td className="px-4 py-2.5 text-text-secondary max-w-[150px] truncate" title={l.spaceCategory || ""}>{l.spaceCategory || "-"}</td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs font-medium ${status.textClass}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${status.bgClass}`} />
                          {status.label}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-text-secondary">{strengthOf(l)}%</td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          onClick={() => setEditingId(isEditing ? null : l.id)}
                          className="text-gold-accent hover:underline text-xs"
                        >
                          {isEditing ? "Editing" : "Edit"}
                        </button>
                        <span className="text-surface-variant mx-2">|</span>
                        <Link
                          href={`/dashboard/inventory/${l.id}`}
                          className="text-gold-accent hover:underline text-xs"
                        >
                          Manage
                        </Link>
                        <span className="text-surface-variant mx-2">|</span>
                        {confirmDeleteRowId === l.id ? (
                          <span className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteRowId(null);
                                closeListing(l.id);
                              }}
                              className="text-error hover:underline text-xs font-bold uppercase"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteRowId(null)}
                              className="text-text-secondary hover:text-on-surface text-xs"
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteRowId(l.id)}
                            className="text-red-400 hover:text-red-300 text-xs"
                          >
                            Delete
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </GlassPanel>
      {scoped.filter(listing => listing.id === editingId).map(listing => (
        <SectionEditorPanel
          key={listing.id}
          listing={listing}
          fallbackProperty={inventoryMap.get(listing.id) || listing}
          onClose={() => setEditingId(null)}
        />
      ))}
          </div>
        ) : activeTab === "projects" ? (
          <div className="animate-in fade-in slide-in-from-bottom-4 duration-200 fill-mode-both">
            <ProjectManagementPanel properties={scoped} />
          </div>
        ) : activeTab === "crm" ? (
          <div className="animate-in fade-in slide-in-from-bottom-4 duration-200 fill-mode-both h-full flex flex-col gap-6">
            <div>
              <span className="font-label-caps text-[12px] tracking-widest text-gold-accent uppercase drop-shadow-[0_0_10px_rgba(var(--accent-bright-rgb),0.5)]">Enterprise Console • CRM</span>
              <h1 className="font-display-md text-3xl md:text-4xl mt-1 text-white">Relationship Management</h1>
              <p className="text-sm text-text-secondary mt-2 max-w-xl">
                The people around your portfolio: broker pitches, leads, and every conversation in play.
              </p>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 flex-1">
              {/* Live pipeline — every deal chatbox, double-blind respected */}
              <GlassPanel className="lg:col-span-2 rounded-2xl border-white/5 overflow-hidden flex flex-col">
                <div className="px-6 py-4 border-b border-white/5 flex items-center justify-between">
                  <h3 className="text-white font-medium text-sm">Connection Pipeline</h3>
                  <span className="text-[12px] font-mono uppercase tracking-widest text-text-secondary">
                    {scopedPitches.length} {scopedPitches.length === 1 ? "conversation" : "conversations"} on record
                  </span>
                </div>
                {scopedPitches.length === 0 ? (
                  <div className="flex-1 flex flex-col items-center justify-center p-8 md:p-12 text-center">
                    <div className="w-16 h-16 rounded-full bg-gold-accent/10 border border-gold-accent/20 flex items-center justify-center mb-6">
                      <Users className="text-gold-accent" size={28} />
                    </div>
                    <h3 className="text-xl text-white font-medium mb-2">No connections yet</h3>
                    <p className="text-text-secondary text-sm max-w-sm">
                      When buyers or brokers spend a Connect on your properties, every conversation lands here as a live pipeline entry.
                    </p>
                  </div>
                ) : (
                  <div className="flex-1 overflow-y-auto custom-scrollbar divide-y divide-white/5">
                    {scopedPitches.map((p) => {
                      const revealed = p.status === "accepted";
                      return (
                        <div key={p.id} className="px-6 py-4 hover:bg-white/[0.02] transition flex items-start justify-between gap-4">
                          <div className="min-w-0">
                            <p className="text-sm text-white font-medium truncate">
                              {revealed ? p.brokerName : "Sealed connection"}
                              <span className="text-text-secondary text-[12px] font-normal uppercase tracking-widest ml-2">
                                {revealed ? (p.otherPartyRole || "connected party") : "identity held until both sides connect"}
                              </span>
                            </p>
                            <p className="text-xs text-text-secondary mt-1 truncate">{p.title}</p>
                            {!revealed && p.status === "pending" && (
                              <p className="text-[12px] font-mono uppercase tracking-widest text-gold-accent mt-1.5 flex items-center gap-1.5">
                                <span className="w-1.5 h-1.5 rounded-full bg-gold-accent animate-pulse" />
                                Active temporary chatbox
                              </p>
                            )}
                          </div>
                          <div className="text-right shrink-0 flex flex-col items-end gap-1">
                            <div className="flex items-center gap-3 flex-wrap justify-end">
                              <span className={`text-[12px] font-mono uppercase tracking-widest ${p.status === "accepted" ? "text-success" : p.status === "rejected" ? "text-error" : "text-gold-accent"}`}>
                                {p.statusText}
                              </span>
                              <Link
                                href={`/dashboard/inbox?dealId=${p.id}`}
                                className="min-h-11 inline-flex items-center text-[12px] font-mono uppercase tracking-widest text-gold-accent hover:underline"
                              >
                                Open Thread →
                              </Link>
                            </div>
                            <p className="text-[12px] text-text-secondary">{p.timeRemaining}</p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </GlassPanel>

              {/* Editable schedule & tasks — the same crm_tasks engine brokers use */}
              <div className="lg:col-span-1 flex flex-col gap-6">
                <GlassPanel className="flex-1 rounded-2xl border-white/5 p-6 overflow-y-auto custom-scrollbar">
                  <div className="flex items-center justify-between mb-4">
                    <h4 className="text-white font-medium text-sm">Schedule & Tasks</h4>
                    <Link href="/dashboard/calendar" className="text-[12px] font-mono uppercase tracking-widest text-gold-accent hover:underline">
                      Calendar →
                    </Link>
                  </div>
                  <p className="text-[12px] text-text-secondary mb-4 leading-relaxed">
                    Site visits, follow-ups, document deadlines: add anything with a due date and tick it off when done.
                  </p>
                  <TaskRail mockUserId={currentUser?.id} />
                </GlassPanel>
              </div>
            </div>
          </div>
        ) : activeTab === "team" ? (
          <div className="animate-in fade-in slide-in-from-bottom-4 duration-200 fill-mode-both h-full">
            <TeamManagementPanel currentUser={currentUser} properties={scoped} pitches={scopedPitches} />
          </div>
        ) : activeTab === "inventory" ? (
          <div className="animate-in fade-in slide-in-from-bottom-4 duration-200 fill-mode-both h-full flex flex-col gap-6">
            <div>
              <span className="font-label-caps text-[12px] tracking-widest text-gold-accent uppercase drop-shadow-[0_0_10px_rgba(var(--accent-bright-rgb),0.5)]">Enterprise Console • Inventory</span>
              <h1 className="font-display-md text-3xl md:text-4xl mt-1 text-white">Asset Inventory</h1>
              <p className="text-sm text-text-secondary mt-2 max-w-xl">
                Unit-by-unit control of each estate: occupancy, delegation handshakes, and the floor grid.
              </p>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
              {[
                { label: "Total Properties", val: scoped.length },
                { label: "Units Tracked", val: inventoryStats?.total ?? "—" },
                { label: "Occupied", val: inventoryStats?.occupied ?? "—" },
                { label: "Maintenance", val: inventoryStats?.maintenance ?? "—" }
              ].map(stat => (
                <GlassPanel key={stat.label} className="min-w-0 p-4 md:p-6 rounded-2xl border-white/5">
                  <div className="text-3xl text-white font-display-md break-words">{stat.val}</div>
                  <div className="text-[12px] uppercase tracking-widest text-text-secondary mt-1">{stat.label}</div>
                </GlassPanel>
              ))}
            </div>
            <GlassPanel className="flex-1 rounded-2xl border-white/5 overflow-hidden flex flex-col">
              <div className="px-6 py-4 border-b border-white/5 flex items-center justify-between flex-wrap gap-3">
                <h3 className="text-white font-medium text-sm">Enterprise Unit Delegation & Inventory</h3>
                <div className="flex gap-4 items-center flex-wrap">
                  <div className="text-[12px] tracking-widest text-gold-accent uppercase">Active Estate</div>
                  <select 
                    value={activeEstateId || ""}
                    onChange={(e) => setActiveEstateId(e.target.value)}
                    className="bg-black border border-white/10 rounded px-2 py-2 min-h-11 text-base md:text-xs text-white focus:outline-none focus:border-gold-accent min-w-0"
                  >
                    {scoped.map(prop => (
                      <option key={prop.id} value={prop.id}>{prop.title}</option>
                    ))}
                    {scoped.length === 0 && <option value="">No properties available</option>}
                  </select>
                </div>
              </div>
              <div className="overflow-x-auto flex-1 p-6 relative flex flex-col gap-8">
                {activeEstateId ? (
                  <>
                    <DelegationRequests
                      propertyId={activeEstateId}
                      units={enterpriseUnits}
                      onDelegated={loadEnterpriseUnits}
                    />
                    <div className="bg-black/50 border border-white/5 rounded-xl p-4 overflow-hidden">
                      <InventoryGridManager
                        mode="owner"
                        propertyCategory={activeEstate?.spaceCategory || activeEstate?.category || activeEstate?.type || "commercial"}
                        propertyId={activeEstateId}
                        property={activeEstate}
                        units={enterpriseUnits}
                        onChange={setEnterpriseUnits}
                        onAutoSave={handleUnitsAutoSave}
                      />
                    </div>
                  </>
                ) : (
                  <div className="py-8 text-center text-text-secondary italic">No property selected.</div>
                )}
              </div>
            </GlassPanel>
          </div>
        ) : activeTab === "finance" ? (
          <div className="animate-in fade-in slide-in-from-bottom-4 duration-200 fill-mode-both h-full flex flex-col gap-6">
            <div>
              <span className="font-label-caps text-[12px] tracking-widest text-emerald-400 uppercase drop-shadow-[0_0_10px_color-mix(in_srgb,var(--green)_50%,transparent)]">Enterprise Console • Finance</span>
              <h1 className="font-display-md text-3xl md:text-4xl mt-1 text-white">Financial Hub</h1>
              <p className="text-sm text-text-secondary mt-2 max-w-xl">
                Your Connects balance and money movement, live once billing is switched on.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
              <GlassPanel className="col-span-1 rounded-2xl border-white/5 p-6 flex flex-col relative overflow-hidden">
                <div className="absolute inset-0 bg-gradient-to-br from-emerald-500/10 to-transparent" />
                <h4 className="text-white font-medium text-sm mb-6 relative z-10">Connects Balance</h4>
                <div className="text-5xl text-emerald-400 font-display-md tracking-tighter mt-auto mb-2 relative z-10 drop-shadow-[0_0_10px_color-mix(in_srgb,var(--green)_30%,transparent)]">{connects ?? 0}</div>
                <div className="text-text-secondary text-xs font-mono font-medium relative z-10">Available for operations</div>
              </GlassPanel>
              <GlassPanel className="col-span-1 rounded-2xl border-white/5 p-6 flex flex-col relative overflow-hidden">
                <div className="absolute inset-0 bg-gradient-to-br from-gold-accent/10 to-transparent" />
                <h4 className="text-white font-medium text-sm mb-6 relative z-10">Units Ready to Earn</h4>
                <div className="text-4xl text-gold-accent font-display-md tracking-tighter mt-auto mb-2 relative z-10">{inventoryStats?.vacant ?? "—"}</div>
                <div className="text-text-secondary text-xs font-mono font-medium relative z-10">Vacant units available for lease</div>
              </GlassPanel>
              <GlassPanel className="col-span-1 md:col-span-2 rounded-2xl border-white/5 p-6 flex flex-col">
                <h4 className="text-white font-medium text-sm mb-4">Transaction Ledger</h4>
                <div className="flex-1 flex flex-col items-center justify-center text-center py-8 gap-3">
                  <div className="w-12 h-12 rounded-full border border-white/10 bg-white/[0.02] flex items-center justify-center">
                    <BadgeDollarSign className="text-text-secondary" size={20} />
                  </div>
                  <p className="text-text-secondary text-sm">No transactions recorded yet.</p>
                  <p className="text-text-secondary/60 text-xs max-w-xs leading-relaxed">
                    Connects top-ups and subscription charges will appear here once billing goes live.
                  </p>
                </div>
              </GlassPanel>
            </div>
          </div>
        ) : activeTab === "analytics" ? (
          <div className="animate-in fade-in slide-in-from-bottom-4 duration-200 fill-mode-both h-full flex flex-col gap-6 overflow-y-auto pb-6 custom-scrollbar">
            <div>
              <span className="font-label-caps text-[12px] tracking-widest text-gold-accent uppercase drop-shadow-[0_0_10px_rgba(var(--accent-rgb),0.3)]">Enterprise Console • Analytics</span>
              <h1 className="font-display-md text-3xl md:text-4xl mt-1 text-white">Market Intelligence</h1>
              <p className="text-sm text-text-secondary mt-2 max-w-xl">
                How the market moves around your assets. Charts below are sample previews until live data connects.
              </p>
            </div>
            
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Historical Location Graph */}
              <GlassPanel className="col-span-1 lg:col-span-2 rounded-2xl border-white/5 p-6 h-80 flex flex-col relative overflow-hidden group">
                <div className="absolute inset-0 bg-gradient-to-tr from-gold-accent/5 via-black to-transparent opacity-50" />
                <div className="relative z-10 flex justify-between items-center mb-6">
                  <div>
                    <h3 className="text-white font-medium text-sm flex items-center gap-2">
                      Historical Property Yield
                      <span className="text-[12px] font-mono uppercase tracking-widest text-gold-accent border border-gold-accent/30 bg-gold-accent/10 rounded px-1.5 py-0.5">Sample preview</span>
                    </h3>
                    <p className="text-[12px] text-text-secondary font-mono tracking-widest uppercase mt-1">Makati CBD vs BGC · illustrative (live data connects at launch)</p>
                  </div>
                  <select aria-label="Chart metric" className="shrink-0 whitespace-nowrap min-h-11 bg-black/50 border border-white/10 text-base md:text-xs text-white rounded px-2 py-1 outline-none focus:border-gold-accent transition">
                    <option>Yield (%)</option>
                    <option>Price / sqm</option>
                  </select>
                </div>
                
                {/* SVG Line Chart Mockup */}
                <div className="relative z-10 flex-1 w-full h-full border-b border-l border-white/10 mt-2 pb-6 pl-2">
                   <svg viewBox="0 0 100 40" className="w-full h-full overflow-visible preserve-3d" preserveAspectRatio="none">
                     {/* Grid lines */}
                     <line x1="0" y1="10" x2="100" y2="10" stroke="rgba(var(--text-primary-rgb),0.05)" strokeWidth="0.5" />
                     <line x1="0" y1="20" x2="100" y2="20" stroke="rgba(var(--text-primary-rgb),0.05)" strokeWidth="0.5" />
                     <line x1="0" y1="30" x2="100" y2="30" stroke="rgba(var(--text-primary-rgb),0.05)" strokeWidth="0.5" />
                     
                     {/* BGC Line */}
                     <polyline points="0,35 20,30 40,22 60,15 80,12 100,8" fill="none" stroke="var(--accent)" strokeWidth="1.5" className="drop-shadow-[0_0_5px_rgba(var(--accent-rgb),0.5)]" />
                     <circle cx="100" cy="8" r="1.5" fill="var(--accent)" />
                     
                     {/* Makati Line */}
                     <polyline points="0,32 20,28 40,26 60,20 80,18 100,16" fill="none" stroke="var(--sapphire)" strokeWidth="1.5" className="drop-shadow-[0_0_5px_color-mix(in_srgb,var(--sapphire)_50%,transparent)]" />
                     <circle cx="100" cy="16" r="1.5" fill="var(--sapphire)" />
                   </svg>
                   <div className="absolute -bottom-1 left-2 right-0 flex justify-between text-[12px] text-text-secondary font-mono">
                     <span>2022</span>
                     <span>2023</span>
                     <span>2024</span>
                     <span>2025</span>
                     <span>2026</span>
                   </div>
                   <div className="absolute top-2 right-4 flex flex-col gap-2 bg-black/40 backdrop-blur border border-white/5 p-2 rounded-lg">
                      <div className="flex items-center gap-2 text-[12px] text-white"><span className="w-2 h-2 rounded-full bg-gold-accent" /> BGC (+14%)</div>
                      <div className="flex items-center gap-2 text-[12px] text-white"><span className="w-2 h-2 rounded-full bg-gold-accent/60" /> Makati (+6%)</div>
                   </div>
                </div>
              </GlassPanel>
              
              {/* Space Demand Trends */}
              <GlassPanel className="col-span-1 rounded-2xl border-white/5 p-6 flex flex-col">
                <h3 className="text-white font-medium text-sm mb-1 flex items-center gap-2">
                  Space Demand Trends
                  <span className="text-[12px] font-mono uppercase tracking-widest text-gold-accent border border-gold-accent/30 bg-gold-accent/10 rounded px-1.5 py-0.5">Sample preview</span>
                </h3>
                <p className="text-[12px] text-text-secondary font-mono tracking-widest uppercase mb-6">Illustrative (live data connects at launch)</p>
                
                <div className="space-y-4 flex-1">
                  {[
                    { label: "Co-working Spaces", trend: "+14.5%", up: true, bar: "85%" },
                    { label: "Micro-Studios", trend: "+8.2%", up: true, bar: "65%" },
                    { label: "Standard Retail", trend: "-3.1%", up: false, bar: "30%" },
                    { label: "Ghost Kitchens", trend: "+11.4%", up: true, bar: "70%" },
                  ].map((item, idx) => (
                    <div key={idx} className="group">
                      <div className="flex justify-between items-end mb-1">
                        <span className="text-xs text-white">{item.label}</span>
                        <span className={`text-[12px] font-mono ${item.up ? 'text-emerald-400' : 'text-red-400'}`}>{item.trend}</span>
                      </div>
                      <div className="w-full h-1.5 bg-white/5 rounded-full overflow-hidden">
                        <div className={`h-full rounded-full transition duration-200 ${item.up ? 'bg-emerald-500/50' : 'bg-red-500/50'}`} style={{ width: item.bar }} />
                      </div>
                    </div>
                  ))}
                </div>
              </GlassPanel>
            </div>

            {/* Intel Synergy Panel */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-2">
              <GlassPanel className="rounded-2xl border-emerald-500/10 p-6 relative overflow-hidden group hover:border-emerald-500/30 transition duration-200">
                <div className="absolute top-0 right-0 w-32 h-32 bg-emerald-500/5 blur-3xl rounded-full" />
                <div className="flex items-start gap-4 relative z-10">
                   <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center shrink-0">
                     <Activity size={20} className="text-emerald-400" />
                   </div>
                   <div>
                     <h3 className="text-white font-medium text-sm">Board saves</h3>
                     <p className="text-xs text-text-secondary mt-2 leading-relaxed" role="status">
                       {inventoryStats?.saved_intel_count == null
                         ? isLoading ? "Loading Board saves…" : "Board save counts are unavailable."
                         : inventoryStats.saved_intel_count === 0
                           ? "No Board saves for your listings yet."
                           : `${inventoryStats.saved_intel_count} Board ${inventoryStats.saved_intel_count === 1 ? "save" : "saves"} across your listings.`}
                     </p>
                     {inventoryStats && inventoryStats.saved_intel_count == null && !isLoading && (
                       <button type="button" onClick={refetchInventory} className="mt-1 min-h-11 font-mono text-[12px] uppercase tracking-wider text-gold-accent underline">
                         Retry
                       </button>
                     )}
                   </div>
                </div>
              </GlassPanel>

              <GlassPanel
                onClick={() => setActiveTab("crm")}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setActiveTab("crm");
                  }
                }}
                className="rounded-2xl border-white/5 p-6 relative overflow-hidden flex items-center justify-between group cursor-pointer hover:border-gold-accent/30 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-accent/70"
              >
                 <div>
                   <div className="text-3xl font-display-md text-white group-hover:scale-105 origin-left transition-transform">{scopedPitches.length}</div>
                   <div className="text-[12px] text-text-secondary font-mono uppercase tracking-widest mt-1">Active Pipeline</div>
                 </div>
                 <div className="w-12 h-12 rounded-full border border-gold-accent/20 flex items-center justify-center bg-gold-accent/5">
                   <ArrowRight size={20} className="text-gold-accent group-hover:translate-x-1 transition-transform" />
                 </div>
              </GlassPanel>
            </div>
          </div>
        ) : activeTab === "faqs" ? (
          <div className="animate-in fade-in slide-in-from-bottom-4 duration-200 fill-mode-both flex flex-col gap-6">
            <div>
              <span className="font-label-caps text-[12px] tracking-widest text-gold-accent uppercase">Enterprise Console • Q&amp;A</span>
              <h1 className="font-display-md text-3xl md:text-4xl mt-1 text-white">Answer Review</h1>
              <p className="text-sm text-text-secondary mt-2 max-w-xl">
                Confirm, override or hide what advisors and residents have said about your listings.
              </p>
            </div>
            <FAQReviewQueue onPendingCount={setFaqPending} />
          </div>
        ) : activeTab === "ai" ? (
          <div className="animate-in fade-in slide-in-from-bottom-4 duration-200 fill-mode-both h-full flex flex-col gap-6">
            <div>
              <span className="font-label-caps text-[12px] tracking-widest text-gold-accent uppercase drop-shadow-[0_0_10px_rgba(var(--accent-rgb),0.3)]">Enterprise Console • Intelligence</span>
              <h1 className="font-display-md text-3xl md:text-4xl mt-1 text-white">Intelligence Center</h1>
              <p className="text-sm text-text-secondary mt-2 max-w-xl">
                Where spatial data works for your portfolio: structured listing dossiers now, conversational portfolio intelligence next.
              </p>
            </div>
            
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 flex-1">
              <GlassPanel className="col-span-1 lg:col-span-2 rounded-2xl border-gold-accent/20 p-6 md:p-8 flex flex-col relative overflow-hidden group">
                <div className="absolute top-0 right-0 w-64 h-64 bg-gold-accent/10 rounded-full blur-3xl -translate-y-1/2 translate-x-1/2 group-hover:bg-gold-accent/20 transition duration-200" />
                <div className="relative z-10 flex items-center gap-4 mb-6">
                  <div className="w-12 h-12 rounded-full bg-gold-accent/10 border border-gold-accent/30 flex items-center justify-center animate-pulse">
                    <Bot className="text-gold-accent" size={24} />
                  </div>
                  <div>
                    <h3 className="text-xl text-white font-medium">ScoutIt Concierge</h3>
                    <p className="text-xs text-text-secondary font-mono mt-1">Status: Coming online</p>
                  </div>
                </div>
                <div className="relative z-10 bg-black/40 rounded-xl border border-white/5 p-4 flex-1 flex flex-col">
                  <div className="flex-1 overflow-y-auto mb-4 space-y-4">
                    <div className="flex gap-3">
                      <Bot className="text-gold-accent shrink-0 mt-1" size={16} />
                      <div className="bg-surface-variant/50 rounded-lg p-3 text-sm text-text-secondary border border-white/5">
                        {scoped.length > 0
                          ? `I can see ${scoped.length} ${scoped.length === 1 ? "listing" : "listings"} in your scope${weakListings.length > 0 ? `, and ${weakListings.length} ${weakListings.length === 1 ? "dossier" : "dossiers"} could use more detail` : ""}. Conversational portfolio analysis unlocks when the Concierge goes live.`
                          : "Once your portfolio has assets, I'll analyze dossiers, spot gaps, and answer questions about your scope. Conversational analysis unlocks when the Concierge goes live."}
                      </div>
                    </div>
                  </div>
                  <div className="relative">
                    <input type="text" placeholder="Portfolio Q&A unlocks when the Concierge goes live..." className="w-full bg-surface border border-white/10 rounded-lg px-4 py-3 text-base md:text-sm text-white focus:outline-none focus:border-gold-accent/50 transition" disabled />
                    <button
                      aria-label="Open (not available yet)"
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-text-secondary hover:text-white"
                      disabled
                    >
                      <ArrowRight size={16} />
                    </button>
                  </div>
                </div>
              </GlassPanel>

              <div className="col-span-1 flex flex-col gap-6">
                <GlassPanel className="rounded-2xl border-white/5 p-6 hover:border-gold-accent/20 transition">
                  <h4 className="text-white font-medium text-sm mb-4">Automated Drafting Queue</h4>
                  {scoped.filter((l) => l.pipelineStatus === "ai_drafting").length > 0 ? (
                    <div className="space-y-4">
                      {scoped.filter((l) => l.pipelineStatus === "ai_drafting").slice(0, 4).map((l) => (
                        <div key={l.id}>
                          <div className="flex justify-between text-xs mb-1.5">
                            <span className="text-white truncate pr-2">{l.title}</span>
                            <span className="text-gold-accent font-mono shrink-0">Drafting</span>
                          </div>
                          <div className="w-full bg-black/50 h-1.5 rounded-full overflow-hidden">
                            <div className="bg-gold-accent h-full rounded-full w-1/2 animate-pulse" />
                          </div>
                          <div className="text-[12px] text-text-secondary mt-1">Queued for the ScoutIt team</div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-text-secondary leading-relaxed py-4">
                      Queue is empty. When a listing enters automated drafting, its progress shows here.
                    </p>
                  )}
                </GlassPanel>

                <GlassPanel className="flex-1 rounded-2xl border-white/5 p-6 flex flex-col justify-between group hover:border-gold-accent/20 transition">
                  <div>
                    <h4 className="text-white font-medium text-sm mb-2">Market Reports</h4>
                    <p className="text-xs text-text-secondary">Automated comp analysis from verified closings in your zones, switching on once enough market data accumulates.</p>
                  </div>
                  <div className="text-text-secondary text-[12px] font-mono uppercase tracking-widest">
                    Coming online
                  </div>
                </GlassPanel>
              </div>
            </div>
          </div>
        ) : (
          <div className="animate-in fade-in slide-in-from-bottom-4 duration-200 fill-mode-both h-full flex flex-col gap-6">
            <div>
              <span className="font-label-caps text-[12px] tracking-widest text-text-secondary uppercase">Enterprise Console • Settings</span>
              <h1 className="font-display-md text-3xl md:text-4xl mt-1 text-white">Administration</h1>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 flex-1">
              <div className="col-span-1 flex flex-col gap-2">
                {['Organization Profile', 'Security & Access', 'Integrations & API', 'Billing & Subscriptions', 'Audit Logs'].map((item, idx) => (
                  <button 
                    key={idx} 
                    onClick={() => setAdminActiveTab(item)}
                    className={`text-left px-4 py-3 rounded-lg text-sm transition ${adminActiveTab === item ? 'bg-white/10 text-white font-medium' : 'text-text-secondary hover:bg-white/5 hover:text-white'}`}>
                    {item}
                  </button>
                ))}
              </div>

              <div className="col-span-1 md:col-span-2 flex flex-col gap-6">
                {adminActiveTab === 'Organization Profile' && (
                  <GlassPanel className="rounded-2xl border-white/5 p-6 md:p-8 animate-in fade-in">
                    <h3 className="text-lg text-white font-medium mb-6 border-b border-white/10 pb-4">Organization Profile</h3>
                    
                    <div className="space-y-6 max-w-lg">
                      <div>
                        <label className="block text-xs font-mono text-text-secondary uppercase tracking-widest mb-2">Enterprise Name</label>
                        <input 
                          type="text" 
                          value={orgName} 
                          onChange={e => setOrgName(e.target.value)}
                          placeholder="e.g. Acme Holdings"
                          className="w-full bg-black/50 border border-white/10 rounded-lg px-4 py-2 text-base md:text-sm text-white focus:outline-none focus:border-gold-accent transition placeholder:text-text-muted" 
                        />
                      </div>
                      
                      <div>
                        <label className="block text-xs font-mono text-text-secondary uppercase tracking-widest mb-2">Primary Domain</label>
                        <input 
                          type="text" 
                          value={orgDomain} 
                          onChange={e => setOrgDomain(e.target.value)}
                          placeholder="e.g. acme-holdings.com"
                          className="w-full bg-black/50 border border-white/10 rounded-lg px-4 py-2 text-base md:text-sm text-white focus:outline-none focus:border-gold-accent transition placeholder:text-text-muted" 
                        />
                      </div>

                      <div className="pt-4 border-t border-white/10 flex flex-wrap justify-end items-center gap-3">
                        <span className="font-mono text-[12px] uppercase tracking-widest text-text-secondary">Org saving opens in Phase 2</span>
                        <button
                          disabled
                          title="Organization saving opens in Phase 2. Edits stay local today."
                          className="px-6 py-2 bg-gold-accent text-black rounded-lg text-sm font-medium opacity-60 cursor-not-allowed">
                          Save Changes · Phase 2
                        </button>
                      </div>
                    </div>
                  </GlassPanel>
                )}

                {adminActiveTab === 'Security & Access' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 animate-in fade-in">
                    <GlassPanel className="rounded-2xl border-white/5 p-6 hover:border-emerald-500/20 transition">
                      <div className="flex items-center justify-between mb-2">
                        <h4 className="text-white font-medium text-sm">Security</h4>
                        <span className="text-[12px] font-mono uppercase tracking-wider text-text-muted bg-white/5 px-2 py-0.5 rounded">Phase 2</span>
                      </div>
                      <p className="text-xs text-text-secondary mb-4">Require Two-Factor Authentication for all team members.</p>
                      <div className="flex items-center gap-2 w-fit text-left min-h-[44px] py-1 opacity-70 cursor-not-allowed" title="2FA policy enforcement opens in Phase 2">
                        <div className="w-8 h-4 rounded-full relative transition duration-300 bg-emerald-500/20">
                          <div className="absolute top-0 bottom-0 w-4 rounded-full shadow-lg transition duration-300 right-0 bg-emerald-500 scale-110 shadow-[0_0_10px_color-mix(in_srgb,var(--green)_50%,transparent)]" />
                        </div>
                        <span className="text-xs text-emerald-400">
                          Enforced · Phase 2
                        </span>
                      </div>
                    </GlassPanel>

                    <GlassPanel
                      onClick={() => setAdminActiveTab("Integrations & API")}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setAdminActiveTab("Integrations & API");
                        }
                      }}
                      className="rounded-2xl border-white/5 p-6 hover:border-white/20 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-accent/70"
                    >
                      <h4 className="text-white font-medium text-sm mb-2 flex justify-between items-center">
                        Integration Endpoints
                        <ArrowRight size={14} className="text-text-secondary" />
                      </h4>
                      <p className="text-xs text-text-secondary mb-4">Manage webhooks and external data connectors.</p>
                      <div className="text-xs font-mono text-text-secondary bg-black/50 px-2 py-1 rounded inline-block">Active · Enterprise Gate</div>
                    </GlassPanel>
                  </div>
                )}

                {adminActiveTab !== 'Organization Profile' && adminActiveTab !== 'Security & Access' && (
                  <GlassPanel className="rounded-2xl border-white/5 p-6 md:p-8 flex flex-col items-center justify-center text-center animate-in fade-in min-h-[300px]">
                    <Settings size={32} className="text-white/70 mb-4" />
                    <h3 className="text-lg text-white font-medium mb-2">{adminActiveTab}</h3>
                    <p className="text-sm text-text-secondary max-w-sm">This module is scheduled for upcoming enterprise release.</p>
                  </GlassPanel>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
}
