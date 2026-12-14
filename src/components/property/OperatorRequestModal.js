"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getSession } from "../../lib/authClient";
import { parseRetryAfterSeconds } from "@/lib/cms/publicCatalog";
import { X, Check } from "lucide-react";
import GlassPanel from "../ui/GlassPanel";
import PrivacyNotice from "@/components/ui/PrivacyNotice";
import { ImpeccableTextArea } from "../ui/ImpeccableInput";
import { ImpeccableButton } from "../ui/ImpeccableButton";
import entrance from "@/components/ui/OverlayEntrance.module.css";
import useModalDialog from "@/components/ui/useModalDialog";

// Operator-initiated handshake to a building owner (SCOUTIT_MASTER_BUILD_SPEC.md
// §9.2/locked decision #7). Deliberately a separate, lighter component from
// InquiryModal (which is roster-of-brokers specific and has only one target
// here: the building owner) — real auth via getSession(), real error
// handling (no swallowed errors, unlike InquiryModal's current mock).

export default function OperatorRequestModal({ isOpen, onClose, propertyTitle, propertySlug, unitId = null, unitName = null }) {
  const [mounted, setMounted] = useState(false);
  const [status, setStatus] = useState("composing"); // composing, submitting, success, error
  const [errorMsg, setErrorMsg] = useState("");

  // Synchronous in-flight latch for a paid action. Deliberately a ref and
  // not state -- see the guard inside handleSubmit.
  const submitInFlightRef = useRef(false);
  const closeTimerRef = useRef(null);
  const dialogRef = useRef(null);
  useModalDialog(dialogRef, { active: isOpen, onClose });

  useEffect(() => {
    setMounted(true);
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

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
      const formData = new FormData(e.target);
      const message = formData.get("message");

      const { data: { session } } = await getSession();
      const token = session?.access_token;
      if (!token) {
        setStatus("error");
        setErrorMsg("Please log in to request to operate " + (unitName ? `this unit.` : `this building.`));
        return;
      }

      const res = await fetch("/api/deals/initiate", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          propertySlug,
          message,
          role: "operator",
          unitId: unitId || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setStatus("error");
        if (res.status === 429) {
          const wait = parseRetryAfterSeconds(res.headers?.get?.("retry-after"));
          setErrorMsg(wait ? `Too many requests right now. Wait ${wait}s and try again.` : "Too many requests right now. Wait a moment and try again.");
        } else {
          setErrorMsg(data.error || "Couldn't send the request.");
        }
        return;
      }

      setStatus("success");
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
      closeTimerRef.current = setTimeout(() => {
        onClose();
        setStatus("composing");
      }, 3000);
    } catch (err) {
      console.error("Operator request failed", err);
      setStatus("error");
      setErrorMsg("Couldn't send the request: check your connection.");
    } finally {
      submitInFlightRef.current = false;
    }
  };

  if (!isOpen || !mounted) return null;

  return createPortal(
    <div
      className={`fixed inset-0 z-[1100] flex items-center justify-center p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] backdrop-blur-sm ${entrance.backdrop}`}
      style={{ background: "var(--modal-scrim)" }}
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Operator request"
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-[500px] max-h-[calc(100dvh-2.5rem)] overflow-y-auto rounded-xl ${entrance.panel}`}
      >
        <GlassPanel className="relative p-8 rounded-xl contact-lens-modal" style={{ boxShadow: "var(--shadow-lg)" }}>
          <button
            type="button"
            className="absolute top-3 right-3 min-h-11 min-w-11 inline-flex items-center justify-center text-text-secondary hover:text-text-primary transition-colors"
            onClick={onClose}
            aria-label="Close"
          >
            <X size={20} />
          </button>

          {status === "success" ? (
            <div className="text-center py-10 flex flex-col items-center gap-4">
              <div className="w-16 h-16 rounded-full bg-success/10 border border-success/30 text-success flex items-center justify-center mb-2">
                <Check size={32} />
              </div>
              <h3 className="font-serif text-2xl text-text-primary font-normal">Request Sent</h3>
              <p className="text-sm text-text-secondary leading-relaxed max-w-sm">
                {unitName ? (
                  <>
                    The management of <strong className="text-text-primary font-medium">{propertyTitle}</strong> can now review your application to operate <strong className="text-text-primary font-medium">{unitName}</strong>.
                  </>
                ) : (
                  <>
                    The owner of <strong className="text-text-primary font-medium">{propertyTitle}</strong> can now review your request and choose which
                    units to hand over for you to operate.
                  </>
                )}
              </p>
            </div>
          ) : (
            <div>
              <div className="mb-6">
                <span className="font-mono text-[12px] text-gold-accent tracking-[0.12em] uppercase block mb-2">
                  1 Connect Required
                </span>
                <h2 className="font-serif text-[28px] text-text-primary font-normal mb-1.5">
                  {unitName ? `Operate ${unitName}` : "Request to Operate This Building"}
                </h2>
                <p className="text-sm text-text-secondary leading-relaxed">
                  {unitName ? (
                    <>
                      Apply to the owner or management of <strong className="text-text-primary font-medium">{propertyTitle}</strong> to operate{" "}
                      <strong className="text-text-primary font-medium">{unitName}</strong> (commercial, restaurant, retail, or flex space).
                      They will review your credentials and delegate this space to your operations team.
                    </>
                  ) : (
                    <>
                      Ask the owner of <strong className="text-text-primary font-medium">{propertyTitle}</strong> about operating specific units here.
                      They will review your request and pick which units, if any, to delegate to you.
                    </>
                  )}
                </p>
              </div>

              <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
                <ImpeccableTextArea
                  label="First Message"
                  name="message"
                  required
                  placeholder={
                    unitName
                      ? `Hi, we operate businesses in this category and would like to manage/operate ${unitName} in ${propertyTitle}. Here are our operational details...`
                      : "Hi, we operate commercial/retail/food spaces and would like to discuss managing units in this building."
                  }
                />

                {status === "error" && (
                  <p role="alert" className="text-xs text-error">{errorMsg}</p>
                )}

                <ImpeccableButton
                  type="submit"
                  className="mt-2"
                  isLoading={status === "submitting"}
                >
                  Spend 1 Connect →
                </ImpeccableButton>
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
