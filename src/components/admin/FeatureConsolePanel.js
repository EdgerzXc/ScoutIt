"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { supabase } from "@/lib/supabaseClient";
import { ShieldAlert, Lock, Unlock, Bot, Brain, AlertTriangle, RefreshCw, CheckCircle2, XCircle } from "lucide-react";
import { sanitizeError } from "@/lib/sanitizeError";
import InfoTip from "@/components/ui/InfoTip";
import { useModalDialog } from "@/components/ui/useModalDialog";
import entrance from "@/components/ui/OverlayEntrance.module.css";
import {
  MONETIZATION_PHASES,
  PIONEER_ACCESS_BADGE_TEXT,
  UNIVERSE_MONTHLY_PRICE_LABEL,
  resolveMonetizationPhase,
  setRuntimeMonetizationPhase,
  syncMonetizationPhaseFromFlags,
} from "@/lib/monetizationGate";

export default function FeatureConsolePanel() {
  const [flags, setFlags] = useState([]);
  const [monetizationPhase, setMonetizationPhase] = useState(() => resolveMonetizationPhase());
  const [loading, setLoading] = useState(true);
  const [updatingId, setUpdatingId] = useState(null);
  const [message, setMessage] = useState(null);

  // Caution modal state for global_read_only switch
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [pendingFlagToggle, setPendingFlagToggle] = useState(null);
  const confirmDialogRef = useRef(null);
  const closeConfirmModal = useCallback(() => {
    setConfirmModalOpen(false);
    setPendingFlagToggle(null);
  }, []);
  useModalDialog(confirmDialogRef, { active: confirmModalOpen && mounted, onClose: closeConfirmModal });

  const authHeaders = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    const token = session?.access_token;
    return { "Content-Type": "application/json", "Authorization": token ? `Bearer ${token}` : "" };
  }, []);

  const fetchFlags = useCallback(async () => {
    setLoading(true);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/feature-flags", { headers: await authHeaders() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to load feature flags.");
      const loadedFlags = data.flags || [];
      setFlags(loadedFlags);
      const resolved = data.monetizationPhase
        ? setRuntimeMonetizationPhase(data.monetizationPhase)
        : syncMonetizationPhaseFromFlags(loadedFlags);
      if (resolved) setMonetizationPhase(resolved);
    } catch (err) {
      console.error(err);
      setMessage({ type: "error", text: sanitizeError(err, "Could not load feature flags.") });
    } finally {
      setLoading(false);
    }
  }, [authHeaders]);

  useEffect(() => {
    fetchFlags();
  }, [fetchFlags]);

  const handleToggleClick = (flag) => {
    const nextState = !flag.is_enabled;
    // If activating global_read_only, trigger confirmation modal first
    if (flag.id === "global_read_only" && nextState === true) {
      setPendingFlagToggle({ flagId: flag.id, isEnabled: true });
      setConfirmModalOpen(true);
    } else {
      executeToggle(flag.id, nextState);
    }
  };

  const executePaywallPhaseChange = async (targetPhase) => {
    setUpdatingId("paywall_master_gate");
    setMessage(null);
    try {
      const res = await fetch("/api/admin/feature-flags", {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({ action: "set_paywall_phase", phase: targetPhase }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to switch paywall gate.");

      const nextPhase = data.monetizationPhase || targetPhase;
      const isEnforced = nextPhase === MONETIZATION_PHASES.PRODUCTION_ENFORCED;
      const nowIso = new Date().toISOString();

      setRuntimeMonetizationPhase(nextPhase);
      setMonetizationPhase(nextPhase);
      setFlags((prev) =>
        prev.map((f) => {
          if (f.id === "monetization_enforced") return { ...f, is_enabled: isEnforced, updated_at: nowIso };
          if (f.id === "pre_launch_free_mode") return { ...f, is_enabled: !isEnforced, updated_at: nowIso };
          return f;
        })
      );
      setMessage({
        type: "success",
        text: isEnforced
          ? `Paywall Gate switched ON (${MONETIZATION_PHASES.PRODUCTION_ENFORCED}). Universe tier (${UNIVERSE_MONTHLY_PRICE_LABEL}), listing caps (1/5/20/∞), and paid Connects are now enforced.`
          : `Paywall Gate switched OFF (${MONETIZATION_PHASES.PILOT_ZERO_PAYWALL}). ${PIONEER_ACCESS_BADGE_TEXT} is now active across the site.`,
      });
    } catch (err) {
      console.error(err);
      setMessage({ type: "error", text: sanitizeError(err, "Failed to switch paywall gate.") });
    } finally {
      setUpdatingId(null);
    }
  };

  const executeToggle = async (flagId, isEnabled) => {
    setUpdatingId(flagId);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/feature-flags", {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({ flagId, isEnabled }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to update feature flag.");

      const nowIso = new Date().toISOString();
      if (data.monetizationPhase) {
        const isEnforced = data.monetizationPhase === MONETIZATION_PHASES.PRODUCTION_ENFORCED;
        setRuntimeMonetizationPhase(data.monetizationPhase);
        setMonetizationPhase(data.monetizationPhase);
        setFlags((prev) =>
          prev.map((f) => {
            if (f.id === "monetization_enforced") return { ...f, is_enabled: isEnforced, updated_at: nowIso };
            if (f.id === "pre_launch_free_mode") return { ...f, is_enabled: !isEnforced, updated_at: nowIso };
            return f;
          })
        );
      } else {
        setFlags((prev) =>
          prev.map((f) => (f.id === flagId ? { ...f, is_enabled: isEnabled, updated_at: nowIso } : f))
        );
      }
      setMessage({
        type: "success",
        text: `Flag "${flagId}" toggled ${isEnabled ? "ON" : "OFF"} successfully.`,
      });
    } catch (err) {
      console.error(err);
      setMessage({ type: "error", text: sanitizeError(err, "Failed to toggle switch.") });
    } finally {
      setUpdatingId(null);
      setConfirmModalOpen(false);
      setPendingFlagToggle(null);
    }
  };

  const getFlagIcon = (id) => {
    switch (id) {
      case "global_read_only":
        return <ShieldAlert size={20} className="text-red-400" />;
      case "monetization_enforced":
        return <Lock size={20} className="text-gold-accent" />;
      case "pre_launch_free_mode":
        return <Unlock size={20} className="text-gold-accent" />;
      case "ai_search":
        return <Bot size={20} style={{ color: "var(--green)" }} />;
      case "deep_intel":
        return <Brain size={20} className="text-purple-400" />;
      default:
        return <RefreshCw size={20} className="text-text-muted" />;
    }
  };

  const isPaywallEnforced = monetizationPhase === MONETIZATION_PHASES.PRODUCTION_ENFORCED;
  const isSwitchingPaywall =
    updatingId === "paywall_master_gate" ||
    updatingId === "monetization_enforced" ||
    updatingId === "pre_launch_free_mode";

  return (
    <div className="feature-console-panel space-y-6">
      {/* Header info */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-surface border border-gold-accent/20 rounded-xl">
        <div>
          <h2 className="text-base font-semibold text-on-surface flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-gold-accent" />
            Live Feature & Kill-Switch Console
            <InfoTip tipId="adminKillSwitches" label="About system switches" />
          </h2>
          <p className="text-xs text-text-secondary mt-1">
            Real-time system controls. Toggles update site behavior across database endpoints immediately.
          </p>
        </div>
        <button
          type="button"
          onClick={fetchFlags}
          disabled={loading}
          className="min-h-11 px-3 py-1.5 bg-surface-alt hover:bg-surface text-xs text-text-secondary rounded border border-surface-variant transition flex items-center gap-1.5"
        >
          <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
          Refresh Status
        </button>
      </div>

      {/* Alert toast */}
      {message && (
        <div
          role={message.type === "error" ? "alert" : "status"}
          className={`p-3 rounded-lg text-xs font-medium flex items-center gap-2 ${
            message.type === "success"
              ? "bg-success/10 border border-success/30 text-success"
              : "bg-error/10 border border-error/30 text-error"
          }`}
        >
          {message.type === "success" ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
          <span>{message.text}</span>
        </div>
      )}

      {/* 1-Click Master Paywall Gate Card */}
      <div
        data-testid="paywall-gate-master-card"
        className="p-5 md:p-6 rounded-xl border border-gold-accent/40 bg-surface shadow-[0_0_24px_rgba(var(--accent-rgb),0.1)] space-y-4"
      >
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-gold-accent/40 bg-gold-accent/10 font-mono text-[12px] font-bold uppercase tracking-widest text-gold-accent">
                {isPaywallEnforced ? <Lock size={13} /> : <Unlock size={13} />}
                <span>
                  {isPaywallEnforced
                    ? `PAYWALL ON // PRODUCTION ENFORCED (${UNIVERSE_MONTHLY_PRICE_LABEL})`
                    : PIONEER_ACCESS_BADGE_TEXT}
                </span>
              </span>
              <span className="font-mono text-[12px] uppercase tracking-widest text-text-secondary">
                Phase: {monetizationPhase}
              </span>
            </div>
            <h3 className="text-base font-bold text-on-surface">
              Phased Paywall Gate: Master 1-Click Switch
            </h3>
            <p className="text-xs text-text-secondary max-w-2xl leading-relaxed">
              {isPaywallEnforced
                ? `Commercial monetization is ACTIVE. Off-Market Vault requires Universe tier (${UNIVERSE_MONTHLY_PRICE_LABEL}), owner active listing quotas (1, 5, 20, ∞) and atomic quota swaps are enforced, and Connects spend is required.`
                : "North Star Zero-Paywall mode is ACTIVE. Visitors and owners can explore the Off-Market Vault, Connects, and cloud storage with zero hard billing barriers while simulated checkout conversion intents are logged."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="paywall-gate-zero-btn"
              disabled={isSwitchingPaywall || !isPaywallEnforced}
              onClick={() => executePaywallPhaseChange(MONETIZATION_PHASES.PILOT_ZERO_PAYWALL)}
              className={`min-h-11 px-4 py-2.5 rounded-lg font-mono text-[12px] uppercase tracking-wider font-bold transition flex items-center gap-2 border ${
                !isPaywallEnforced
                  ? "bg-[var(--accent-fill)] text-[var(--on-accent)] border-gold-accent cursor-default"
                  : "bg-background text-text-secondary border-surface-variant hover:border-gold-accent/50 hover:text-on-surface"
              }`}
            >
              <Unlock size={14} />
              Paywall OFF (Free Launch)
            </button>
            <button
              type="button"
              data-testid="paywall-gate-enforced-btn"
              disabled={isSwitchingPaywall || isPaywallEnforced}
              onClick={() => executePaywallPhaseChange(MONETIZATION_PHASES.PRODUCTION_ENFORCED)}
              className={`min-h-11 px-4 py-2.5 rounded-lg font-mono text-[12px] uppercase tracking-wider font-bold transition flex items-center gap-2 border ${
                isPaywallEnforced
                  ? "bg-[var(--accent-fill)] text-[var(--on-accent)] border-gold-accent cursor-default"
                  : "bg-background text-text-secondary border-surface-variant hover:border-gold-accent/50 hover:text-on-surface"
              }`}
            >
              <Lock size={14} />
              Paywall ON (Enforce Billing)
            </button>
          </div>
        </div>
      </div>

      {/* Flag Grid */}
      {loading ? (
        <div className="p-8 text-center text-xs text-text-muted bg-surface border border-surface-variant rounded-xl">
          Scanning system kill-switches...
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {flags.map((flag) => {
            const isDanger = flag.id === "global_read_only";
            const isActive = flag.is_enabled;

            return (
              <div
                key={flag.id}
                className={`p-5 rounded-xl border transition-all relative overflow-hidden flex flex-col justify-between ${
                  isDanger && isActive
                    ? "bg-error/10 border-red-500/60 shadow-[0_0_20px_var(--red-dim)]"
                    : isActive
                    ? "bg-surface border-gold-accent/40 shadow-[0_0_15px_rgba(var(--accent-rgb),0.08)]"
                    : "bg-background border-surface-variant opacity-75"
                }`}
              >
                {/* Top Row: Icon + Title + Switch */}
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-3">
                      <div
                        className={`p-2.5 rounded-lg border ${
                          isDanger && isActive
                            ? "bg-error/10 border-red-500/30"
                            : isActive
                            ? "bg-gold-accent/10 border-gold-accent/30"
                            : "bg-surface-alt border-surface-variant"
                        }`}
                      >
                        {getFlagIcon(flag.id)}
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-on-surface flex items-center gap-2">
                          {flag.name}
                          {isDanger && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[12px] font-mono tracking-wider uppercase rounded bg-error/15 text-error border border-error/30">
                              SAFETY CRITICAL
                              <InfoTip tipId="adminGlobalReadOnly" label="About read-only mode" />
                            </span>
                          )}
                        </h4>
                        <span className="text-[12px] font-mono text-text-muted uppercase tracking-widest">
                          ID: {flag.id}
                        </span>
                      </div>
                    </div>

                    {/* Interactive Toggle Switch */}
                    <button
                      type="button"
                      onClick={() => handleToggleClick(flag)}
                      disabled={updatingId === flag.id}
                      className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                        isActive
                          ? isDanger
                            ? "bg-red-600"
                            : "bg-gold-accent"
                          : "bg-surface-variant"
                      }`}
                      role="switch"
                      aria-checked={isActive}
                      aria-label={`${flag.name}: ${isActive ? "on" : "off"}`}
                    >
                      <span
                        aria-hidden="true"
                        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                          isActive ? "translate-x-5" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  <p className="text-xs text-text-secondary leading-relaxed mb-4">
                    {flag.description}
                  </p>
                </div>

                {/* Bottom Row: Status Badge */}
                <div className="pt-3 border-t border-surface-variant flex items-center justify-between text-[12px]">
                  <span className="text-text-muted font-mono">
                    State:{" "}
                    <strong
                      className={`font-semibold ${
                        isActive
                          ? isDanger
                            ? "text-error"
                            : "text-gold-accent"
                          : "text-text-muted"
                      }`}
                    >
                      {isActive ? (isDanger ? "EMERGENCY FROZEN" : "ACTIVE / ON") : "OFF / DISABLED"}
                    </strong>
                  </span>
                  {flag.updated_at && (
                    <span className="text-[12px] text-text-muted font-mono">
                      Updated {new Date(flag.updated_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Caution Confirmation Modal for Emergency Read-Only Mode */}
      {confirmModalOpen && mounted && createPortal(
        <div
          className="fixed inset-0 z-[1100] flex items-center justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-sm motion-safe:animate-fadeIn"
          style={{ background: "var(--modal-scrim)" }}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              closeConfirmModal();
            }
          }}
        >
          <div
            ref={confirmDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="emergency-modal-title"
            className={`max-w-md w-full bg-surface border-2 border-red-500/80 rounded-2xl p-6 shadow-lg space-y-4 ${entrance.panel}`}
          >
            <div className="w-12 h-12 rounded-full bg-error/10 border border-error/40 flex items-center justify-center mx-auto text-error">
              <AlertTriangle size={24} />
            </div>

            <div className="text-center space-y-2">
              <h3 id="emergency-modal-title" className="text-lg font-bold text-on-surface tracking-tight">
                PAUSE PUBLIC API WRITES?
              </h3>
              <p className="text-xs text-text-secondary leading-relaxed">
                Publishing, archiving, and deal updates will return HTTP 503 Service Unavailable. Public browsing, authentication, provider callbacks, Calendar sync, and staff flag controls remain available.
              </p>
            </div>

            <div className="p-3 bg-error/10 border border-red-500/30 rounded-lg text-[12px] text-error font-mono text-center">
              Direct Supabase writes, scheduled jobs, and Mission Control are outside this control.
            </div>

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={closeConfirmModal}
                className="flex-1 min-h-11 py-2.5 bg-surface-alt hover:bg-surface-variant text-text-secondary font-semibold text-xs rounded-xl border border-surface-variant transition-all"
              >
                CANCEL
              </button>
              <button
                type="button"
                onClick={() => {
                  if (pendingFlagToggle) {
                    executeToggle(pendingFlagToggle.flagId, pendingFlagToggle.isEnabled);
                  }
                }}
                className="flex-1 min-h-11 py-2.5 bg-red-600 hover:bg-red-500 text-white font-bold text-xs rounded-xl shadow-lg transition-all"
              >
                PAUSE WRITES
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
