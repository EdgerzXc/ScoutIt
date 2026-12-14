"use client";

import { useRef } from "react";
import { createPortal } from "react-dom";
import { Eye } from "lucide-react";
import useModalDialog from "@/components/ui/useModalDialog";
import { formatDayHeading, formatShortRange } from "@/lib/calendar/calendarDates";
import overlayMotion from "@/components/ui/OverlayEntrance.module.css";

/**
 * Read-only detail for a viewing appointment. Viewings aren't free-form
 * editable — the host can only accept/decline a pending request here.
 * @param {{ viewing: object|null, onRespond, respondingId, onClose }} props
 */
export default function ViewingDetailModal({ viewing, onRespond, respondingId, onClose }) {
  const dialogRef = useRef(null);
  const busy = Boolean(viewing && respondingId === viewing.id);
  const handleClose = () => {
    if (busy) return;
    onClose?.();
  };
  useModalDialog(dialogRef, { active: Boolean(viewing), onClose: handleClose });

  if (!viewing || typeof document === "undefined") return null;

  const canRespond = viewing.status === "pending" && viewing.isHost;

  return createPortal(
    <div
      className={`${overlayMotion.backdrop} fixed inset-0 z-[1100] flex items-end sm:items-center justify-center backdrop-blur-sm p-0 sm:p-4`}
      style={{ background: "var(--modal-scrim)" }}
      onClick={handleClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="viewing-detail-title"
        className={`${overlayMotion.panel} w-full sm:max-w-md bg-surface border border-surface-variant rounded-t-2xl sm:rounded-lg shadow-2xl cal-lens`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-surface-variant">
          <span className="inline-flex items-center gap-1.5 text-[12px] uppercase tracking-wider font-mono text-[var(--sapphire)]">
            <Eye size={14} aria-hidden="true" /> Property Viewing
          </span>
          <button
            type="button"
            onClick={handleClose}
            disabled={busy}
            className="min-h-11 min-w-11 flex items-center justify-center text-text-muted hover:text-on-surface text-xl leading-none disabled:opacity-40"
            aria-label="Close"
          >
            ×
          </button>
        </div>

        <div className="px-5 py-4 pb-[max(1rem,calc(1rem+env(safe-area-inset-bottom)))] space-y-3">
          <h2 id="viewing-detail-title" className="font-working-title text-lg text-on-surface break-words [overflow-wrap:anywhere]">{viewing.title}</h2>
          <dl className="space-y-2 text-sm">
            <div className="flex gap-2">
              <dt className="text-text-muted w-20 shrink-0">When</dt>
              <dd className="text-text-secondary">
                {formatDayHeading(viewing.startsAt)} • {formatShortRange(viewing.startsAt, viewing.endsAt, false)}
              </dd>
            </div>
            {viewing.contactName && (
              <div className="flex gap-2">
                <dt className="text-text-muted w-20 shrink-0">With</dt>
                <dd className="text-text-secondary break-words [overflow-wrap:anywhere] min-w-0">{viewing.contactName}</dd>
              </div>
            )}
            <div className="flex gap-2">
              <dt className="text-text-muted w-20 shrink-0">Status</dt>
              <dd className="text-text-secondary capitalize">
                {viewing.status === "pending" ? "Awaiting host" : viewing.status}
              </dd>
            </div>
          </dl>

          {canRespond && (
            <div className="flex items-center gap-2 pt-3 border-t border-surface-variant">
              <button
                type="button"
                onClick={() => onRespond(viewing, "cancelled")}
                disabled={respondingId === viewing.id}
                className="flex-1 min-h-11 text-xs text-error border border-error/30 py-2 rounded hover:bg-error/10 active:scale-[0.97]
                  uppercase tracking-wider font-mono disabled:opacity-50 transition-all duration-160 ease-out"
              >
                Decline
              </button>
              <button
                type="button"
                onClick={() => onRespond(viewing, "confirmed")}
                disabled={respondingId === viewing.id}
                className="flex-1 min-h-11 text-xs text-background bg-gold-accent py-2 rounded hover:bg-gold-bright active:scale-[0.97]
                  uppercase tracking-wider font-mono font-semibold shadow-[0_0_12px_rgba(var(--accent-rgb),0.25)] disabled:opacity-50 transition-all duration-160 ease-out"
              >
                Accept
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
