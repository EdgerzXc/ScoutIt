"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getSession } from "../../lib/authClient";
import { parseRetryAfterSeconds } from "@/lib/cms/publicCatalog";
import { useInquiryPrivacy } from "./useInquiryPrivacy";
import InquiryFeedback from "./InquiryFeedback";
import { X, AlertTriangle, ShieldAlert, Clock } from "lucide-react";
import ConnectsReceipt from "../connects/ConnectsReceipt";
import GlassPanel from "../ui/GlassPanel";
import { ImpeccableTextArea } from "../ui/ImpeccableInput";
import { ImpeccableButton } from "../ui/ImpeccableButton";
import { INTRO_MAX } from "@/lib/connectIntro";
import PrivacyNotice from "../ui/PrivacyNotice";
import { useModalDialog } from "../ui/useModalDialog";
import entrance from "@/components/ui/OverlayEntrance.module.css";

// Unit Master Page "Your Move" (SCOUTIT_MASTER_BUILD_SPEC.md §9.3). A single
// target — the unit's operator if delegated, otherwise the building owner —
// so there's no roster step, unlike the property-level InquiryModal. Built as
// its own component (real auth via getSession(), real error handling) rather
// than literally reusing InquiryModal, whose broker-roster step this flow
// doesn't need — extending it would carry a roster with one possible target.

export default function UnitInquiryModal({ isOpen, onClose, propertyTitle, propertySlug, unitId, unitName, operatorDisplayName, prefillMessage = "" }) {
  const [mounted, setMounted] = useState(false);
  const [status, setStatus] = useState("composing");
  const [errorMsg, setErrorMsg] = useState("");
  const [message, setMessage] = useState(prefillMessage || "");
  const [gate, setGate] = useState({ loading: true, free: false });
  const [receipt, setReceipt] = useState(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setStatus("composing");
    setErrorMsg("");
    setReceipt(null);
    setMessage(prefillMessage || "");
  }, [isOpen, prefillMessage, propertySlug, unitId]);

  const targetLabel = operatorDisplayName ? operatorDisplayName : "the building owner";
  useEffect(() => {
    if (!isOpen) return;
    let live = true;
    fetch(`/api/property/${encodeURIComponent(propertySlug)}/open-gate?unitId=${encodeURIComponent(unitId)}`, { cache: "no-store" })
      .then(async response => response.ok ? response.json() : { freeContact: false })
      .then(data => { if (live) setGate({ loading: false, free: data.freeContact === true }); })
      .catch(() => { if (live) setGate({ loading: false, free: false }); });
    return () => { live = false; setGate({ loading: true, free: false }); };
  }, [isOpen, propertySlug, unitId]);

  const { sendAnonymously, setChoice, guest, setGuest } = useInquiryPrivacy(
    isOpen, `${propertySlug}:${unitId}`,
  );

  // Synchronous in-flight latch for a paid action. Deliberately a ref and
  // not state -- see the guard inside handleSubmit.
  const submitInFlightRef = useRef(false);

  // A-153 — Tab stays inside the dialog, Escape closes like the X button.
  const dialogRef = useRef(null);
  useModalDialog(dialogRef, { active: isOpen, onClose });

  const handleSubmit = async (e) => {
    e.preventDefault();
    // A-017: the money guard lives here, not only in the button.
    // `status` is React state and is STALE within a tick -- two clicks
    // dispatched before the next render would both read "composing" and both
    // spend. A ref updates synchronously, so the second call sees the first.
    if (submitInFlightRef.current) return;
    if (gate.loading) return;
    submitInFlightRef.current = true;

    setStatus("submitting");
    setErrorMsg("");

    try {
      const trimmed = message.trim();
      if (!trimmed) {
        setStatus("error");
        setErrorMsg("Write a short message so they know what you're asking about.");
        return;
      }
      if (trimmed.length > INTRO_MAX) {
        setStatus("error");
        setErrorMsg(`Keep it under ${INTRO_MAX} characters.`);
        return;
      }

      const { data: { session } } = await getSession();
      const token = session?.access_token;
      if (!token) {
        setGuest(true);
        setStatus("sign-in");
        return;
      }
      setGuest(false);

      const res = await fetch("/api/deals/initiate", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ propertySlug, unitId, message: trimmed, anonymous: sendAnonymously === true, expectOpenGate: gate.free }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok || data?.success !== true) {
        if (res.status === 401) {
          setGuest(true);
          setStatus("sign-in");
          return;
        }
        if (res.status === 429) {
          const wait = parseRetryAfterSeconds(res.headers?.get?.("retry-after"));
          setStatus("error");
          setErrorMsg(wait ? `Too many requests right now. Wait ${wait}s and try again.` : "Too many requests right now. Wait a moment and try again.");
          return;
        }
        setStatus("error");
        setErrorMsg(typeof data?.error === "string" ? data.error : "We couldn't confirm delivery. Check your Inbox before trying again.");
        return;
      }

      setReceipt({
        connects_spent: data.connects_spent,
        connects_remaining: data.connects_remaining,
        dealId: data.dealId,
      });
      setStatus("success");
    } catch (err) {
      console.error("Unit inquiry failed", err);
      setStatus("error");
      setErrorMsg("We couldn't confirm delivery. Check your Inbox before trying again.");
    } finally {
      submitInFlightRef.current = false;
    }
  };

  if (!isOpen || !mounted) return null;

  return createPortal(
    <div
      className={`fixed inset-0 z-[1100] flex items-center justify-center p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] backdrop-blur-sm ${entrance.backdrop}`}
      style={{ background: "var(--modal-scrim)" }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className={`w-full max-w-[500px] max-h-[calc(100dvh-2.5rem)] overflow-y-auto overscroll-contain rounded-xl ${entrance.panel}`}
        role="dialog"
        aria-modal="true"
        aria-label={`Contact ${targetLabel} about ${unitName}`}
      >
        <GlassPanel className="relative p-8 rounded-xl contact-lens-modal" style={{ boxShadow: "var(--shadow-lg)" }}>
          <button
            type="button"
            className="absolute top-3 right-3 flex h-11 w-11 items-center justify-center text-text-secondary hover:text-text-primary transition-colors"
            onClick={onClose}
            aria-label="Close"
          >
            <X size={20} aria-hidden="true" />
          </button>

          {status === "success" ? (
            <div className="text-center">
              <ConnectsReceipt
                receipt={receipt}
                propertyTitle={`${unitName} · ${propertyTitle}`}
                recipientLabel={targetLabel}
                onDismiss={onClose}
              />
            </div>
          ) : (
            <div>
              <div className="mb-6">
                <span className="font-mono text-[12px] text-gold-accent tracking-[0.12em] uppercase block mb-2 pr-8">
                  {gate.loading ? "Checking contact cost…" : gate.free ? "Open Gate · Free Request" : "1 Connect Required"}
                </span>
                <h2 className="font-serif text-[28px] text-text-primary font-normal mb-1.5">Contact {targetLabel}</h2>
                <p className="text-sm text-text-secondary leading-relaxed">
                  Send a request about <strong className="text-text-primary font-medium">{unitName}</strong> at <strong className="text-text-primary font-medium">{propertyTitle}</strong>.
                </p>
                <p className="text-xs text-text-secondary mt-3">
                  Your email and phone number are hidden. They will only see your ScoutIt profile until you
                  choose to share contact details in the chat.
                </p>

                {/* Transaction Integrity & Security Protocol Warning */}
                <div className="my-4 p-3.5 bg-surface-alt/50 border border-gold-accent/20 rounded-md text-[12px] leading-relaxed text-text-muted">
                  <div className="flex items-center gap-1.5 text-gold-accent font-mono font-semibold uppercase tracking-wider mb-1.5 text-[12px]">
                    <AlertTriangle size={13} className="shrink-0" aria-hidden="true" />
                    <span>TRANSACTION INTEGRITY &amp; SECURITY PROTOCOL</span>
                  </div>
                  <p className="mb-1.5">
                    <strong>ScoutIt performs baseline verification (PRC checks &amp; identity matching) for listed providers.</strong> Users must perform independent due diligence.
                  </p>
                  <p className="mb-1.5 text-error font-medium flex items-start gap-1.5">
                    <ShieldAlert size={13} className="shrink-0 mt-0.5" aria-hidden="true" />
                    <span><strong>NEVER pay upfront reservation fees or deposits</strong> prior to in-person physical inspection and title/contract verification. ScoutIt does not manage or hold funds.</span>
                  </p>
                  <p className="mb-1.5 flex items-start gap-1.5">
                    <Clock size={13} className="shrink-0 mt-0.5 text-gold-accent" aria-hidden="true" />
                    <span><strong>No deadline on their reply.</strong> Your request stays open until they answer, and you can withdraw it any time from your inbox.{" "}
                    {!gate.loading && (gate.free
                      ? "This request uses no Connects."
                      : "Sending this request costs 1 Connect. You won’t get it back if you withdraw or receive no reply.")}</span>
                  </p>
                  <div className="pt-1.5 border-t border-surface-variant font-mono text-[12px] text-text-muted">
                    Display-only platform operating in compliance with <strong>RA 9646 (Real Estate Service Act of the Philippines)</strong>.
                  </div>
                </div>
              </div>

              <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
                <ImpeccableTextArea
                  label="First Message"
                  name="message"
                  required
                  maxLength={INTRO_MAX}
                  value={message}
                  readOnly={status === "submitting"}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder={`Hi, I'm interested in ${unitName}. Is it currently available?`}
                />
                <div className="flex justify-end items-center -mt-2">
                  <span
                    className={`text-[12px] font-mono tabular-nums ${
                      message.length > INTRO_MAX - 40 ? "text-gold-accent" : "text-text-muted"
                    }`}
                  >
                    {message.length}/{INTRO_MAX}
                  </span>
                </div>

                {gate.free ? (
                  <p className="text-[13px] text-text-secondary">Your profile privacy setting controls whether your name appears while this free request waits.</p>
                ) : (
                <label className="flex items-start gap-3 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={sendAnonymously === true}
                    disabled={status === "submitting"}
                    onChange={(e) => setChoice(e.target.checked)}
                    className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]"
                    aria-label="Send this request anonymously"
                  />
                  <span className="text-[13px] text-text-secondary leading-relaxed">
                    Send anonymously: they will see <strong className="text-text-primary font-medium">Anonymous</strong> until
                    they accept, instead of your name.
                  </span>
                </label>
                )}

                <InquiryFeedback guest={guest} needsSignIn={status === "sign-in"} error={status === "error" ? errorMsg : ""} />

                <ImpeccableButton
                  type="submit"
                  className="mt-2"
                  isLoading={status === "submitting"}
                  disabled={gate.loading}
                >
                  {gate.loading ? "Checking…" : gate.free ? "Send free request →" : "Spend 1 Connect →"}
                </ImpeccableButton>
                {/* A-150: explicit Privacy Policy link (RA 10173 §11). */}
                <PrivacyNotice />
              </form>
            </div>
          )}
        </GlassPanel>
      </div>
    </div>,
    document.body
  );
}
