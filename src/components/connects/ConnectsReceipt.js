"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { Handshake } from "lucide-react";
import { dealThreadHref } from "@/lib/deals/dealThreadLink";
import entrance from "@/components/ui/OverlayEntrance.module.css";

// ─────────────────────────────────────────────────────────────────────────
// CONNECTS RECEIPT  (NEW_IDEAS.md §38.2, built §40.13)
//
// §38's headline rule: "Every Connect spent must produce a visible,
// confirmable event. Silence after spending is a broken promise."
//
// This is that event. It existed only as a spec until 2026-08-05 — §38.7
// ticked it, but no such component was ever written, so a user spent real
// currency and got a generic "Connection Established" panel that quoted no
// figure at all.
//
// EVERY NUMBER HERE COMES FROM THE SERVER. `connects_spent` and
// `connects_remaining` are read straight off the /api/deals/initiate
// response, which reads them off the `spend_connects` RPC's return — the same
// transaction that moved the balance. Nothing on this screen is derived,
// defaulted, or computed client-side. If a field is missing it is omitted,
// never filled with a plausible-looking number: this is a receipt for money,
// and a wrong receipt is worse than no receipt.
// ─────────────────────────────────────────────────────────────────────────

export default function ConnectsReceipt({ receipt, propertyTitle, recipientLabel, onDismiss }) {
  const heading = useRef(null);
  useEffect(() => {
    heading.current?.focus();
  }, [receipt]);
  if (!receipt) return null;

  const spent = Number.isFinite(receipt.connects_spent) ? receipt.connects_spent : null;
  const remaining = Number.isFinite(receipt.connects_remaining) ? receipt.connects_remaining : null;

  return (
    <div className={`text-center py-6 flex flex-col items-center gap-1 ${entrance.panel}`}>
      {/* Static receipt confirmation emblem (CSS entrance, zero perpetual loops). */}
      <div className="relative w-16 h-16 mb-3 flex items-center justify-center">
        <div className="w-16 h-16 rounded-full bg-gold-accent/10 border border-gold-accent/40 flex items-center justify-center">
          <Handshake size={28} className="text-gold-accent" aria-hidden="true" />
        </div>
      </div>

      <h2 ref={heading} tabIndex={-1} className="font-mono text-[12px] tracking-[0.12em] uppercase text-gold-accent">
        Request sent
      </h2>

      {spent !== null && (
        <p className="font-data-tabular text-4xl text-gold-bright leading-tight mt-1">
          {spent}
          <span className="font-mono text-xs tracking-widest uppercase text-gold-accent/70 ml-2">
            {spent === 1 ? "Connect" : "Connects"}
          </span>
        </p>
      )}

      <div className="w-full max-w-xs mt-5 border-t border-surface-variant pt-4 text-left space-y-2">
        <ReceiptRow label="Property" value={propertyTitle} />
        <ReceiptRow label="Via" value={recipientLabel} />
        {/* Omitted rather than zero-filled when the server didn't send it.
            A balance of "0" that is actually "unknown" would send someone to
            support over a wallet that is fine. */}
        {remaining !== null && (
          <ReceiptRow
            label="Balance left"
            value={`${remaining} ${remaining === 1 ? "Connect" : "Connects"}`}
            mono
          />
        )}
      </div>

      {/* §38.3: the request is DELIVERED, not accepted. This used to read
          "your chatbox is now open," which will be flatly untrue the moment
          the §40.9 migration lands — and is misleading even today, because
          the recipient has not agreed to anything yet. */}
      {/* No deadline is quoted, because there isn't one (§40.15). Requests
          stay open until answered or withdrawn. Never reintroduce a countdown
          here without a real mechanism behind it. */}
      <p className="text-xs text-text-secondary leading-relaxed max-w-xs mt-5">
        Your request stays open until they reply; there&apos;s no deadline. You
        can withdraw it from your inbox at any time.
        {spent > 0 && " Spent Connects aren’t returned."}
      </p>

      <Link
        href={dealThreadHref(receipt.dealId)}
        onClick={onDismiss}
        className="mt-5 w-full max-w-xs min-h-11 inline-flex items-center justify-center py-3 px-4 rounded-lg bg-[var(--accent-fill)] text-[var(--on-accent)] font-mono text-xs uppercase tracking-widest font-bold hover:bg-[var(--accent-fill-hover)] transition-colors"
      >
        {receipt.dealId ? "View pending conversation →" : "Open Inbox →"}
      </Link>
    </div>
  );
}

function ReceiptRow({ label, value, mono = false }) {
  if (!value) return null; // Honest Blank Rule — no "—" placeholders on a receipt.
  return (
    <div className="flex justify-between items-baseline gap-4">
      <span className="font-mono text-[12px] uppercase tracking-widest text-text-muted shrink-0">
        {label}
      </span>
      <span className={`text-sm text-on-surface text-right ${mono ? "font-data-tabular" : ""}`}>
        {value}
      </span>
    </div>
  );
}
