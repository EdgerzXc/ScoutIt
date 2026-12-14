"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { getSession } from "@/lib/authClient";
import { useModalDialog } from "@/components/ui/useModalDialog";
import { parseRetryAfterSeconds } from "@/lib/cms/publicCatalog";
import { ShieldCheck, Award, Copy, Check, Lock, ChevronDown, ChevronUp, Flag, X } from "lucide-react";
import { generateResidentPassport, PASSPORT_SCOPES } from "@/lib/scoring/residentPassport";

/**
 * ═══════════════════════════════════════════════════════════════════════
 * A-182: RESIDENT PASSPORT HUD CARD (LUXURY DARK UI)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Displays the verified Resident Passport & Tenancy Credential on user
 * profiles and dashboards.
 *
 * Enforces:
 * - Honest Blank Rule: Shows neutral "[First-Time Verified Seeker]" badge
 *   without penalizing new users with artificial 0% or 0/5 grades.
 * - Consented Selective Disclosure (RA 10173): User controls when to generate
 *   and attach verified credentials to specific inquiries/deals.
 * - ScoutIt Dark-Luxury Design DNA: 95% black, amber gold accents, mono metrics.
 */
export default function ResidentPassportCard({
  userProfile = {},
  transactionCount = 0,
  reviews = [],
  activeDealId = null,
}) {
  const [showVectors, setShowVectors] = useState(false);
  const [copiedConsent, setCopiedConsent] = useState(false);
  const [remotePassport, setRemotePassport] = useState(null);
  const [showDisputeModal, setShowDisputeModal] = useState(false);
  const [disputeReviewId, setDisputeReviewId] = useState("");
  const [disputeReason, setDisputeReason] = useState("");
  const [disputeStatus, setDisputeStatus] = useState(null);
  const [mounted, setMounted] = useState(false);
  const disputeDialogRef = useRef(null);
  const copyTimerRef = useRef(null);
  const closeTimerRef = useRef(null);

  useEffect(() => {
    setMounted(true);
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  const handleCloseDisputeModal = useCallback(() => {
    if (disputeStatus?.loading) return;
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    setShowDisputeModal(false);
    setDisputeStatus(null);
  }, [disputeStatus?.loading]);

  useModalDialog(disputeDialogRef, { active: showDisputeModal, onClose: handleCloseDisputeModal });

  // If explicit props are provided, use in-memory generation; otherwise fetch from live API
  const hasExplicitProps = Boolean(
    userProfile && (userProfile.id || userProfile.full_name || transactionCount > 0 || reviews.length > 0)
  );

  useEffect(() => {
    if (hasExplicitProps) return;
    let cancelled = false;

    (async () => {
      try {
        const { data: { session } = {} } = await getSession().catch(() => ({ data: {} }));
        const headers = session?.access_token
          ? { Authorization: `Bearer ${session.access_token}` }
          : undefined;
        const res = await fetch("/api/user/resident-passport?scope=consented_application", {
          headers,
        });
        if (!res.ok) return;
        const data = await res.json().catch(() => ({}));
        if (!cancelled && data?.passport) {
          setRemotePassport(data.passport);
        }
      } catch {
        // Non-blocking fallback to computed Honest Blank summary
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [hasExplicitProps]);

  // Generate private passport summary (or use remote live data)
  const passport = remotePassport || generateResidentPassport({
    userProfile,
    transactionCount,
    reviews,
    scope: PASSPORT_SCOPES.CONSENTED_APPLICATION,
    consentedTargetDealId: activeDealId,
  });

  const handleCopyConsentedToken = async () => {
    const shareablePayload = {
      type: "SCOUTIT_RESIDENT_PASSPORT",
      badge: passport.displayBadge,
      tier: passport.tier,
      isHonestBlank: passport.isHonestBlank,
      verifiedTransactions: passport.verifiedTransactions,
      compositeScore: passport.compositeScore,
      vectorBreakdown: passport.vectorBreakdown,
      kycVerified: passport.isKycVerified,
      consentedDealId: activeDealId || "direct_inquiry",
      timestamp: new Date().toISOString(),
      statute: "RA 10173 Consented Tenant Credential",
    };

    try {
      await navigator.clipboard.writeText(JSON.stringify(shareablePayload, null, 2));
      setCopiedConsent(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedConsent(false), 2500);
    } catch {
      // clipboard fallback
    }
  };

  const handleDisputeSubmit = async (e) => {
    e.preventDefault();
    if (!disputeReviewId.trim() || disputeStatus?.loading) return;
    setDisputeStatus({ loading: true, msg: "Quarantining review & filing with Trust & Safety...", ok: false });
    try {
      const { data: { session } = {} } = await getSession().catch(() => ({ data: {} }));
      const headers = { "Content-Type": "application/json" };
      if (session?.access_token) {
        headers.Authorization = `Bearer ${session.access_token}`;
      }
      const res = await fetch(`/api/reviews/${encodeURIComponent(disputeReviewId.trim())}/dispute`, {
        method: "POST",
        headers,
        body: JSON.stringify({ reason: disputeReason.trim() || "Party flagged review for Trust & Safety arbitration" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401) throw new Error("Please sign in again to file a dispute.");
        if (res.status === 429) {
          const wait = parseRetryAfterSeconds(res.headers?.get?.("retry-after"));
          throw new Error(wait ? `Too many requests right now. Wait ${wait}s and try again.` : "Too many requests right now. Wait a moment and try again.");
        }
        throw new Error(data?.error || "Dispute filing failed");
      }
      setDisputeStatus({
        loading: false,
        msg: "Review placed on DISPUTED_HOLD. Quarantined from your score and forwarded to Mission Control.",
        ok: true,
      });
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
      closeTimerRef.current = setTimeout(() => {
        setShowDisputeModal(false);
        setDisputeStatus(null);
        setDisputeReviewId("");
        setDisputeReason("");
      }, 3500);
    } catch (err) {
      setDisputeStatus({ loading: false, msg: err.message, ok: false });
    }
  };

  return (
    <div className="w-full bg-surface border border-surface-variant rounded-lg p-5 flex flex-col gap-4 shadow-xl relative">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 border-b border-surface-variant pb-3">
        <div className="flex items-center gap-2.5">
          <ShieldCheck size={18} className="text-gold-accent shrink-0" />
          <span className="font-mono text-xs uppercase tracking-widest text-gold-accent font-bold">
            Resident Passport & Trust
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {passport.isKycVerified && (
            <span className="px-2 py-0.5 rounded bg-surface-alt border border-surface-variant text-[12px] font-mono text-text-secondary">
              KYC Verified
            </span>
          )}
          <span className="px-2.5 py-0.5 rounded bg-surface-alt border border-gold-accent/30 text-[12px] font-mono text-gold-accent font-semibold">
            {passport.displayBadge}
          </span>
        </div>
      </div>

      {/* Main Metric Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-3 bg-surface-alt rounded border border-surface-variant flex flex-col gap-1">
          <span className="font-mono text-[12px] text-text-secondary uppercase">Standing Tier</span>
          <span className="font-headline-editorial text-sm font-bold text-on-surface">
            {passport.isHonestBlank ? "First-Time Seeker" : passport.tier.replace("TIER_", "")}
          </span>
        </div>

        <div className="p-3 bg-surface-alt rounded border border-surface-variant flex flex-col gap-1">
          <span className="font-mono text-[12px] text-text-secondary uppercase">Verified Transactions</span>
          <span className="font-mono text-sm font-bold text-on-surface tabular-nums">
            {passport.verifiedTransactions} Verified Closures
          </span>
        </div>

        <div className="p-3 bg-surface-alt rounded border border-surface-variant flex flex-col gap-1">
          <span className="font-mono text-[12px] text-text-secondary uppercase">Behavioral Index</span>
          <span className="font-mono text-sm font-bold text-gold-accent tabular-nums">
            {passport.isHonestBlank ? "New Seeker (Neutral)" : `${passport.compositeScore} / 100`}
          </span>
        </div>
      </div>

      {/* Honest Blank vs Verified Vector Details */}
      {passport.isHonestBlank ? (
        <div className="p-3.5 bg-surface-alt/70 border border-surface-variant rounded flex items-start gap-3">
          <Award size={18} className="text-gold-accent shrink-0 mt-0.5" />
          <div className="flex flex-col gap-1">
            <span className="text-xs font-mono text-on-surface font-semibold">
              New Resident Trust Protection
            </span>
            <p className="text-xs text-text-secondary leading-relaxed">
              First-time luxury seekers are never penalized or graded with an artificial 0/5 score. Your verified identity and completed inquiries will establish your authentic Resident Passport over time.
            </p>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => setShowVectors(!showVectors)}
            className="flex items-center justify-between py-2 text-xs font-mono text-gold-accent hover:text-gold-bright transition"
          >
            <span>{showVectors ? "Hide Tenancy Metrics" : "View Tenancy Metrics"}</span>
            {showVectors ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>

          {showVectors && passport.vectorBreakdown && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-3.5 bg-surface-alt rounded border border-surface-variant">
              <div className="flex items-center justify-between text-xs font-mono">
                <span className="text-text-secondary">Payment Punctuality</span>
                <span className="text-on-surface font-bold tabular-nums">{passport.vectorBreakdown.payment_punctuality} / 5.0</span>
              </div>
              <div className="flex items-center justify-between text-xs font-mono">
                <span className="text-text-secondary">Space Care & Maintenance</span>
                <span className="text-on-surface font-bold tabular-nums">{passport.vectorBreakdown.space_care_maintenance} / 5.0</span>
              </div>
              <div className="flex items-center justify-between text-xs font-mono">
                <span className="text-text-secondary">Communication & Conduct</span>
                <span className="text-on-surface font-bold tabular-nums">{passport.vectorBreakdown.communication_conduct} / 5.0</span>
              </div>
              <div className="flex items-center justify-between text-xs font-mono">
                <span className="text-text-secondary">Covenant Adherence</span>
                <span className="text-on-surface font-bold tabular-nums">{passport.vectorBreakdown.lease_covenant_adherence} / 5.0</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* RA 10173 Consented Disclosure Footer */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pt-2 border-t border-surface-variant text-[12px] font-mono text-text-secondary">
        <div className="flex items-center gap-2">
          <Lock size={12} className="text-gold-accent shrink-0" />
          <span>RA 10173 Protected · Not searchable on open web</span>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setShowDisputeModal(true)}
            className="min-h-11 flex items-center gap-1.5 px-3 py-2 rounded bg-surface-alt border border-surface-variant hover:border-error/40 text-text-secondary hover:text-error transition"
            title="Flag an inaccurate or unfair review for Trust & Safety arbitration"
          >
            <Flag size={12} aria-hidden="true" />
            <span>Dispute Review</span>
          </button>

          <button
            type="button"
            onClick={handleCopyConsentedToken}
            className="min-h-11 flex items-center gap-1.5 px-3 py-2 rounded bg-surface-alt border border-surface-variant hover:border-gold-accent text-on-surface hover:text-gold-accent transition"
          >
            {copiedConsent ? (
              <>
                <Check size={12} className="text-success" />
                <span>Consent Token Copied</span>
              </>
            ) : (
              <>
                <Copy size={12} />
                <span>Copy Consented Token</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Trust & Safety Review Dispute Modal */}
      {showDisputeModal && mounted && createPortal(
        <div
          className="fixed inset-0 z-[1100] flex items-center justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-sm"
          style={{ backgroundColor: "var(--modal-scrim)" }}
          onClick={(e) => {
            if (e.target === e.currentTarget) handleCloseDisputeModal();
          }}
        >
          <div
            ref={disputeDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="resident-dispute-modal-title"
            className="w-full max-w-md bg-surface border border-border rounded-2xl p-5 sm:p-6 flex flex-col gap-4 shadow-2xl max-h-[90dvh] overflow-y-auto text-on-surface"
          >
            <div className="flex items-center justify-between pb-3 border-b border-surface-variant">
              <div className="flex items-center gap-2">
                <Flag size={14} className="text-error" aria-hidden="true" />
                <span id="resident-dispute-modal-title" className="font-mono text-xs uppercase tracking-wider text-on-surface font-bold">
                  Trust & Safety Arbitration Request
                </span>
              </div>
              <button
                type="button"
                onClick={handleCloseDisputeModal}
                disabled={Boolean(disputeStatus?.loading)}
                className="min-h-11 min-w-11 flex items-center justify-center rounded-lg text-text-muted hover:text-text-primary hover:bg-surface-alt transition disabled:opacity-40"
                aria-label="Close arbitration modal"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleDisputeSubmit} className="flex flex-col gap-3 text-xs font-mono">
              <p className="text-text-secondary font-sans leading-relaxed text-xs m-0">
                Disputing a review immediately quarantines it under <strong className="text-gold-accent">DISPUTED_HOLD</strong>, removing it from your behavioral score while Mission Control reviews the case.
              </p>

              <div className="flex flex-col gap-1">
                <label htmlFor="dispute-review-id" className="text-text-muted text-[12px] uppercase">
                  Review ID to Quarantine:
                </label>
                <input
                  id="dispute-review-id"
                  type="text"
                  value={disputeReviewId}
                  onChange={(e) => setDisputeReviewId(e.target.value)}
                  placeholder="e.g. rev-xxxx or UUID"
                  required
                  className="min-h-11 bg-surface-alt border border-surface-variant px-3 py-2 rounded text-on-surface outline-none focus:border-gold-accent"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="dispute-reason" className="text-text-muted text-[12px] uppercase">
                  Reason / Ground for Arbitration:
                </label>
                <textarea
                  id="dispute-reason"
                  value={disputeReason}
                  onChange={(e) => setDisputeReason(e.target.value)}
                  placeholder="Explain the factual inaccuracy or lease dispute..."
                  rows={2}
                  className="bg-surface-alt border border-surface-variant px-3 py-2 rounded text-on-surface outline-none focus:border-gold-accent font-sans text-xs"
                />
              </div>

              {disputeStatus && (
                <div
                  role={disputeStatus.ok ? "status" : "alert"}
                  className={`p-2.5 rounded text-xs ${disputeStatus.ok ? "bg-success/10 text-success border border-success/30" : "bg-error/10 text-error border border-error/30"}`}
                >
                  {disputeStatus.msg}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleCloseDisputeModal}
                  disabled={Boolean(disputeStatus?.loading)}
                  className="min-h-11 px-4 py-2 rounded bg-surface-alt border border-surface-variant text-text-secondary hover:text-text-primary disabled:opacity-40"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={Boolean(disputeStatus?.loading)}
                  className="min-h-11 px-4 py-2 rounded bg-error/15 border border-error/40 text-error hover:bg-error/25 font-bold transition disabled:opacity-50"
                >
                  {disputeStatus?.loading ? "Quarantining…" : "Quarantine & File Dispute"}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
