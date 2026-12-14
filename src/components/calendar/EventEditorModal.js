"use client";

import { useEffect, useState, useRef } from "react";
import { createPortal } from "react-dom";
import useModalDialog from "@/components/ui/useModalDialog";
import {
  toDateInputValue,
  toTimeInputValue,
  fromDateTimeInputs,
  addDays,
} from "@/lib/calendar/calendarDates";
import { EVENT_COLOR_STYLES } from "./EventChip";
import { sanitizeError } from "@/lib/sanitizeError";
import overlayMotion from "@/components/ui/OverlayEntrance.module.css";

const COLOR_KEYS = Object.keys(EVENT_COLOR_STYLES);

// Build the editable form state from either an existing event or a seed
// ({ startsAt }) for a fresh create on a clicked day/slot.
function toFormState(seed) {
  const start = seed?.startsAt ? new Date(seed.startsAt) : new Date();
  const end = seed?.endsAt ? new Date(seed.endsAt) : new Date(start.getTime() + 60 * 60 * 1000);
  const date = toDateInputValue(start);
  const endDate = toDateInputValue(end);
  const lastDay = toDateInputValue(end > start ? new Date(end.getTime() - 1) : start);
  return {
    title: seed?.title || "",
    description: seed?.description || "",
    location: seed?.location || "",
    date,
    endDate: endDate === date ? null : endDate,
    lastDay: lastDay === date ? null : lastDay,
    startTime: toTimeInputValue(start),
    endTime: toTimeInputValue(end),
    allDay: seed?.allDay || false,
    color: seed?.color || "gold",
  };
}

/**
 * Create/edit/delete modal for a free-form calendar event.
 * @param {{
 *   seed: object|null,          // null = closed; {id?, startsAt,...} = open
 *   onSave: (payload)=>Promise, // payload is API shape (camelCase)
 *   onDelete?: (id)=>Promise,
 *   onClose: ()=>void,
 *   saving?: boolean,
 * }} props
 */
export default function EventEditorModal({ seed, onSave, onDelete, onClose, saving }) {
  const [form, setForm] = useState(() => toFormState(seed));
  const [error, setError] = useState("");
  const isEdit = Boolean(seed?.id);

  // Re-seed whenever a different event/slot opens the modal.
  useEffect(() => {
    if (seed) {
      setForm(toFormState(seed));
      setError("");
    }
  }, [seed]);

  const dialogRef = useRef(null);
  const titleRef = useRef(null);
  const handleClose = () => {
    if (saving) return;
    onClose?.();
  };
  useModalDialog(dialogRef, { active: Boolean(seed), onClose: handleClose, initialFocusRef: titleRef });

  if (!seed || typeof document === "undefined") return null;

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const lastDateField = form.allDay ? "lastDay" : "endDate";
  const endDate = form[lastDateField] ?? form.date;
  const showEndDate = form[lastDateField] !== null || (!form.allDay && form.endTime < form.startTime);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    if (!form.title.trim()) {
      setError("Give the event a title.");
      return;
    }

    const startsAt = fromDateTimeInputs(form.date, form.allDay ? "00:00" : form.startTime);
    const endsAt = form.allDay
      ? addDays(fromDateTimeInputs(endDate), 1)
      : fromDateTimeInputs(endDate, form.endTime);
    if (endsAt < startsAt) {
      setError("Choose an end date and time at or after the start.");
      return;
    }

    try {
      await onSave({
        title: form.title.trim(),
        description: form.description.trim(),
        location: form.location.trim(),
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        allDay: form.allDay,
        color: form.color,
      });
    } catch (err) {
      setError(sanitizeError(err, "Couldn't save the event."));
    }
  };

  const inputCls =
    "w-full bg-background border border-surface-variant rounded px-3 py-2 text-base sm:text-sm text-on-surface " +
    "focus:outline-none focus:border-gold-accent";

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
        aria-labelledby="event-editor-title"
        className={`${overlayMotion.panel} w-full sm:max-w-lg bg-surface border border-surface-variant rounded-t-2xl sm:rounded-lg shadow-2xl max-h-[90dvh] overflow-y-auto cal-lens`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-surface-variant">
          <h2 id="event-editor-title" className="font-working-title text-lg text-on-surface">
            {isEdit ? "Edit event" : "New event"}
          </h2>
          <button
            type="button"
            onClick={handleClose}
            disabled={saving}
            className="min-h-11 min-w-11 flex items-center justify-center text-text-muted hover:text-on-surface text-xl leading-none disabled:opacity-40"
            aria-label="Close"
          >
            ×
          </button>
        </div>

        <form onSubmit={handleSubmit} className="px-5 py-4 space-y-4">
          <input
            ref={titleRef}
            aria-label="Event title"
            value={form.title}
            onChange={(e) => set({ title: e.target.value })}
            placeholder="Event title"
            className={inputCls}
          />

          <div className="flex items-center gap-2">
            <input
              id="allDay"
              type="checkbox"
              checked={form.allDay}
              onChange={(e) => set({ allDay: e.target.checked })}
              className="accent-gold-accent w-4 h-4"
            />
            <label htmlFor="allDay" className="text-sm text-text-secondary">
              All day
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className={form.allDay && !showEndDate ? "sm:col-span-3" : ""}>
              <label htmlFor="event-date" className="block text-[12px] uppercase tracking-wider font-mono text-text-muted mb-1">
                Date
              </label>
              <input
                type="date"
                id="event-date"
                required
                value={form.date}
                onChange={(e) => set({ date: e.target.value })}
                className={inputCls}
              />
            </div>
            {!form.allDay && (
              <>
                <div>
                  <label htmlFor="event-start" className="block text-[12px] uppercase tracking-wider font-mono text-text-muted mb-1">
                    Start
                  </label>
                  <input
                    type="time"
                    id="event-start"
                    required
                    value={form.startTime}
                    onChange={(e) => set({ startTime: e.target.value })}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="event-end" className="block text-[12px] uppercase tracking-wider font-mono text-text-muted mb-1">
                    End
                  </label>
                  <input
                    type="time"
                    id="event-end"
                    required
                    value={form.endTime}
                    onChange={(e) => set({ endTime: e.target.value })}
                    className={inputCls}
                  />
                </div>
              </>
            )}
            {showEndDate && (
              <div className="sm:col-span-2">
                <label htmlFor="event-end-date" className="block text-[12px] uppercase tracking-wider font-mono text-text-muted mb-1">
                  {form.allDay ? "Last day" : "End date"}
                </label>
                <input
                  type="date"
                  id="event-end-date"
                  required
                  min={form.date}
                  value={endDate}
                  onChange={(e) => set({ [lastDateField]: e.target.value })}
                  className={inputCls}
                />
              </div>
            )}
          </div>

          <input
            value={form.location}
            onChange={(e) => set({ location: e.target.value })}
            placeholder="Location (optional)"
            className={inputCls}
          />

          <textarea
            value={form.description}
            onChange={(e) => set({ description: e.target.value })}
            placeholder="Notes (optional)"
            rows={3}
            className={inputCls + " resize-none"}
          />

          <div>
            <label className="block text-[12px] uppercase tracking-wider font-mono text-text-muted mb-2">
              Color
            </label>
            <div className="flex items-center gap-2">
              {COLOR_KEYS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => set({ color: c })}
                  aria-label={c}
                  aria-pressed={form.color === c}
                  className={`w-11 h-11 sm:w-7 sm:h-7 rounded-full border-2 transition-transform ${EVENT_COLOR_STYLES[c]}
                    ${form.color === c ? "scale-110 ring-2 ring-offset-2 ring-offset-surface ring-gold-accent" : "opacity-70"}`}
                />
              ))}
            </div>
          </div>

          {error && <p role="alert" className="text-sm text-error">{error}</p>}

          <div className="flex items-center justify-between gap-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] border-t border-surface-variant">
            {isEdit && onDelete ? (
              <button
                type="button"
                onClick={() => onDelete(seed.id)}
                disabled={saving}
                className="min-h-[44px] text-xs text-error border border-error/30 px-3 py-2 rounded hover:bg-error/10 active:scale-[0.97]
                  uppercase tracking-wider font-mono disabled:opacity-50 transition-all duration-160 ease-out"
              >
                Delete
              </button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleClose}
                disabled={saving}
                className="min-h-[44px] text-sm text-text-secondary px-4 py-2 rounded hover:bg-surface-variant active:scale-[0.97] transition-all duration-160 ease-out disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] text-sm text-background bg-gold-accent hover:bg-gold-bright active:scale-[0.97] px-5 py-2 rounded
                  font-working-title font-semibold shadow-[0_0_12px_rgba(var(--accent-rgb),0.25)] transition-all duration-160 ease-out disabled:opacity-50"
              >
                {saving ? "Saving…" : isEdit ? "Save" : "Create"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
