"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { supabase } from "@/lib/supabaseClient";
import InfoTip from "@/components/ui/InfoTip";
import PrivacyNotice from "@/components/ui/PrivacyNotice";
import { useModalDialog } from "@/components/ui/useModalDialog";
import { parseRetryAfterSeconds } from "@/lib/cms/publicCatalog";
import entrance from "@/components/ui/OverlayEntrance.module.css";
import {
  MONETIZATION_PHASES,
  PIONEER_ACCESS_BADGE_TEXT,
  UNIVERSE_MONTHLY_PRICE_LABEL,
  resolveMonetizationPhase,
  evaluateMonetizationGate,
  logPaywallConversionIntent,
} from "@/lib/monetizationGate";

export default function OffMarketPage() {
  const [properties, setProperties] = useState([]);
  const [state, setState] = useState("loading");
  const [sessionToken, setSessionToken] = useState("");
  const [isUniverseSeeker, setIsUniverseSeeker] = useState(false);
  const [userTier, setUserTier] = useState("starry");
  const [monetizationPhase, setMonetizationPhase] = useState(() => resolveMonetizationPhase());
  const [pioneerAccessBadge, setPioneerAccessBadge] = useState(
    () => (resolveMonetizationPhase() === MONETIZATION_PHASES.PILOT_ZERO_PAYWALL ? PIONEER_ACCESS_BADGE_TEXT : null),
  );
  const [selected, setSelected] = useState(null);
  const [message, setMessage] = useState("");
  const [sendState, setSendState] = useState("idle");
  const [sendError, setSendError] = useState("");
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);
  const dialogRef = useRef(null);
  const closeDialog = useCallback(() => {
    if (sendState === "sending") return;
    setSelected(null);
  }, [sendState]);
  useModalDialog(dialogRef, { active: Boolean(selected && mounted), onClose: closeDialog });

  const load = useCallback(async () => {
    setState("loading");
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        setState("auth");
        return;
      }
      setSessionToken(session.access_token);
      const response = await fetch("/api/off-market", {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setState(response.status === 401 || response.status === 403 ? "auth" : "error");
        return;
      }
      setProperties(data.properties || []);
      setIsUniverseSeeker(Boolean(data.isUniverseSeeker));
      setUserTier(data.userTier || "starry");
      if (data.monetizationPhase) {
        setMonetizationPhase(resolveMonetizationPhase({ phase: data.monetizationPhase }));
      }
      if ("pioneerAccessBadge" in data) {
        setPioneerAccessBadge(data.pioneerAccessBadge);
      }
      setState("ready");
    } catch {
      setState("error");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function sendContact(event) {
    event.preventDefault();
    if (!selected || !sessionToken || sendState === "sending") return;
    const trimmed = message.trim();
    if (!trimmed) {
      setSendError("Please write a short message before sending.");
      setSendState("error");
      return;
    }
    setSendState("sending");
    setSendError("");
    logPaywallConversionIntent({
      feature: "connect_spend",
      role: "seeker",
      tier: userTier,
      source: "/off-market",
      phase: monetizationPhase,
    });
    try {
      const response = await fetch("/api/deals/initiate", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${sessionToken}` },
        body: JSON.stringify({ propertySlug: selected.slug, message: trimmed, role: "buyer" }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 429) {
        const waitSec = parseRetryAfterSeconds(response.headers.get("Retry-After"));
        setSendError(
          waitSec
            ? `Too many contact requests right now. Wait ${waitSec} seconds and try again.`
            : "Too many contact requests right now. Wait a moment and try again."
        );
        setSendState("error");
        return;
      }
      if (!response.ok) {
        setSendError(data.error || "The request could not be sent. Please try again.");
        setSendState("error");
        return;
      }
      setSendState("sent");
      setMessage("");
    } catch {
      setSendError("Network error while sending request. Nothing was charged or delivered.");
      setSendState("error");
    }
  }

  const vaultDecision = evaluateMonetizationGate({
    feature: "off_market_vault",
    role: "seeker",
    tier: isUniverseSeeker ? "universe" : userTier,
    phase: monetizationPhase,
    source: "/off-market",
    silent: true,
  });

  return (
    <main className="min-h-dvh bg-background text-on-surface px-4 pt-8 pb-28 md:px-8 md:py-14">
      <div className="mx-auto max-w-5xl">
        <Link href="/property" className="inline-flex min-h-11 items-center font-label-caps text-xs uppercase tracking-[0.12em] text-gold-accent">← Live directory</Link>
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
          <h1 className="font-display-md text-3xl text-balance sm:text-4xl md:text-5xl">Off-market spaces</h1>
          <InfoTip tipId="offMarketVault" label="About Off-Market Vault" />
          {(pioneerAccessBadge || vaultDecision.badgeText) && (
            <span
              data-testid="pioneer-access-badge"
              className="inline-flex items-center gap-1.5 rounded-full border border-gold-accent/40 bg-gold-accent/10 px-3 py-1 font-mono text-[12px] font-bold uppercase tracking-[0.12em] text-gold-accent shadow-[var(--shadow-glow-soft)]"
            >
              <span>◈</span>
              <span>{pioneerAccessBadge || vaultDecision.badgeText}</span>
            </span>
          )}
        </div>
        {state === "loading" && (
          <div className="mt-6 grid gap-5 md:grid-cols-2" aria-busy="true" aria-label="Loading private inventory">
            {[1, 2].map((n) => (
              <div key={n} aria-hidden="true" className="rounded border border-surface-variant bg-surface-alt/60 p-5 animate-pulse space-y-3">
                <div className="h-3 w-32 rounded bg-gold-accent/20" />
                <div className="h-6 w-3/4 rounded bg-surface-variant/60" />
                <div className="h-4 w-1/2 rounded bg-surface-variant/40" />
                <div className="h-9 w-40 rounded bg-surface-variant/50 mt-4" />
              </div>
            ))}
          </div>
        )}
        {state === "auth" && (
          <div className="mt-6 rounded border border-surface-variant bg-surface-alt/90 p-5 sm:p-8 max-w-xl shadow-[var(--shadow-glow-soft)]">
            <h2 className="text-2xl font-display-md text-on-surface mb-2">Sign in to view private listings</h2>
            <p className="text-sm text-text-secondary leading-relaxed mb-5">
              For Universe seekers and owners of unlisted spaces.
            </p>
            <div className="flex flex-col sm:flex-row items-center gap-3">
              <Link href="/login?next=/off-market" className="min-h-11 w-full sm:w-auto px-6 rounded bg-[var(--accent-fill)] font-label-caps text-xs font-bold uppercase tracking-widest text-[var(--on-accent)] hover:bg-[var(--accent-fill-hover)] flex items-center justify-center transition-colors">
                Sign in
              </Link>
              <Link
                href="/pricing/seeker"
                onClick={() => logPaywallConversionIntent({ feature: "off_market_vault", role: "seeker", tier: "universe", source: "/off-market", phase: monetizationPhase })}
                className="min-h-11 w-full sm:w-auto px-6 rounded border border-border hover:border-gold-accent font-label-caps text-xs tracking-widest text-text-secondary hover:text-gold-accent flex items-center justify-center transition-colors"
              >
                Universe plan · {UNIVERSE_MONTHLY_PRICE_LABEL}
              </Link>
            </div>
          </div>
        )}
        {state === "error" && (
          <div role="alert" className="mt-6 border border-error/40 bg-surface-alt p-5 text-text-secondary flex flex-wrap items-center justify-between gap-4 rounded">
            <p>Private listings are temporarily unavailable.</p>
            <button type="button" onClick={load} className="min-h-11 px-4 rounded border border-gold-accent/60 font-label-caps text-xs uppercase tracking-widest text-gold-accent">
              Retry
            </button>
          </div>
        )}
        {state === "ready" && properties.length === 0 && (
          !isUniverseSeeker ? (
            <div className="mt-6 rounded border border-gold-accent/30 bg-surface-alt/90 p-5 sm:p-8 max-w-xl shadow-[var(--shadow-glow-soft)]">
              <h2 className="text-2xl font-display-md text-on-surface mb-2">Browse with Universe</h2>
              <p className="text-sm text-text-secondary leading-relaxed mb-5">
                Your plan is <span className="capitalize">{userTier}</span>. Any unlisted spaces you own appear here.
              </p>
              <Link
                href="/pricing/seeker"
                onClick={() => logPaywallConversionIntent({ feature: "off_market_vault", role: "seeker", tier: "universe", source: "/off-market", phase: monetizationPhase })}
                className="min-h-11 px-6 rounded bg-[var(--accent-fill)] font-label-caps text-xs font-bold tracking-widest text-[var(--on-accent)] hover:bg-[var(--accent-fill-hover)] inline-flex items-center justify-center transition-colors"
              >
                Universe plan · {UNIVERSE_MONTHLY_PRICE_LABEL}
              </Link>
            </div>
          ) : (
            <p className="mt-6 border border-surface-variant bg-surface-alt p-5 text-text-secondary">No off-market spaces available yet.</p>
          )
        )}

        {state === "ready" && properties.length > 0 && (
          <div className="mt-6 grid gap-5 md:grid-cols-2">
            {properties.map((property) => (
              <article key={property.id} className="rounded border border-surface-variant bg-surface-alt/80 p-5 shadow-[var(--shadow-glow-soft)]">
                <p className="font-label-caps text-[12px] tracking-[0.12em] text-text-secondary">OFF-MARKET · {property.spaceCategory || property.type || "PROPERTY"}</p>
                <h2 className="mt-3 text-2xl text-on-surface">{property.title}</h2>
                <p className="mt-2 text-sm text-text-secondary">{property.location || "Philippines"}</p>
                <div className="mt-6 flex flex-wrap items-center gap-3">
                  <InfoTip tipId="whisperPricing" label="About whisper pricing" />
                  {property.contactAvailable ? (
                    <button
                      type="button"
                      className="min-h-11 rounded border border-gold-accent/60 px-3 py-2 font-label-caps text-[12px] tracking-widest text-gold-accent"
                      onClick={() => {
                        logPaywallConversionIntent({
                          feature: "connect_spend",
                          role: "seeker",
                          tier: userTier,
                          source: "/off-market",
                          phase: monetizationPhase,
                        });
                        setSelected(property);
                        setSendState("idle");
                        setSendError("");
                      }}
                    >
                      Request contact · 1 Connect
                    </button>
                  ) : (
                    <span className="text-xs text-text-secondary">Owner hasn’t opened contact.</span>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}

        {selected && mounted && createPortal(
          <div
            className={`fixed inset-0 z-[1100] flex items-end justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:items-center ${entrance.backdrop}`}
            style={{ background: "var(--modal-scrim)" }}
            onClick={(event) => {
              if (event.target === event.currentTarget) closeDialog();
            }}
          >
            <form
              ref={dialogRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="off-market-contact-title"
              onSubmit={sendContact}
              className={`w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded border border-gold-accent/50 bg-surface p-5 ${entrance.panel}`}
              style={{ boxShadow: "var(--shadow-glow-soft)" }}
            >
              <div className="flex items-start justify-between gap-4">
                <div><p className="font-label-caps text-[12px] tracking-[0.12em] text-gold-accent">ONE-CONNECT CONTACT</p><h2 id="off-market-contact-title" className="mt-2 text-xl">{selected.title}</h2></div>
                <button type="button" className="min-h-11 min-w-11 text-2xl text-text-secondary" aria-label="Close contact form" onClick={closeDialog}>×</button>
              </div>
              <p className="mt-4 text-sm text-text-secondary">The owner has enabled Quietly open to offers. Decline, non-response, or timeout does not create an automatic refund.</p>
              <textarea
                aria-label="Message for the property owner"
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                className="mt-4 min-h-28 w-full rounded border border-surface-variant bg-background p-3 text-base md:text-sm text-on-surface"
                placeholder="What would you like to ask?"
                required
              />
              <button type="submit" disabled={sendState === "sending" || sendState === "sent"} className="mt-4 min-h-11 w-full rounded bg-[var(--accent-fill)] px-4 py-3 font-label-caps text-xs font-bold tracking-widest text-[var(--on-accent)] hover:bg-[var(--accent-fill-hover)] transition-colors disabled:opacity-50">{sendState === "sending" ? "SENDING…" : sendState === "sent" ? "REQUEST SENT" : "SEND REQUEST · 1 CONNECT"}</button>
              <PrivacyNotice />
              {sendState === "sent" && (
                <div role="status" className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-success">
                  <span>Request sent to the owner.</span>
                  <Link href="/dashboard/inbox" className="min-h-11 inline-flex items-center font-label-caps text-xs uppercase tracking-widest text-gold-accent underline">
                    Open Inbox
                  </Link>
                </div>
              )}
              {sendState === "error" && <p role="alert" className="mt-3 text-sm text-error">{sendError || "The request could not be sent. No successful delivery should be treated as a completed contact."}</p>}
            </form>
          </div>,
          document.body
        )}
      </div>
    </main>
  );
}
