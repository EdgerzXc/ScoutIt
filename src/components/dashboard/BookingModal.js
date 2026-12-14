"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDashboard } from "../../context/DashboardContext";
import { crmFetch } from "../../lib/crmClient";
import { useModalDialog } from "../ui/useModalDialog";
import overlayMotion from "../ui/OverlayEntrance.module.css";

// Request a live viewing.
//
// The time list is REAL. It used to be four hardcoded strings under a
// `// Mock available times for the demo` comment, combined with the chosen date
// via `new Date("2026-09-01 2:00 PM")` — a non-standard format parsed in the
// browser's timezone, so a buyer abroad booked a different instant than the
// label they clicked, on a day the host may never have been available.
//
// Now: GET /api/deals/[id]/slots returns exact UTC instants computed from the
// host's schedule, and this component only ever sends one of them back. The
// server re-derives the same list before writing, so the two cannot drift.

const DAY_MS = 24 * 60 * 60 * 1000;
const RANGE_DAYS = 14;

function toDateKey(date) {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export default function BookingModal({
  isOpen,
  onClose,
  brokerName,
  dealId,
  onSchedule,
  mode = "create",
  appointmentId = null,
  expectedUpdatedAt,
  durationMinutes = null,
  onViewingChanged,
}) {
  const { addToast } = useDashboard();
  const [slots, setSlots] = useState(null); // null = loading
  const [loadError, setLoadError] = useState(null);
  const [hostTimezone, setHostTimezone] = useState(null);
  const [selectedDate, setSelectedDate] = useState("");
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const requestSeqRef = useRef(0);
  const submitErrorRef = useRef(null);

  const viewerTimezone = useMemo(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    [],
  );
  const isReschedule = mode === "reschedule";

  const loadSlots = useCallback(async () => {
    if (!dealId) return;
    const seq = ++requestSeqRef.current;
    setSlots(null);
    setLoadError(null);
    try {
      const from = toDateKey(new Date());
      const to = toDateKey(new Date(Date.now() + RANGE_DAYS * DAY_MS));
      const data = await crmFetch(`/api/deals/${dealId}/slots?from=${from}&to=${to}`);
      if (seq !== requestSeqRef.current) return;
      const loaded = data.slots || [];
      setSlots(loaded);
      setHostTimezone(data.timezone || null);
      setSelectedDate((prev) => {
        if (!prev) return prev;
        const stillHasDay = loaded.some((slot) => toDateKey(new Date(slot.startsAt)) === prev);
        return stillHasDay ? prev : "";
      });
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      console.error("Failed to load viewing times", err);
      setSlots([]);
      setLoadError("Couldn't load available times. Please try again.");
    }
  }, [dealId]);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedDate("");
    setSelectedSlot(null);
    setSubmitError(null);
    loadSlots();
  }, [isOpen, loadSlots]);

  // Group the flat slot list into the days the VIEWER sees them on. A host in
  // another zone can legitimately offer times that land on a different local
  // date for the buyer, and the buyer should pick from their own calendar.
  const slotsByDay = useMemo(() => {
    const grouped = new Map();
    for (const slot of slots || []) {
      const key = toDateKey(new Date(slot.startsAt));
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(slot);
    }
    return grouped;
  }, [slots]);

  const availableDays = useMemo(() => [...slotsByDay.keys()].sort(), [slotsByDay]);
  const daySlots = selectedDate ? slotsByDay.get(selectedDate) || [] : [];

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!selectedSlot) return;

    setIsSubmitting(true);
    setSubmitError(null);
    try {
      // The exact instant the server offered — no local re-parsing of a label.
      const data = await crmFetch(
        isReschedule
          ? `/api/viewing-appointments/${appointmentId}`
          : "/api/viewing-appointments",
        {
        method: isReschedule ? "PATCH" : "POST",
        body: {
          ...(isReschedule ? { expectedUpdatedAt } : { dealId }),
          scheduledAt: selectedSlot.startsAt,
          timezone: viewerTimezone,
          ...(durationMinutes ? { durationMinutes } : {}),
        },
      });
      onSchedule?.(data.appointment);
      if (data.calendarSync === "failed") {
        addToast?.("Viewing saved. Google Calendar could not be synced.");
      }
    } catch (err) {
      console.warn("Viewing booking failed:", err?.message || err);
      const msg = err?.message || "Couldn't book that time. It may have just been taken.";
      addToast?.(msg);
      if (err.code === "VIEWING_CHANGED") {
        onClose();
        await onViewingChanged?.();
        return;
      }
      setSubmitError(msg);
      requestAnimationFrame(() => submitErrorRef.current?.focus());
      loadSlots();
      setSelectedSlot(null);
    } finally {
      setIsSubmitting(false);
    }
  };

  // A-153 — Tab stays inside the dialog, Escape closes like the ✕ button.
  // Hooks before the early return: isOpen gates the effect, not the call.
  const dialogRef = useRef(null);
  const handleClose = useCallback(() => {
    if (isSubmitting) return;
    onClose?.();
  }, [isSubmitting, onClose]);
  useModalDialog(dialogRef, { active: isOpen, onClose: handleClose });

  if (!isOpen || typeof document === "undefined") return null;

  const hostLabel = brokerName || "the host";

  return createPortal(
    <div className={`${overlayMotion.backdrop} fixed inset-0 z-[1100] flex items-end justify-center bg-background/85 p-0 pb-[max(0px,env(safe-area-inset-bottom))] backdrop-blur-md sm:items-center sm:p-6`} onClick={handleClose}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="viewing-picker-title" onClick={(e) => e.stopPropagation()} className={`${overlayMotion.panel} relative w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-t-2xl border border-gold-accent/20 bg-surface/95 p-5 shadow-[0_24px_80px_rgba(var(--bg-rgb),0.58),0_0_42px_rgba(var(--accent-rgb),0.08)] backdrop-blur-xl sm:rounded-xl sm:p-6`}>
        <button type="button" onClick={handleClose} disabled={isSubmitting} aria-label="Close" className="absolute right-4 top-4 flex h-11 w-11 items-center justify-center rounded-full border border-transparent font-mono text-text-muted transition-all duration-300 ease-out hover:border-surface-variant hover:bg-surface-variant/50 hover:text-on-surface disabled:opacity-40">
          ✕
        </button>

        <div className="mb-6">
          <span className="rounded border border-gold-accent/25 bg-gold-accent/10 px-2 py-1 font-mono text-[12px] font-bold uppercase tracking-widest text-gold-accent">Live availability</span>
          <h2 id="viewing-picker-title" className="font-headline-editorial text-2xl text-on-surface mt-3">
            {isReschedule ? "Move the viewing" : `Schedule with ${hostLabel}`}
          </h2>
          <p className="text-sm text-text-secondary mt-1">
            Every option below comes from the host&apos;s current ScoutIt availability.
            Times are shown in your timezone
            {hostTimezone && hostTimezone !== viewerTimezone ? `; the host uses ${hostTimezone}` : ""}.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-6">
          {slots === null && (
            <p className="text-sm text-text-muted animate-pulse py-6 text-center">
              Checking availability…
            </p>
          )}

          {loadError && (
            <div role="alert" className="py-4 text-center space-y-3">
              <p className="text-sm text-text-secondary">{loadError}</p>
              <button
                type="button"
                onClick={loadSlots}
                className="min-h-11 px-4 rounded-lg border border-gold-accent/40 text-xs font-mono uppercase tracking-wider text-gold-accent hover:bg-gold-accent/10"
              >
                Retry
              </button>
            </div>
          )}

          {slots !== null && !loadError && availableDays.length === 0 && (
            <div className="py-6 text-center">
              <p className="text-sm text-on-surface font-working-title">No open times right now.</p>
              <p className="text-xs text-text-secondary mt-1">
                {hostLabel} has nothing free in the next {RANGE_DAYS} days. Send a message
                and ask for a time that works.
              </p>
            </div>
          )}

          {availableDays.length > 0 && (
            <div>
              <label htmlFor="viewing-date" className="block text-[12px] text-text-secondary mb-2 font-mono font-bold uppercase tracking-widest">
                01 · Select date
              </label>
              <select
                id="viewing-date"
                required
                className="min-h-11 w-full rounded border border-surface-variant bg-background px-4 py-2 text-sm text-on-surface transition-colors duration-300 ease-out focus:border-gold-accent focus:outline-none"
                value={selectedDate}
                onChange={(e) => { setSelectedDate(e.target.value); setSelectedSlot(null); setSubmitError(null); }}
              >
                <option value="">Choose a day…</option>
                {availableDays.map((day) => (
                  <option key={day} value={day}>
                    {new Date(`${day}T12:00:00`).toLocaleDateString(undefined, {
                      weekday: "long", month: "long", day: "numeric",
                    })}
                    {` · ${slotsByDay.get(day).length} time${slotsByDay.get(day).length === 1 ? "" : "s"}`}
                  </option>
                ))}
              </select>
            </div>
          )}

          {daySlots.length > 0 && (
            <div>
              <span className="block text-[12px] text-text-secondary mb-2 font-mono font-bold uppercase tracking-widest">02 · Select time</span>
              <div className="grid grid-cols-2 gap-2 max-h-56 overflow-y-auto">
                {daySlots.map((slot) => {
                  const isSelected = selectedSlot?.startsAt === slot.startsAt;
                  return (
                    <button
                      key={slot.startsAt}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => { setSelectedSlot(slot); setSubmitError(null); }}
                      className={`min-h-11 rounded border py-2 font-data-tabular text-sm transition-all duration-300 ease-out ${
                        isSelected
                          ? "bg-gold-accent text-background border-gold-accent font-medium"
                          : "bg-background border-surface-variant text-text-secondary hover:border-gold-accent/50"
                      }`}
                    >
                      {new Date(slot.startsAt).toLocaleTimeString(undefined, {
                        hour: "numeric", minute: "2-digit",
                      })}
                    </button>
                  );
                })}
              </div>
              {selectedSlot && (
                <p className="text-xs text-text-muted mt-2 font-data-tabular">
                  Ends {new Date(selectedSlot.endsAt).toLocaleTimeString(undefined, {
                    hour: "numeric", minute: "2-digit",
                  })}
                </p>
              )}
            </div>
          )}

          {submitError && (
            <div ref={submitErrorRef} tabIndex={-1} role="alert" className="rounded-lg border border-error/40 bg-error/10 p-3 text-xs text-error leading-relaxed">
              {submitError}
            </div>
          )}

          <div className="pt-4 border-t border-surface-variant">
            <button
              type="submit"
              disabled={!selectedSlot || isSubmitting}
              className="min-h-11 w-full rounded bg-gold-accent py-3 font-mono text-[12px] font-bold uppercase tracking-widest text-background transition-all duration-300 ease-out hover:bg-gold-bright disabled:opacity-50"
            >
              {isSubmitting
                ? (isReschedule ? "Moving viewing…" : "Requesting…")
                : (isReschedule ? "Propose this time" : "Request live viewing")}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
