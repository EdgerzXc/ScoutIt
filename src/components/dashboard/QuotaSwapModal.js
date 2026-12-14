"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { ArrowRight, ArrowLeftRight, Sparkles, X, ShieldAlert } from "lucide-react";
import { useModalDialog } from "@/components/ui/useModalDialog";
import { ROLE_MONTHLY_PRICES_PHP } from "@/lib/monetizationGate";

const OWNER_PRICES = ROLE_MONTHLY_PRICES_PHP.owner;
const UPGRADE_TARGETS = {
  starry: { name: "Solar", price: `₱${OWNER_PRICES.solar.toLocaleString()}/mo`, limit: "5 Live Listings" },
  solar: { name: "Cluster", price: `₱${OWNER_PRICES.cluster.toLocaleString()}/mo`, limit: "20 Live Listings" },
  cluster: { name: "Universe", price: `₱${OWNER_PRICES.universe.toLocaleString()}/mo`, limit: "Unlimited Live Listings" },
};

export default function QuotaSwapModal({
  open,
  tier = "starry",
  limit = 1,
  currentActiveCount = 1,
  liveProperties = [],
  listingTitle = null,
  busy = false,
  error = null,
  onSwap,
  onCancel,
}) {
  const [selectedSwapId, setSelectedSwapId] = useState(liveProperties[0]?.id || "");
  const cardRef = useRef(null);

  useEffect(() => {
    if (!open) {
      setSelectedSwapId("");
      return;
    }
    if (!liveProperties.length) {
      setSelectedSwapId("");
      return;
    }
    setSelectedSwapId((prev) =>
      prev && liveProperties.some((prop) => prop.id === prev) ? prev : liveProperties[0].id
    );
  }, [open, liveProperties]);

  useModalDialog(cardRef, { active: open, onClose: busy ? undefined : onCancel });

  if (!open || typeof document === "undefined") return null;

  const normalizedTier = String(tier || "starry").toLowerCase();
  const upgrade = UPGRADE_TARGETS[normalizedTier] || null;

  const handleConfirmSwap = () => {
    if (!selectedSwapId || busy) return;
    onSwap?.(selectedSwapId);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[1100] flex items-end sm:items-center justify-center bg-background/80 backdrop-blur-md p-0 sm:p-4 animate-in fade-in duration-200"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel?.();
      }}
    >
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="quota-swap-title"
        className="relative w-full max-w-lg rounded-t-2xl sm:rounded-2xl border border-gold-accent/35 bg-surface p-6 sm:p-7 shadow-2xl max-h-[90dvh] overflow-y-auto"
      >
        {/* Top Header */}
        <div className="flex items-start justify-between gap-4 mb-4">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-gold-accent/30 bg-gold-accent/10 text-gold-bright text-xs font-mono uppercase tracking-widest mb-2">
              <ShieldAlert size={13} aria-hidden="true" />
              <span>Active Listing Limit ({currentActiveCount}/{limit})</span>
            </div>
            <h2 id="quota-swap-title" className="text-xl sm:text-2xl font-display text-on-surface tracking-wide">
              Listing Cap Reached
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            aria-label="Close dialog"
            className="p-2 -mr-1 -mt-1 text-text-secondary hover:text-on-surface rounded-lg transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center disabled:opacity-40"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <p className="text-xs sm:text-sm text-text-secondary leading-relaxed mb-5">
          Your <strong className="text-on-surface uppercase font-mono">{tier}</strong> plan includes{" "}
          <strong className="text-gold-bright">{limit} active live {limit === 1 ? "listing" : "listings"}</strong>. To publish{" "}
          <strong className="text-on-surface">&ldquo;{listingTitle || "this property"}&rdquo;</strong>, choose an existing live property to move into your private Off-Market cloud{upgrade ? ", or upgrade your plan" : ""}.
        </p>

        {error && (
          <div role="alert" className="p-3 mb-4 rounded-xl border border-error/40 bg-error/10 text-error text-xs leading-relaxed">
            {error}
          </div>
        )}

        {/* Option 1: Swap with live property */}
        <div className="p-4 rounded-xl border border-gold-accent/35 bg-surface-alt/60 mb-4">
          <div className="flex items-center gap-2 mb-2">
            <ArrowLeftRight size={15} className="text-gold-bright" aria-hidden="true" />
            <h3 className="text-xs font-mono uppercase tracking-wider text-on-surface">
              Option 1: Move an asset Off-Market (Free)
            </h3>
          </div>
          <p className="text-xs text-text-secondary mb-3 leading-relaxed">
            The selected property will be moved into your private Off-Market cloud at zero cost. It remains safe, accessible only to you, and frees up your live slot immediately.
          </p>

          {liveProperties.length === 0 ? (
            <p className="text-xs text-text-muted mb-4">No active live properties are available to move off-market right now.</p>
          ) : (
            <div className="space-y-2 mb-4">
              {liveProperties.map((prop) => (
                <label
                  key={prop.id}
                  className={`flex items-center gap-3 p-3 min-h-[44px] rounded-lg border cursor-pointer transition-colors text-xs ${
                    selectedSwapId === prop.id
                      ? "border-gold-accent bg-gold-accent/10 text-on-surface"
                      : "border-surface-variant bg-surface/60 text-text-secondary hover:border-gold-accent/40"
                  }`}
                >
                  <input
                    type="radio"
                    name="swapProperty"
                    value={prop.id}
                    checked={selectedSwapId === prop.id}
                    onChange={() => setSelectedSwapId(prop.id)}
                    className="accent-gold-accent w-4 h-4"
                  />
                  <span className="flex-1 font-medium truncate">{prop.title}</span>
                  <span className="text-gold-bright font-mono text-xs uppercase">Live</span>
                </label>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={handleConfirmSwap}
            disabled={!selectedSwapId || busy}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-gold-bright text-background font-semibold text-xs tracking-wider uppercase transition-transform hover:scale-[1.01] active:scale-[0.99] disabled:opacity-50 disabled:pointer-events-none flex items-center justify-center gap-2"
          >
            {busy ? (
              <span>Swapping &amp; Publishing...</span>
            ) : (
              <>
                <span>Swap to Off-Market &amp; Publish</span>
                <ArrowRight size={14} aria-hidden="true" />
              </>
            )}
          </button>
        </div>

        {/* Option 2: Upgrade Tier (hidden when already on Universe) */}
        {upgrade && (
          <div className="p-4 rounded-xl border border-surface-variant bg-surface-alt/30 mb-5">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <div className="flex items-center gap-2">
                <Sparkles size={14} className="text-gold-bright" aria-hidden="true" />
                <h3 className="text-xs font-mono uppercase tracking-wider text-on-surface">
                  Option 2: Upgrade to {upgrade.name}
                </h3>
              </div>
              <span className="text-xs font-mono text-gold-bright">{upgrade.price}</span>
            </div>
            <p className="text-xs text-text-secondary mb-3 leading-relaxed">
              Expand your active portfolio to {upgrade.limit} without taking any property off-market.
            </p>
            <Link
              href="/pricing/owner"
              className="inline-flex items-center gap-1.5 text-xs text-gold-bright font-mono tracking-wider uppercase hover:underline min-h-[44px]"
            >
              <span>View {upgrade.name} Plans</span>
              <ArrowRight size={12} aria-hidden="true" />
            </Link>
          </div>
        )}

        {/* Cancel Action */}
        <div className="text-center">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="text-xs font-mono uppercase tracking-wider text-text-secondary hover:text-on-surface min-h-[44px] px-4"
          >
            Cancel and Keep as Draft
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
