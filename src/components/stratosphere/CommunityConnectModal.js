"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X, Shield, Send, CheckCircle2, Zap, MapPin, ShieldCheck } from "lucide-react";
import { INTRO_MAX } from "@/lib/connectIntro";
import { getSession } from "@/lib/authClient";
import { parseRetryAfterSeconds } from "@/lib/cms/publicCatalog";
import PrivacyNotice from "@/components/ui/PrivacyNotice";
import InfoTip from "@/components/ui/InfoTip";
import { useModalDialog } from "@/components/ui/useModalDialog";
import "./community-connect-modal.css";

export default function CommunityConnectModal({
  signal = null,
  isOpen = false,
  onClose = () => {},
}) {
  const [intro, setIntro] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [dealId, setDealId] = useState(null);
  const [error, setError] = useState(null);
  const [mounted, setMounted] = useState(false);
  const submitInFlightRef = useRef(false);
  // A-153 — Tab stays inside the dialog, Escape closes like ✕/CANCEL.
  // Hooks before the early return: isOpen gates the effect, not the call.
  const dialogRef = useRef(null);

  const handleClose = useCallback(() => {
    if (submitting || submitInFlightRef.current) return;
    onClose();
  }, [submitting, onClose]);

  useModalDialog(dialogRef, { active: isOpen && signal !== null, onClose: handleClose });

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setIntro("");
    setSent(false);
    setDealId(null);
    setError(null);
    setSubmitting(false);
    submitInFlightRef.current = false;
  }, [isOpen, signal?.id]);

  if (!isOpen || !signal || !mounted) return null;

  const isSample = Boolean(signal.isSample);
  const isLive = Boolean(signal.liveCommunity);
  const isFull =
    typeof signal.openAnswersCount === "number" &&
    typeof signal.maxAnswers === "number" &&
    signal.openAnswersCount >= signal.maxAnswers;
  const isTerminal = Boolean(signal.terminalState);
  const isBlocked = isSample || isFull || isTerminal;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitInFlightRef.current || submitting) return;
    if (isBlocked) {
      if (isFull) setError(`This signal has reached the maximum of ${signal.maxAnswers || 3} open answers.`);
      else if (isTerminal) setError(`This signal is already ${signal.terminalState}.`);
      else setError("This is a sample signal for exploring. No request was sent and no Connect was spent.");
      return;
    }
    submitInFlightRef.current = true;
    setSubmitting(true);
    setError(null);
    setDealId(null);

    // Live member post: the request addresses the persisted author —
    // resolved server-side from the signal id, never from a browser id.
    if (isLive) {
      try {
        const { data: { session } } = await getSession().catch(() => ({ data: {} }));
        const token = session?.access_token;
        if (!token) throw new Error("Please sign in to your ScoutIt account to initiate a Connect.");
        const res = await fetch(`/api/community/signals/${encodeURIComponent(signal.id)}/connect`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ message: intro.trim() }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.ok !== true) {
          if (res.status === 401) throw new Error("Please sign in to your ScoutIt account to initiate a Connect.");
          if (res.status === 429) {
            const wait = parseRetryAfterSeconds(res.headers?.get?.("retry-after"));
            throw new Error(wait ? `Too many requests right now. Wait ${wait}s and try again.` : "Too many requests right now. Wait a moment and try again.");
          }
          throw new Error(data.error || "Unable to initiate Connect at this time.");
        }
        setDealId(data.dealId || null);
        setSent(true);
      } catch (err) {
        setError(err.message || "Failed to initiate connect.");
      } finally {
        submitInFlightRef.current = false;
        setSubmitting(false);
      }
      return;
    }

    if (!isLive && !signal.matchingSpaces?.[0]?.slug) {
      submitInFlightRef.current = false;
      setError("This update has no direct Connect target yet.");
      setSubmitting(false);
      return;
    }

    try {
      const { data: { session } } = await getSession().catch(() => ({ data: {} }));
      const token = session?.access_token;

      const payload = {
        source_type: "stratosphere_signal",
        source_id: signal.id,
        source_title: signal.title,
        message: intro.trim(),
        recipient_id: signal.author?.scoutId,
        district: signal.district,
      };

      if (signal.matchingSpaces?.[0]?.slug) {
        payload.propertySlug = signal.matchingSpaces[0].slug;
      }

      // Calls deal initiation with stratosphere_signal context
      const res = await fetch("/api/deals/initiate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        if (res.status === 401) {
          throw new Error("Please sign in to your ScoutIt account to initiate a Connect.");
        }
        if (res.status === 429) {
          const wait = parseRetryAfterSeconds(res.headers?.get?.("retry-after"));
          throw new Error(wait ? `Too many requests right now. Wait ${wait}s and try again.` : "Too many requests right now. Wait a moment and try again.");
        }
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Unable to initiate Connect at this time.");
      }

      setSent(true);
    } catch (err) {
      setError(err.message || "Failed to initiate connect.");
    } finally {
      submitInFlightRef.current = false;
      setSubmitting(false);
    }
  };

  return createPortal(
    <div className="ccm-overlay" onClick={handleClose}>
      <div ref={dialogRef} className="ccm-panel" role="dialog" aria-modal="true" aria-label="Connect to Signal" onClick={(e) => e.stopPropagation()}>
        <div className="ccm-header">
          <div className="ccm-title-wrap">
            <Zap size={14} className="ccm-zap-icon" aria-hidden="true" />
            <h3 className="ccm-title">SEND PRIVATE INTRO</h3>
            <InfoTip tipId="signalConnect" label="How private intros work" />
          </div>
          <button type="button" className="ccm-close-btn" onClick={handleClose} disabled={submitting} aria-label="Close modal">
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        {sent ? (
          <div className="ccm-success-state">
            <CheckCircle2 size={36} className="ccm-success-icon" aria-hidden="true" />
            <h4 className="ccm-success-title">Intro Sent</h4>
            <p className="ccm-success-desc">
              Sent to <strong>{signal.author?.name || signal.author?.scoutId}</strong>. Once accepted, chat opens in your Inbox.
            </p>
            <div className="ccm-success-actions">
              {dealId ? (
                <a className="ccm-primary-btn ccm-inbox-link" href={`/dashboard/inbox?dealId=${encodeURIComponent(dealId)}`}>
                  VIEW IN INBOX
                </a>
              ) : null}
              <button type="button" className="ccm-cancel-btn" onClick={onClose}>
                RETURN TO RADAR
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="ccm-form">
            <div className="ccm-signal-summary">
              <span className="ccm-target-kicker">{String(signal.district || signal.city || "Metro Manila").toUpperCase()}</span>
              <h4 className="ccm-target-title">{signal.title}</h4>
              <div className="ccm-target-meta">
                <span>Posted by: {signal.author?.name || signal.author?.scoutId}</span>
                <span>•</span>
                <span className="ccm-trust-badge">{signal.author?.trustTier || "[First-Time Verified Seeker]"}</span>
              </div>
              {signal.radiusKm && signal.radiusKm >= 1 ? (
                <div className="ccm-radius-badge">
                  <MapPin size={11} aria-hidden="true" />
                  <span>{signal.radiusKm} km area</span>
                </div>
              ) : null}
              <div className="ccm-behavioral-assurance">
                <ShieldCheck size={13} className="ccm-shield-gold" aria-hidden="true" />
                <span>
                  <strong>Standing:</strong> {signal.author?.trustTier || "[First-Time Verified Seeker]"}
                </span>
                <InfoTip tipId="signalConnect" label="Privacy and behavioral standing" />
              </div>
              {isSample ? (
                <p className="ccm-sample-note" role="note">
                  SAMPLE SIGNAL: preview only. Nothing will be sent.
                </p>
              ) : null}
              {isFull ? (
                <p className="ccm-sample-note" role="note">
                  ANSWERS FULL: {signal.maxAnswers || 3} requests are already under review.
                </p>
              ) : null}
              {isTerminal ? (
                <p className="ccm-sample-note" role="note">
                  SIGNAL {String(signal.terminalState || "").toUpperCase()}: No longer active.
                </p>
              ) : null}
            </div>

            <div className="ccm-field-group">
              <div className="ccm-field-header">
                <label htmlFor="ccm-intro-input" className="ccm-label">
                  YOUR NOTE
                </label>
                <span className="ccm-char-count">
                  {intro.length} / {INTRO_MAX || 280}
                </span>
              </div>
              <textarea
                id="ccm-intro-input"
                className="ccm-textarea"
                rows={4}
                maxLength={INTRO_MAX || 280}
                placeholder="Share your space, location, size, and terms..."
                value={intro}
                onChange={(e) => setIntro(e.target.value)}
                required
                disabled={isBlocked}
              />
            </div>

            {error && <div className="ccm-error-banner" role="alert">{error}</div>}

            <div className="ccm-disclosure-bar">
              <Shield size={13} className="ccm-shield-icon" aria-hidden="true" />
              <span>
                Costs <strong>1 Connect</strong>. No refunds: a Connect buys delivery of your request, not a guaranteed match.
              </span>
            </div>

            <div className="ccm-actions">
              <button type="button" className="ccm-cancel-btn" onClick={handleClose} disabled={submitting}>
                CANCEL
              </button>
              <button
                type="submit"
                className="ccm-primary-btn"
                disabled={isBlocked || submitting || !intro.trim()}
                title={isBlocked ? "Connect is disabled for this signal" : undefined}
              >
                <Send size={12} aria-hidden="true" />
                <span>
                  {isSample
                    ? "SAMPLE: DISPATCH DISABLED"
                    : isFull
                    ? "ANSWERS FULL"
                    : isTerminal
                    ? `SIGNAL ${String(signal.terminalState || "").toUpperCase()}`
                    : submitting
                    ? "SENDING..."
                    : "SEND (1 CONNECT)"}
                </span>
              </button>
            </div>
            {/* A-150: explicit Privacy Policy link (RA 10173 §11). */}
            <PrivacyNotice />
          </form>
        )}
      </div>
    </div>,
    document.body
  );
}
