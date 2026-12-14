"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getSession } from "../../lib/authClient";
import { parseRetryAfterSeconds } from "@/lib/cms/publicCatalog";
import { useInquiryPrivacy } from "./useInquiryPrivacy";
import InquiryFeedback from "./InquiryFeedback";
import { X, AlertTriangle, ShieldAlert, Clock } from "lucide-react";
import GlassPanel from "../ui/GlassPanel";
import { ImpeccableTextArea } from "../ui/ImpeccableInput";
import { ImpeccableButton } from "../ui/ImpeccableButton";
import { trackFrictionPoint } from "@/lib/deviceTracker";
import { INTRO_MAX } from "@/lib/connectIntro";
import ConnectsReceipt from "../connects/ConnectsReceipt";
import PrivacyNotice from "../ui/PrivacyNotice";
import { useModalDialog } from "../ui/useModalDialog";
import { trackEvent, GA_EVENTS } from "@/lib/analytics";
import entrance from "@/components/ui/OverlayEntrance.module.css";

export default function InquiryModal({ isOpen, onClose, propertyTitle, propertySlug, defaultMessage = "", preferredBrokerId = null }) {
  const [mounted, setMounted] = useState(false);
  const [status, setStatus] = useState("composing");
  const [errorMsg, setErrorMsg] = useState("");
  // NEW_IDEAS.md §38.3 State 1 — this is the pre-acceptance intro, the only
  // thing a recipient reads before deciding whether to open the conversation.
  // Capped because it is shown on a request card, not in a chat thread: an
  // uncapped wall of text either overflows that card or has to be truncated,
  // and truncating the message someone spent a Connect on is worse than
  // making them edit it.
  const [message, setMessage] = useState(defaultMessage || "");
  // Server-issued spend receipt (§38.2). Null until /api/deals/initiate
  // answers — there is deliberately no default shape, so the receipt cannot
  // render invented figures if the call fails.
  const [receipt, setReceipt] = useState(null);
  const { sendAnonymously, setChoice, guest, setGuest } = useInquiryPrivacy(
    isOpen, `${propertySlug}:${preferredBrokerId || ""}`,
  );

  useEffect(() => {
    setMounted(true);
  }, []);

  // Reset modal form state and track start whenever reopened
  useEffect(() => {
    if (isOpen) {
      setStatus("composing");
      setErrorMsg("");
      setReceipt(null);
      setMessage(defaultMessage || "");
      trackEvent(GA_EVENTS.INQUIRY_STARTED, { property_slug: propertySlug });
    }
  }, [isOpen, defaultMessage, propertySlug]);

  const handleCloseModal = () => {
    if (status === "composing") {
      trackFrictionPoint("abandoned_inquiry_modal", { propertyTitle, propertySlug });
    }
    onClose();
  };

  // A-153 — Tab stays inside the dialog, Escape closes like the X button.
  const dialogRef = useRef(null);
  useModalDialog(dialogRef, { active: isOpen, onClose: handleCloseModal });

  // Synchronous in-flight latch for a paid action. Deliberately a ref and
  // not state -- see the guard inside handleSubmit.
  const submitInFlightRef = useRef(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    // A-017: the money guard lives here, not only in the button.
    // `status` is React state and is STALE within a tick -- two clicks
    // dispatched before the next render would both read "composing" and both
    // spend. A ref updates synchronously, so the second call sees the first.
    if (submitInFlightRef.current) return;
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
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({
          propertySlug,
          message: trimmed,
          anonymous: sendAnonymously === true,
          ...(preferredBrokerId ? { preferredBrokerId } : {}),
        }),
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

      // Hold the SERVER's numbers verbatim. §38.2: "This is the source of
      // truth displayed in the receipt — never a client-computed balance."
      setReceipt({
        connects_spent: data.connects_spent,
        connects_remaining: data.connects_remaining,
        dealId: data.dealId,
      });
      setStatus("success");
      trackEvent(GA_EVENTS.INQUIRY_SENT, { channel: 'deal_intro', property_slug: propertySlug, connects_spent: data.connects_spent });
      // No auto-dismiss. The previous 3s timer yanked the confirmation away
      // while the user was still reading it — on a receipt for real currency,
      // that is the one thing it must not do. They close it when they're done.
    } catch (err) {
      console.error("Inquiry failed", err);
      setStatus("error");
      setErrorMsg("We couldn't confirm delivery. Check your Inbox before trying again.");
    } finally {
      submitInFlightRef.current = false;
    }
  };

  if (!isOpen || !mounted) return null;

  return createPortal(
    <div
      className={`fixed inset-0 z-[1100] flex items-center justify-center overflow-y-auto p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] backdrop-blur-sm ${entrance.backdrop}`}
      style={{ background: "var(--modal-scrim)" }}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleCloseModal();
      }}
    >
      <div
        ref={dialogRef}
        className={`my-auto w-full max-w-[500px] ${entrance.panel}`}
        role="dialog"
        aria-modal="true"
        aria-label={status === "success" ? `Request sent for ${propertyTitle}` : undefined}
        aria-labelledby={status === "success" ? undefined : "inquiry-modal-title"}
      >
        <GlassPanel className="relative max-h-[calc(100dvh-2.5rem)] overflow-y-auto p-8 rounded-xl contact-lens-modal" style={{ boxShadow: "var(--shadow-lg)" }}>
          <button
            type="button"
            className="absolute top-3 right-3 min-h-11 min-w-11 inline-flex items-center justify-center text-text-secondary hover:text-text-primary transition-colors"
            onClick={handleCloseModal}
            aria-label="Close"
          >
            <X size={20} aria-hidden="true" />
          </button>

          {status === "success" ? (
            <div className="text-center">
              <ConnectsReceipt
                receipt={receipt}
                propertyTitle={propertyTitle}
                /* No recipientLabel: this modal genuinely does not know
                    who the lead routed to — /api/deals/initiate resolves
                    that server-side against the broker roster. The
                    receipt omits the row rather than guessing "Owner". */
                onDismiss={onClose}
              />
            </div>
          ) : (
            <div>
              <div className="mb-6">
                <span className="font-mono text-[12px] text-gold-accent tracking-[0.12em] uppercase block mb-2">
                  Up to 1 Connect
                </span>
                <h2 id="inquiry-modal-title" className="font-serif text-[28px] text-text-primary font-normal mb-1.5">Contact the Property Recipient</h2>
                <p className="text-sm text-text-secondary leading-relaxed">
                  Your request about <strong className="text-text-primary font-medium">{propertyTitle}</strong> goes to the authorized broker team or the owner. Chat starts when they accept.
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
                    <span><strong>No deadline on their reply.</strong> Your request stays open until they answer, and you can withdraw it any time from your inbox. Sending costs 1 Connect unless the recipient offers free contact. Spent Connects aren&apos;t returned.</span>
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
                  placeholder="Hi, I am interested in viewing this property. Are there any available schedules this week?"
                />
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
                    Send anonymously until they accept. For free requests, your profile privacy setting determines whether they see your name.
                  </span>
                </label>
                <div className="flex justify-end items-center -mt-1">
                  <span
                    className={`text-[12px] font-mono tabular-nums ${
                      message.length > INTRO_MAX - 40 ? "text-gold-accent" : "text-text-muted"
                    }`}
                  >
                    {message.length}/{INTRO_MAX}
                  </span>
                </div>

                <InquiryFeedback guest={guest} needsSignIn={status === "sign-in"} error={status === "error" ? errorMsg : ""} />

                <ImpeccableButton
                  type="submit"
                  className="mt-2"
                  isLoading={status === "submitting"}
                  data-scoutit-guide="send-inquiry-modal-btn"
                >
                  Send request · up to 1 Connect →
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
