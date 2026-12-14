"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import useModalDialog from "@/components/ui/useModalDialog";
import { joinWaitlist } from "@/lib/waitlist";
import PrivacyNotice from "@/components/ui/PrivacyNotice";
import TurnstileGate from "@/components/ui/TurnstileGate";
import styles from "./WaitlistModal.module.css";

// Single global waitlist modal. Mounted once in the root layout; opened from
// anywhere by dispatching:
//   window.dispatchEvent(new CustomEvent("scoutit:open-waitlist",
//     { detail: { role, tier, source } }));
const OPEN_EVENT = "scoutit:open-waitlist";

const ROLE_LABELS = {
  seeker: "Seeker",
  owner: "Property Owner",
  broker: "Broker",
  photographer: "Photographer",
  researcher: "Researcher",
};

export default function WaitlistModal() {
  const [open, setOpen] = useState(false);
  const [ctx, setCtx] = useState({ role: null, tier: null, source: "site" });
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState("idle"); // idle | sending | done | already | error
  const [error, setError] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  const turnstileRef = useRef(null);
  const dialogRef = useRef(null);

  const reset = useCallback(() => {
    setEmail("");
    setStatus("idle");
    setError("");
    setTurnstileToken("");
    turnstileRef.current?.reset();
  }, []);

  useEffect(() => {
    const onOpen = (e) => {
      setCtx({
        role: e.detail?.role ?? null,
        tier: e.detail?.tier ?? null,
        source: e.detail?.source ?? "site",
      });
      reset();
      setOpen(true);
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, [reset]);

  const closeModal = useCallback(() => setOpen(false), []);

  useModalDialog(dialogRef, { active: open, onClose: closeModal });

  if (!open) return null;

  const roleLabel = ctx.role ? ROLE_LABELS[ctx.role] || ctx.role : null;
  const done = status === "done" || status === "already";

  const submit = async (e) => {
    e.preventDefault();
    setStatus("sending");
    setError("");
    const res = await joinWaitlist({ email, role: ctx.role, tier: ctx.tier, source: ctx.source, turnstileToken });
    if (!res.ok) {
      setStatus("error");
      setError(res.error || "Something went wrong.");
      turnstileRef.current?.reset();
      return;
    }
    setStatus(res.already ? "already" : "done");
  };

  return (
    <div
      className={`${styles.backdrop} fixed inset-0 z-[100001] flex items-center justify-center p-5 bg-background/70 backdrop-blur-md`}
      onClick={(e) => e.target === e.currentTarget && setOpen(false)}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Join the founding waitlist"
        className={`${styles.panel} relative w-full max-w-[440px] bg-surface border border-gold-accent/30 rounded-2xl px-7 pt-8 pb-7`}
      >
        <button type="button" className="absolute top-2.5 right-2.5 min-h-11 min-w-11 inline-flex items-center justify-center bg-transparent border-none text-on-surface/70 text-base cursor-pointer leading-none p-2 hover:text-on-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold-accent rounded-lg" onClick={closeModal} aria-label="Close">✕</button>

        <span className="block font-label-caps text-[12px] tracking-widest uppercase text-gold-accent mb-3.5">◈ Founding Access</span>
        <svg className={styles.signalLine} viewBox="0 0 320 16" preserveAspectRatio="none" aria-hidden="true" focusable="false">
          <path d="M0 8H148L160 2L172 8H320" fill="none" stroke="var(--accent)" strokeWidth="1" />
        </svg>

        {done ? (
          <div className="text-center py-1.5">
            <div className="w-12 h-12 mx-auto mb-4 rounded-full bg-gold-accent/10 border border-gold-accent/40 text-gold-accent text-2xl flex items-center justify-center">✓</div>
            <h2 className="font-headline-editorial text-[26px] leading-tight text-on-surface font-normal mb-2.5">
              {status === "already" ? "You're already on the list." : "You're on the list."}
            </h2>
            <p className="text-[13.5px] leading-relaxed text-text-secondary mb-5.5">
              We&apos;ll reach out the moment {roleLabel ? `${roleLabel} ` : ""}access opens: with your
              founding rate locked in. No spam. No pressure.
            </p>
            <button className={`${styles.action} w-full bg-gold-accent text-background border-none rounded-lg p-3.5 font-label-caps text-[13px] font-bold tracking-wide uppercase cursor-pointer`} onClick={() => setOpen(false)}>Done</button>
          </div>
        ) : (
          <>
            <h2 className="font-headline-editorial text-[26px] leading-tight text-on-surface font-normal mb-3">
              Join the founding waitlist{roleLabel ? <> as a <span className="text-gold-accent">{roleLabel}</span></> : null}.
            </h2>
            <p className="text-[13.5px] leading-relaxed text-text-secondary mb-5">
              ScoutIt opens in cohorts. Join the waitlist for early updates when your role opens.
            </p>

            <form onSubmit={submit} className="flex flex-col gap-2.5">
              <input
                type="email"
                inputMode="email"
                autoComplete="email"
                aria-label="Email address"
                placeholder="you@email.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full min-h-11 bg-on-surface/5 border border-on-surface/10 rounded-lg p-3.5 text-on-surface text-base sm:text-[15px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold-accent transition-colors focus:border-gold-accent"
                autoFocus
                required
              />
              <TurnstileGate
                ref={turnstileRef}
                action="waitlist-signup"
                onToken={setTurnstileToken}
                onError={setError}
              />
              <button type="submit" className={`${styles.action} w-full min-h-11 bg-gold-accent-bright text-background border-none rounded-lg p-3.5 font-label-caps text-[13px] font-bold tracking-wide uppercase cursor-pointer hover:bg-gold-accent disabled:opacity-60 disabled:cursor-default`} disabled={status === "sending" || !turnstileToken}>
                {status === "sending" ? "Joining…" : "Join the Waitlist"}
              </button>
              <PrivacyNotice />
            </form>
            {status === "error" && <p role="alert" className={`${styles.errorText} text-[12.5px] mt-2.5`}>{error}</p>}
            <p className="text-[12px] text-on-surface/70 mt-3.5 text-center">Intelligence first. We never sell or share your email.</p>
          </>
        )}
      </div>
    </div>
  );
}
