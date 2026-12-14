"use client";

// ═══════════════════════════════════════════════════════════════
// ShareModal — the one share surface.
//
// Rebuilt 2026-08-13. Three things were wrong with the previous version and
// each fix is load-bearing, so please read before simplifying:
//
// 1. FACEBOOK SILENTLY ATE THE COPY. `sharer.php` accepts only `u=`. It ignores
//    `quote=` and every text parameter — deliberate on Facebook's side, not a
//    bug we can route around. The carefully built briefing was simply discarded
//    and the user got a bare link. Same for LinkedIn's share-offsite dialog and
//    for Messenger's app scheme. Those channels are now COPY-THEN-OPEN: the
//    text goes to the clipboard, the user is told in plain words to paste it,
//    and only then does the platform open.
//
//    1b. FACEBOOK WITH AN APP ID. When NEXT_PUBLIC_FACEBOOK_APP_ID is set, the
//    Facebook button instead opens the Share dialog with the full caption
//    (hashtags included) prefilled via `quote` plus a first-class `hashtag` —
//    the closest Facebook allows to one-tap sharing. The user still reviews
//    and taps Post; silent auto-posting to timelines does not exist
//    (publish_actions died in 2019). The caption is ALSO copied as backup
//    because the dialog sometimes drops `quote`.
//
// 2. NO VIBER, NO MESSENGER. For a Philippine platform that is backwards —
//    those are where listings actually get forwarded here. X is marginal.
//
// 3. NOTHING WAS MEASURABLE. Every outbound link now carries per-channel UTM
//    parameters and an opaque `ref` (see src/lib/shareAttribution.js), and a
//    GA4 outcome event fires when the share actually leaves.
//
// Also merged in: the three ready-to-post formats from buildPromoPack(), which
// used to live only behind the separate "AI Promote" button where nobody
// looking for Share would ever find them (owner ruling 2026-08-13: surface
// them here, ungated — they are promotional material and reach beats gating).
// These are the DETERMINISTIC formats built client-side from the listing's own
// recorded facts. They are not the AI route, so there is no request, no key and
// no tier resolution involved — nothing was un-gated server-side.
//
// COMPLIANCE: every string rendered here originates in shareBriefing.js, which
// is where the "no monetary values in share copy" rule is enforced. Do not
// introduce copy that bypasses it.
// ═══════════════════════════════════════════════════════════════

import React, { useState, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import useModalDialog from "@/components/ui/useModalDialog";
import {
  Share2, Copy, Check, Globe, MessageSquare, MessageCircle,
  Send, Mail, Link2, X, Phone, Navigation,
} from "lucide-react";
import { buildShareText, buildPromoPack } from "@/lib/shareBriefing";
import {
  buildShareUrl, cleanPropertyUrl, computeViaBaseUrl, resolveShareRef,
} from "@/lib/shareAttribution";
import { getSession } from "@/lib/authClient";
import { trackEvent, GA_EVENTS } from "@/lib/analytics";
import entrance from "@/components/ui/OverlayEntrance.module.css";
import LuxuryStoryStudio from "./LuxuryStoryStudio";

// A-193: the default is always the clean public canonical link.
const PUBLIC_VIA = Object.freeze({ eligible: false, promoterType: null, promoterSlug: null });

// What a verified link means for each relationship that can earn one.
const VIA_ROLE_COPY = Object.freeze({
  owner: "You own this property. Visitors who open this link reach you first, as the property owner.",
  broker: "You are an accepted broker on this property. Visitors who open this link reach your contact card first.",
  operator: "You operate space in this property. Visitors who open this link reach you first for that space.",
});

// `prefill: false` means the platform will NOT carry our text, so we must copy
// it to the clipboard first and say so. This flag is the whole of Task 3.
const CHANNELS = [
  { key: "viber",     name: "Viber",     icon: <MessageCircle size={18} />, prefill: true  },
  { key: "messenger", name: "Messenger", icon: <Send size={18} />,          prefill: false },
  { key: "facebook",  name: "Facebook",  icon: <Globe size={18} />,         prefill: false },
  { key: "whatsapp",  name: "WhatsApp",  icon: <Phone size={18} />,         prefill: true  },
  { key: "telegram",  name: "Telegram",  icon: <Navigation size={18} />,    prefill: true  },
  { key: "linkedin",  name: "LinkedIn",  icon: <Globe size={18} />,         prefill: false },
  { key: "x",         name: "X",         icon: <MessageSquare size={18} />, prefill: true  },
  { key: "email",     name: "Email",     icon: <Mail size={18} />,          prefill: true  },
  { key: "copy",      name: "Copy",      icon: <Link2 size={18} />,         prefill: true  },
];

// Clipboard with a legacy fallback for blocked/insecure contexts. Mirrors the
// helper in BottomNav.js. Returns whether the text actually landed.
async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the legacy path */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

// Facebook App ID for the Feed dialog (quote prefill). Plain web share
// needs no ID and stays the default; only set this when the owner has
// registered a Facebook app and added its domain to the app settings.
const FACEBOOK_APP_ID = process.env.NEXT_PUBLIC_FACEBOOK_APP_ID || "";

// The Share dialog is the closest Facebook allows to one-tap posting: the
// caption (with hashtags) arrives via `quote` plus a first-class `hashtag`,
// and the user reviews + taps Post. Silent auto-posting to timelines is
// dead (publish_actions, 2019), so any flow promising "posts for you" is
// lying — this one doesn't. Community reports say the dialog sometimes
// drops `quote`; the handleChannel flow below always keeps a clipboard
// backup, so a dropped quote degrades to paste, never to an empty post.
export function facebookShareHref(url, quote) {
  const params = new URLSearchParams({
    app_id: FACEBOOK_APP_ID,
    href: url,
    quote,
    hashtag: "#ScoutIt",
    display: "popup",
    redirect_uri: url,
  });
  return `https://www.facebook.com/dialog/share?${params.toString()}`;
}

export function channelHref(key, url, text) {
  const u = encodeURIComponent(url);
  const t = encodeURIComponent(text);
  switch (key) {
    case "viber":
      // Viber's forward scheme takes free text; the URL lives inside the text.
      return `viber://forward?text=${t}`;
    case "messenger":
      // The Messenger SEND dialog (facebook.com/dialog/send) requires a
      // registered Facebook App ID. There is none anywhere in this repo, and
      // inventing one produces a broken dialog — so we use the app scheme,
      // which works on a phone with Messenger installed and does nothing on
      // desktop. Obtaining an App ID is an owner task; see the handoff doc.
      return `fb-messenger://share?link=${u}`;
    case "facebook":
      // With an App ID the caption (hashtags included) arrives prefilled in
      // Facebook's own composer. Without one, sharer.php carries the link
      // only and the copy-then-open flow below covers the text.
      if (FACEBOOK_APP_ID && text) return facebookShareHref(url, text);
      return `https://www.facebook.com/sharer/sharer.php?u=${u}`;
    case "whatsapp":
      // wa.me carries the full text on desktop and mobile. No registration.
      return `https://wa.me/?text=${t}`;
    case "telegram":
      // t.me share carries text + a link preview. No registration.
      return `https://t.me/share/url?url=${u}&text=${t}`;
    case "linkedin":
      return `https://www.linkedin.com/sharing/share-offsite/?url=${u}`;
    case "x":
      return `https://twitter.com/intent/tweet?text=${t}`;
    case "email":
      return `mailto:?subject=${encodeURIComponent("ScoutIt Market Intelligence Briefing")}&body=${t}`;
    default:
      return url;
  }
}

function CopyRow({ label, text }) {
  const [done, setDone] = useState(false);
  return (
    <div className="mb-4">
      <div className="flex items-center justify-between mb-1.5 gap-2">
        <span className="text-[12px] font-mono uppercase tracking-[0.14em] text-gold-accent truncate">
          {label}
        </span>
        <button
          type="button"
          onClick={async () => {
            const ok = await copyText(text);
            setDone(ok);
            setTimeout(() => setDone(false), 2000);
          }}
          aria-label={`Copy ${label}`}
          className="shrink-0 min-h-11 px-2 flex items-center gap-1 text-[12px] text-on-surface/70 hover:text-gold-accent transition-colors"
        >
          {done ? <Check size={13} /> : <Copy size={13} />}
          {done ? "Copied" : "Copy"}
        </button>
      </div>
      {/* An attributed share URL is a single unbroken ~110-character token, so
          the wrap rule here is load-bearing at 375px. Verified by rendering
          against the real compiled Tailwind: document scrollWidth stays 375. */}
      <div className="bg-background/80 border border-on-surface/10 rounded p-3 text-[13px] text-on-surface/85 leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
        {text}
      </div>
    </div>
  );
}

export default function ShareModal({
  isOpen,
  onClose,
  shareText,
  propertyUrl,
  property = null,
  userId = null,
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);
  const dialogRef = useRef(null);
  useModalDialog(dialogRef, { active: isOpen, onClose });

  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState("");
  const [ref, setRef] = useState("");
  const [showFormats, setShowFormats] = useState(false);
  const [activeTab, setActiveTab] = useState("channels");
  // A-193: what this caller may promote on THIS property. Defaults to the public
  // canonical link; only the server eligibility check can upgrade it.
  const [via, setVia] = useState(PUBLIC_VIA);

  // Minted once per open. A failure here yields "" and attribution silently
  // degrades to channel-only — it must never block a share.
  useEffect(() => {
    if (!isOpen) return undefined;
    let alive = true;
    resolveShareRef(userId)
      .then((code) => { if (alive) setRef(code); })
      .catch(() => {});
    return () => { alive = false; };
  }, [isOpen, userId]);

  const slug = property?.slug || property?.id || "";

  // A-193: ask the server what this caller is authorised to promote. Anonymous,
  // unrelated, or failed lookups all land on the public canonical link — sharing
  // must never show an error gate.
  useEffect(() => {
    if (!isOpen || !slug) return undefined;
    let alive = true;
    (async () => {
      try {
        const { data: { session } } = await getSession();
        const token = session?.access_token;
        if (!token) { if (alive) setVia(PUBLIC_VIA); return; }
        const res = await fetch(`/api/property/${encodeURIComponent(slug)}/via/eligibility`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        const body = res.ok ? await res.json() : null;
        if (alive) {
          setVia(body?.eligible && body?.promoterSlug
            ? { eligible: true, promoterType: body.promoterType, promoterSlug: body.promoterSlug }
            : PUBLIC_VIA);
        }
      } catch {
        if (alive) setVia(PUBLIC_VIA);
      }
    })();
    return () => { alive = false; };
  }, [isOpen, slug]);

  const rawBaseUrl = useMemo(() => {
    if (propertyUrl) return cleanPropertyUrl(propertyUrl);
    if (typeof window !== "undefined") return cleanPropertyUrl(window.location.href);
    return "";
  }, [propertyUrl]);

  const baseUrl = useMemo(
    () => computeViaBaseUrl(rawBaseUrl, via.eligible ? via.promoterSlug : null),
    [rawBaseUrl, via]
  );

  // Text for a given channel: rebuilt against that channel's attributed URL so
  // the link inside the copy matches the link the platform receives. Without a
  // property object we fall back to the pre-built string the caller passed.
  // X is the one channel with a hard ceiling. Measured against the live
  // catalogue, every listing overflowed 280 by 40-186 characters, so the
  // composer opened with the post button dead and the sender had to hand-cut
  // the copy. `limit: "x"` measures with X's t.co rule (a link always costs
  // 23) and steps down to a shorter factual shape only when it has to.
  const textFor = (channelKey) => {
    const url = buildShareUrl(baseUrl, { channel: channelKey, ref });
    if (property) return buildShareText(property, url, channelKey === "x" ? { limit: "x" } : undefined);
    return shareText || url;
  };

  const promo = useMemo(() => {
    if (!property) return null;
    return buildPromoPack(property, buildShareUrl(baseUrl, { channel: "copy", ref }));
  }, [property, baseUrl, ref]);

  if (!isOpen || !mounted) return null;

  const fireShared = (channel) =>
    trackEvent(GA_EVENTS.SHARE_COMPLETED, {
      channel,
      property_slug: slug || undefined,
      ref: ref || undefined,
    });

  const handleChannel = async (channel) => {
    const url = buildShareUrl(baseUrl, { channel: channel.key, ref });
    const text = textFor(channel.key);

    if (channel.key === "copy") {
      const ok = await copyText(text);
      setNotice(ok ? "Briefing copied. Paste it anywhere." : "Couldn't copy: select the text below.");
      if (ok) fireShared("copy");
      setTimeout(() => setNotice(""), 4000);
      return;
    }

    // Whether the platform carries our text itself. Facebook does only via
    // the Share dialog (needs the App ID above); otherwise it is copy-then-
    // open like LinkedIn and Messenger.
    const prefill =
      channel.key === "facebook" ? Boolean(FACEBOOK_APP_ID) : channel.prefill;

    // Facebook always lands on the clipboard too: the dialog sometimes drops
    // `quote`, and a silent empty composer is worse than an invisible backup
    // copy nobody pastes. Everywhere else the clipboard only runs when the
    // platform cannot carry the text — and the user is told, rather than left
    // wondering where the copy went. Opening happens regardless of clipboard
    // success; a blocked clipboard should not also block the share.
    if (!prefill || channel.key === "facebook") {
      const ok = await copyText(text);
      setNotice(
        ok
          ? (channel.key === "facebook" && FACEBOOK_APP_ID
              ? "Caption prefilled: review the hashtags, then hit Post. Backup copy kept."
              : `Briefing copied: paste it into the ${channel.name} post.`)
          : `${channel.name} can't carry the text. Copy it below, then paste.`
      );
      setTimeout(() => setNotice(""), 6000);
    }

    // A blocked popup opens nothing — claiming the share left the app then
    // would be intent counted as outcome (analytics.js contract: completed
    // fires only when the share actually leaves).
    const win = window.open(channelHref(channel.key, url, text), "_blank", "noopener,noreferrer");
    if (win) {
      fireShared(channel.key);
    } else {
      setNotice(`A popup blocker stopped ${channel.name} from opening: allow popups, then try again.`);
      setTimeout(() => setNotice(""), 6000);
    }
  };

  const handleCopyRaw = async () => {
    const ok = await copyText(textFor("copy"));
    setCopied(ok);
    if (ok) fireShared("copy");
    setTimeout(() => setCopied(false), 2000);
  };

  return createPortal(
    <div className="fixed inset-0 z-[1100] flex items-end sm:items-center justify-center p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-4 pointer-events-none">
      <div
        className={`absolute inset-0 backdrop-blur-sm pointer-events-auto ${entrance.backdrop}`}
        style={{ background: "var(--modal-scrim)" }}
        onClick={onClose}
      />

      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Share this briefing"
        className={`relative w-full max-w-md max-h-[88vh] flex flex-col overflow-hidden bg-surface border border-gold-accent/20 sm:rounded-xl rounded-t-2xl shadow-2xl pointer-events-auto ${entrance.panel}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-on-surface/5 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 shrink-0 rounded-full bg-gold-accent/10 flex items-center justify-center text-gold-accent">
              <Share2 size={16} strokeWidth={2} />
            </div>
            <h3 className="text-lg font-serif text-on-surface truncate">Share Briefing</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share modal"
            className="min-h-11 min-w-11 shrink-0 flex items-center justify-center rounded-full text-on-surface/70 hover:text-on-surface hover:bg-on-surface/5 transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Tab Selection */}
        {property && (
          <div className="flex border-b border-on-surface/10 px-4 sm:px-5 bg-on-surface/[0.02] shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab("channels")}
              className={`py-2.5 px-3 text-xs font-mono uppercase tracking-[0.12em] border-b-2 transition-colors ${
                activeTab === "channels"
                  ? "border-gold-accent text-gold-accent font-bold"
                  : "border-transparent text-on-surface/70 hover:text-on-surface"
              }`}
            >
              Channels & Copy
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("studio")}
              className={`py-2.5 px-3 text-xs font-mono uppercase tracking-[0.12em] border-b-2 transition-colors flex items-center gap-1.5 ${
                activeTab === "studio"
                  ? "border-gold-accent text-gold-accent font-bold"
                  : "border-transparent text-on-surface/70 hover:text-on-surface"
              }`}
            >
              <span>9:16 Story Studio & QR</span>
              <span className="px-1.5 py-0.5 rounded text-xs bg-gold-accent/20 text-gold-accent font-bold">
                NEW
              </span>
            </button>
          </div>
        )}

        {activeTab === "studio" && property ? (
          <div className="overflow-y-auto flex-1 custom-scrollbar">
            <LuxuryStoryStudio
              property={property}
              shareUrl={buildShareUrl(baseUrl, { channel: "copy", ref })}
              onClose={onClose}
            />
          </div>
        ) : (
          <>
            {/* Body */}
            <div className="p-4 sm:p-5 overflow-y-auto flex-1 custom-scrollbar">
              <p className="text-[13px] text-text-secondary mb-4">
                Share this property&apos;s market intelligence with your network or clients.
              </p>

              {/* A-193: VIA priority link is auto-detected from the caller's relationship to
                  THIS property (owner / accepted broker / co-operator). There is deliberately
                  no input: nobody can type their way into Position Zero. Everyone else shares
                  the clean public canonical link with no friction and no error state. */}
              {property && via.eligible && (
                <div
                  className="mb-4 p-3 rounded-lg bg-surface border border-gold-accent/30 flex flex-col gap-1.5"
                  data-testid="via-verified-panel"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-gold-accent" />
                      <span className="text-xs font-mono uppercase tracking-wider text-gold-accent font-bold">
                        [●] Verified VIA Priority Link
                      </span>
                    </div>
                    <span className="text-xs font-mono text-on-surface/60">30-Day Lock</span>
                  </div>
                  <p className="text-xs text-text-secondary leading-tight m-0">
                    {VIA_ROLE_COPY[via.promoterType] || VIA_ROLE_COPY.broker}
                  </p>
                </div>
              )}


              <div className="grid grid-cols-4 gap-2 mb-3">
                {CHANNELS.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => handleChannel(c)}
                    aria-label={`Share via ${c.name}`}
                    className="min-w-0 flex flex-col items-center justify-center gap-1.5 py-3 px-1 rounded-lg bg-on-surface/5 border border-on-surface/5 text-on-surface/70 transition-all hover:bg-on-surface/10 hover:text-gold-accent motion-safe:active:scale-[0.97]"
                  >
                    {c.icon}
                    <span className="text-[12px] font-mono uppercase tracking-[0.08em] truncate max-w-full">
                      {c.name}
                    </span>
                  </button>
                ))}
              </div>

              {/* Plain-language status. This is the visible half of Task 3 — the
                  copy-then-open flow only works if the user is actually told. */}
              {notice && (
                <div
                  role="status"
                  aria-live="polite"
                  className="mb-4 px-3 py-2 rounded border border-gold-accent/30 bg-gold-accent/10 text-[12px] text-gold-accent"
                >
                  {notice}
                </div>
              )}

              <div className="relative mt-5">
                <div className="absolute -top-2.5 left-3 px-2 bg-surface text-[12px] uppercase tracking-[0.14em] text-gold-accent font-mono">
                  Raw Briefing Text
                </div>
                <textarea
                  readOnly
                  aria-label="Raw briefing text"
                  className="w-full h-28 bg-background border border-on-surface/10 rounded-lg p-4 pt-5 text-base sm:text-[13px] text-on-surface/80 font-mono resize-none focus:outline-none focus:border-gold-accent/50 transition-colors custom-scrollbar"
                  value={textFor("copy")}
                />
              </div>

              {/* Ready-to-post formats — previously stranded behind AI Promote. */}
              {promo && (
                <div className="mt-5 border-t border-on-surface/5 pt-4">
                  <button
                    type="button"
                    onClick={() => setShowFormats((v) => !v)}
                    aria-expanded={showFormats}
                    className="w-full min-h-11 flex items-center justify-between text-[12px] font-mono uppercase tracking-[0.14em] text-on-surface/60 hover:text-gold-accent transition-colors"
                  >
                    <span>Ready-to-post formats</span>
                    <span aria-hidden="true">{showFormats ? "−" : "+"}</span>
                  </button>

                  {showFormats && (
                    <div className="mt-4">
                      <CopyRow label="Short Pitch (Viber / X)" text={promo.fastPitch} />
                      <CopyRow label="Executive Summary (LinkedIn / Email)" text={promo.executiveSummary} />
                      <CopyRow label="Editorial Hook (Facebook / Instagram)" text={promo.editorialHook} />
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="p-4 sm:p-5 pt-3 shrink-0 border-t border-on-surface/5">
              <button
                type="button"
                onClick={handleCopyRaw}
                aria-label="Copy the raw briefing text"
                className={`w-full min-h-11 flex items-center justify-center gap-2 py-3 rounded-lg font-medium text-sm transition-[transform,background-color,border-color,color] duration-150 ease-out active:scale-[0.98] touch-manipulation ${
                  copied
                    ? "bg-success/10 text-success border border-success/20"
                    : "bg-[var(--accent-fill)] text-[var(--on-accent)] hover:bg-[var(--accent-fill-hover)]"
                }`}
              >
                {copied ? (
                  <>
                    <Check size={16} strokeWidth={3} />
                    <span>Copied to Clipboard</span>
                  </>
                ) : (
                  <>
                    <Copy size={16} />
                    <span>Copy Raw Text</span>
                  </>
                )}
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body
  );
}

