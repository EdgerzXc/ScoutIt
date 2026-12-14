"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Unlock, ArrowRight, ShieldCheck } from "lucide-react";
import { getSession } from "@/lib/authClient";
import { readDevelopmentMockUser } from "@/lib/developmentMock";
import { DashboardProvider, useDashboard } from "@/context/DashboardContext";
import VerifiedWorkspaceBoundary from "@/components/auth/VerifiedWorkspaceBoundary";
import DashboardLayout from "@/components/dashboard/DashboardLayout";
import WorkspaceCommandBar from "@/components/dashboard/WorkspaceCommandBar";
import { loadDeals } from "@/lib/deals/dealsClient";
import { isPipelineRole } from "@/lib/workspaceDeck";
import {
  canAccessDashboardWorkspace,
  getHeldRoles,
  getPersistedWorkspaceRole,
  normalizeDashboardMode,
  setPersistedWorkspaceRole,
} from "@/lib/dashboardModes";

const ROLES = [
  { id: "owner", label: "Property Owner" },
  { id: "broker", label: "Accredited Broker" },
  { id: "operator", label: "Co-Operator" },
];

function OpenGateDashboardInner() {
  const { currentUser, authedFetch } = useDashboard();
  const heldRoles = getHeldRoles(currentUser);
  const lowerHeldRoles = heldRoles.map((r) => String(r || "").trim().toLowerCase());
  const availableRoles = currentUser
    ? ROLES.filter((item) => canAccessDashboardWorkspace(item.id, heldRoles))
    : ROLES;
  const availableRoleIdsKey = availableRoles.map((r) => r.id).join(",");
  const hasAvailableRole = availableRoleIdsKey.length > 0;

  const [role, setRole] = useState("owner");
  const [state, setState] = useState({ loading: true, listings: [], eligible: false, expiresAt: null });
  const [loadError, setLoadError] = useState(null);
  const [toggleError, setToggleError] = useState(null);
  const [deals, setDeals] = useState([]);
  const [dealsLoading, setDealsLoading] = useState(true);
  const [dealsError, setDealsError] = useState(false);
  const [busy, setBusy] = useState(null);
  const fetchVersionRef = useRef(0);
  const dealsVersionRef = useRef(0);

  useEffect(() => {
    const valid = availableRoleIdsKey ? availableRoleIdsKey.split(",") : [];
    if (valid.length === 0) return;

    const persisted = normalizeDashboardMode(getPersistedWorkspaceRole());
    if (persisted && valid.includes(persisted)) {
      if (role !== persisted) setRole(persisted);
      return;
    }
    if (!valid.includes(role)) {
      setRole(valid[0]);
      setPersistedWorkspaceRole(valid[0]);
    }
  }, [availableRoleIdsKey, role]);

  const resolveAuthContext = useCallback(async () => {
    const {
      data: { session },
    } = await getSession();
    const token = session?.access_token || null;
    const mockUser =
      !token && typeof window !== "undefined"
        ? readDevelopmentMockUser(localStorage, {
            nodeEnv: process.env.NODE_ENV,
            hostname: window.location.hostname,
          })
        : null;
    return { token, mockUserId: mockUser?.id || currentUser?.id || null };
  }, [currentUser?.id]);

  const fetchOpenGateState = useCallback(async () => {
    if (currentUser && !hasAvailableRole) {
      setState({ loading: false, listings: [], eligible: false, expiresAt: null });
      setLoadError(null);
      return;
    }

    const version = ++fetchVersionRef.current;
    setState((prev) => ({ ...prev, loading: true }));
    setLoadError(null);
    setToggleError(null);

    try {
      const { token, mockUserId } = await resolveAuthContext();
      if (version !== fetchVersionRef.current) return;
      if (!token && !mockUserId) {
        setState({ loading: false, listings: [], eligible: false, expiresAt: null });
        setLoadError("Sign in to manage Open Gate.");
        return;
      }

      const response = await authedFetch(`/api/dashboard/open-gate?role=${encodeURIComponent(role)}`, {
        cache: "no-store",
      });
      const data = await response.json().catch(() => ({}));
      if (version !== fetchVersionRef.current) return;

      if (!response.ok) {
        setState({ loading: false, listings: [], eligible: false, expiresAt: null });
        setLoadError(data.error || "Open Gate is unavailable right now.");
        return;
      }

      setState({
        loading: false,
        eligible: Boolean(data.eligible),
        expiresAt: data.expiresAt || null,
        listings: Array.isArray(data.listings) ? data.listings : [],
      });
    } catch {
      if (version !== fetchVersionRef.current) return;
      setState({ loading: false, listings: [], eligible: false, expiresAt: null });
      setLoadError("Could not reach Open Gate. Check your connection and retry.");
    }
  }, [authedFetch, currentUser, hasAvailableRole, resolveAuthContext, role]);

  const fetchOpenGateDeals = useCallback(async () => {
    const version = ++dealsVersionRef.current;
    setDealsLoading(true);
    setDealsError(false);

    try {
      const { token, mockUserId } = await resolveAuthContext();
      if (version !== dealsVersionRef.current) return;
      if (!token && !mockUserId) {
        setDeals([]);
        setDealsLoading(false);
        return;
      }
      const dealsResult = await loadDeals({ mockUserId: token ? null : mockUserId });
      if (version !== dealsVersionRef.current) return;
      setDeals(Array.isArray(dealsResult) ? dealsResult : []);
    } catch {
      if (version !== dealsVersionRef.current) return;
      setDeals([]);
      setDealsError(true);
    } finally {
      if (version === dealsVersionRef.current) {
        setDealsLoading(false);
      }
    }
  }, [resolveAuthContext]);

  useEffect(() => {
    fetchOpenGateState();
    return () => {
      fetchVersionRef.current += 1;
    };
  }, [fetchOpenGateState]);

  useEffect(() => {
    fetchOpenGateDeals();
    return () => {
      dealsVersionRef.current += 1;
    };
  }, [fetchOpenGateDeals]);

  async function toggle(listing) {
    const key = `${listing.id}:${listing.unitId || ""}`;
    setBusy(key);
    setToggleError(null);
    try {
      const { token, mockUserId } = await resolveAuthContext();
      if (!token && !mockUserId) {
        throw new Error("Sign in to update Open Gate.");
      }
      const response = await authedFetch("/api/dashboard/open-gate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          propertyId: listing.id,
          unitId: listing.unitId,
          role,
          enabled: !listing.enabled,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not update listing gate.");
      setState((previous) => ({
        ...previous,
        listings: previous.listings.map((item) =>
          item.id === listing.id && item.unitId === listing.unitId
            ? { ...item, enabled: data.enabled }
            : item
        ),
      }));
    } catch (error) {
      setToggleError(error?.message || "Could not update listing gate.");
    } finally {
      setBusy(null);
    }
  }

  const openGateDeals = deals.filter((d) => Boolean(d?.open_gate_inbound));
  const enabledCount = (state.listings || []).filter((l) => l.enabled).length;
  const commandBarMode = isPipelineRole(heldRoles)
    ? (lowerHeldRoles.includes("owner") ? "owner" : "broker")
    : "buyer";

  return (
    <DashboardLayout>
      <div className="mx-auto max-w-5xl space-y-6 px-4 sm:px-6 md:px-8 pt-4 pb-36 sm:pb-24 text-on-surface w-full overflow-x-hidden min-w-0">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="mb-2">
              <Link
                href="/settings#open-gate"
                className="min-h-11 inline-flex items-center gap-1.5 font-mono text-xs uppercase tracking-wider text-text-secondary hover:text-gold-accent transition"
              >
                <span>← Back to Settings</span>
              </Link>
            </div>
            <h1 className="mt-1 font-headline-editorial text-3xl md:text-4xl text-on-surface break-words">
              Open Gate
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-text-secondary leading-relaxed break-words">
              Open Gate lets verified buyers contact you for 0 Connects.
            </p>
          </div>
        </div>

        <div className="w-full md:max-w-xl">
          <WorkspaceCommandBar active={null} mode={commandBarMode} />
        </div>

        <section aria-label="Open Gate eligibility" className="rounded-xl border border-surface-variant bg-surface/90 p-4">
          <h2 className="font-mono text-xs uppercase tracking-wider text-text-secondary">Eligibility</h2>
          <p className="mt-1 inline-flex items-center gap-2 text-sm font-semibold text-gold-accent">
            <ShieldCheck size={16} className="shrink-0" aria-hidden="true" />
            {state.loading
              ? "Checking eligibility..."
              : loadError
                ? "Eligibility unavailable"
                : state.eligible
                  ? (state.expiresAt ? `Active until ${new Date(state.expiresAt).toLocaleDateString()}` : "Active")
                  : "Enterprise required to open a gate"}
          </p>
          <p className="mt-1 text-xs text-text-secondary">Contact details unlock after you accept an inquiry.</p>
        </section>

        {/* Role Selector */}
        <div className="pt-2">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 w-full" role="group" aria-label="Choose your Open Gate role">
            {availableRoles.map((item) => {
              const active = role === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setRole(item.id);
                    setPersistedWorkspaceRole(item.id);
                    setToggleError(null);
                  }}
                  aria-pressed={active}
                  className={`min-h-11 rounded-xl border px-4 py-2 font-mono text-xs uppercase tracking-wider transition inline-flex items-center justify-center text-center ${
                    active
                      ? "border-gold-accent bg-gold-accent text-background font-bold shadow-[0_0_12px_rgba(var(--accent-rgb),0.3)]"
                      : "border-surface-variant bg-surface-alt text-text-secondary hover:text-on-surface hover:border-gold-accent/40"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
          {currentUser && availableRoles.length === 0 && (
            <p className="mt-3 rounded-xl border border-dashed border-surface-variant bg-surface/50 p-4 text-xs text-text-secondary">
              Activate Owner, Broker, or Co-Operator in Settings to configure Open Gate routing on managed properties.
            </p>
          )}
        </div>

        {loadError && (
          <div
            role="alert"
            className="rounded-xl border border-error/40 bg-error/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <p className="text-sm text-error">{loadError}</p>
            <button
              type="button"
              onClick={fetchOpenGateState}
              className="min-h-11 px-4 py-2 rounded-xl border border-gold-accent/40 bg-gold-accent text-background font-mono text-xs font-bold uppercase tracking-wider hover:opacity-95 transition shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        {toggleError && (
          <div
            role="alert"
            className="rounded-xl border border-error/40 bg-error/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <p className="text-sm text-error">{toggleError}</p>
            <button
              type="button"
              onClick={() => setToggleError(null)}
              className="min-h-11 px-4 py-2 rounded-xl border border-surface-variant bg-surface-alt text-on-surface font-mono text-xs uppercase tracking-wider hover:border-gold-accent/40 transition shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {state.loading ? (
          <div className="space-y-3" aria-busy="true">
            {[1, 2].map((n) => (
              <div
                key={n}
                className="h-20 rounded-xl border border-surface-variant bg-surface/60 animate-pulse"
              />
            ))}
          </div>
        ) : (
          <div className="space-y-3">
            {state.listings.map((listing) => {
              const key = `${listing.id}:${listing.unitId || ""}`;
              return (
                <article
                  key={key}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl border border-surface-variant bg-surface/90 p-5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-gold-accent/15 border border-gold-accent/35 font-mono text-xs uppercase tracking-wider text-gold-accent">
                        {role.toUpperCase()} GATE
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded font-mono text-xs uppercase tracking-wider border ${
                          listing.enabled
                            ? "bg-success/15 border-success/40 text-success"
                            : "bg-surface-alt border-surface-variant text-text-secondary"
                        }`}
                      >
                        {listing.enabled ? "Open · 0 Connects" : "1 Connect required"}
                      </span>
                    </div>
                    <h2 className="mt-2 font-working-title text-lg font-semibold text-on-surface break-words [overflow-wrap:anywhere]">
                      {listing.title}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggle(listing)}
                    disabled={busy === key || (!state.eligible && !listing.enabled)}
                    className={`min-h-11 w-full sm:w-auto shrink-0 rounded-xl border px-4 py-2 font-mono text-xs font-semibold uppercase tracking-wider transition disabled:opacity-50 inline-flex items-center justify-center gap-1.5 ${
                      listing.enabled
                        ? "border-surface-variant bg-surface-alt text-on-surface hover:border-gold-accent/40"
                        : "border-gold-accent bg-gold-accent text-background hover:opacity-95"
                    }`}
                  >
                    <Unlock size={14} aria-hidden="true" />
                    <span>{listing.enabled ? "Close Gate" : "Open Gate"}</span>
                  </button>
                </article>
              );
            })}
            {!loadError && state.listings.length === 0 && (
              <div className="rounded-xl border border-dashed border-surface-variant bg-surface/50 p-6 text-center">
                <p className="font-working-title text-base font-semibold text-on-surface">
                  No eligible listings or units for the {role} lens yet
                </p>
                <p className="mt-1 text-xs text-text-secondary max-w-md mx-auto">
                  Publish a property as an Owner, secure an active Broker mandate, or accept an Operator unit delegation to configure Open Gate on that listing.
                </p>
              </div>
            )}
          </div>
        )}

        <section aria-label="Open Gate activity" className="grid grid-cols-2 gap-3">
          <div className="rounded-xl border border-surface-variant bg-surface/90 p-4">
            <p className="font-mono text-xs uppercase text-text-secondary">Open listings</p>
            <p className="mt-1 font-mono text-xl tabular-nums text-gold-bright">
              {state.loading || loadError ? "—" : `${enabledCount} / ${state.listings.length}`}
            </p>
          </div>
          <div className="rounded-xl border border-surface-variant bg-surface/90 p-4">
            <p className="font-mono text-xs uppercase text-text-secondary">Open Gate leads</p>
            <p className="mt-1 font-mono text-xl tabular-nums text-on-surface">
              {dealsLoading || dealsError ? "—" : openGateDeals.length}
            </p>
          </div>
        </section>

        {dealsError && (
          <div
            role="alert"
            className="rounded-xl border border-error/40 bg-error/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <p className="text-sm text-error">Could not load Open Gate inbound leads.</p>
            <button
              type="button"
              onClick={fetchOpenGateDeals}
              className="min-h-11 px-4 py-2 rounded-xl border border-gold-accent/40 bg-gold-accent text-background font-mono text-xs font-bold uppercase tracking-wider hover:opacity-95 transition shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        {/* Recent Open Gate Leads routed to CRM & Inbox */}
        {!dealsLoading && !dealsError && openGateDeals.length > 0 && (
          <section className="rounded-2xl border border-surface-variant bg-surface/90 p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <span className="font-mono text-xs uppercase tracking-widest text-gold-accent">
                  OPEN GATE INBOUND PIPELINE
                </span>
                <h2 className="font-working-title text-lg font-semibold text-on-surface">
                  Recent Free-Inbound Inquiries ({openGateDeals.length})
                </h2>
              </div>
              <Link
                href="/dashboard/crm"
                className="min-h-11 px-3.5 py-2 rounded-xl border border-gold-accent/40 bg-gold-accent/10 text-gold-accent font-mono text-xs uppercase tracking-wider inline-flex items-center gap-1.5"
              >
                <span>View in CRM</span>
                <ArrowRight size={13} aria-hidden="true" />
              </Link>
            </div>
            <div className="divide-y divide-surface-variant/60">
              {openGateDeals.slice(0, 5).map((deal) => (
                <div key={deal.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-gold-accent/15 border border-gold-accent/35 font-mono text-xs font-semibold uppercase tracking-wider text-gold-accent">
                        {deal.intentBadge || "OPEN GATE INQUIRY"}
                      </span>
                      <span className="font-mono text-xs uppercase text-text-secondary">
                        Status: {deal.status}
                      </span>
                    </div>
                    <p className="mt-1 font-working-title text-sm font-semibold text-on-surface truncate">
                      {deal.intentSummary || deal.propertyTitle}
                    </p>
                    <p className="text-xs text-text-secondary truncate">
                      From: {deal.otherParty}
                    </p>
                  </div>
                  <Link
                    href={`/dashboard/inbox?dealId=${encodeURIComponent(deal.id)}`}
                    className="min-h-11 w-full sm:w-auto px-3.5 py-2 rounded-xl border border-surface-variant bg-surface-alt hover:border-gold-accent/40 font-mono text-xs uppercase tracking-wider text-on-surface inline-flex items-center justify-center gap-1.5 shrink-0"
                  >
                    <span>Open in Inbox</span>
                    <ArrowRight size={13} aria-hidden="true" />
                  </Link>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </DashboardLayout>
  );
}

export default function OpenGateDashboard() {
  return (
    <DashboardProvider>
      <VerifiedWorkspaceBoundary>
        <OpenGateDashboardInner />
      </VerifiedWorkspaceBoundary>
    </DashboardProvider>
  );
}
