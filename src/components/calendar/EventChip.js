"use client";

import { Eye } from "lucide-react";
import { formatTime } from "@/lib/calendar/calendarDates";

// Event accent styles. Gold is the house default (design DNA); the others are
// desaturated jewel tones so a multi-color calendar still reads dark-luxury,
// not primary-color confetti. Keyed by the `color` token stored on the event.
export const EVENT_COLOR_STYLES = {
  gold: "border-gold-accent/50 bg-gold-accent/10 text-gold-accent",
  blue: "border-[var(--sapphire)]/40 bg-[var(--sapphire-dim)] text-[var(--sapphire)]",
  green: "border-[var(--emerald)]/40 bg-[var(--emerald-dim)] text-[var(--emerald)]",
  red: "border-[var(--red)]/40 bg-[var(--red-dim)] text-[var(--red)]",
  purple: "border-[var(--amethyst)]/40 bg-[var(--amethyst-dim)] text-[var(--amethyst)]",
};

// Viewing appointments get their own read-only treatment + a badge so they're
// visually distinct from free-form events (they're managed via accept/decline).
const VIEWING_STYLE = "border-[var(--sapphire)]/40 bg-[var(--sapphire-dim)] text-[var(--sapphire)]";

export function eventStyle(event) {
  if (event.kind === "viewing") return VIEWING_STYLE;
  return EVENT_COLOR_STYLES[event.color] || EVENT_COLOR_STYLES.gold;
}

/**
 * Compact event block used inside month cells and week columns.
 * @param {{ event: object, onClick?: (e:MouseEvent)=>void, showTime?: boolean }} props
 */
export default function EventChip({ event, onClick, showTime = true }) {
  const cancelled = event.status === "cancelled";
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick?.(e);
      }}
      title={event.title}
      className={`ev-chip w-full text-left px-1.5 py-0.5 rounded border text-[12px] leading-tight truncate
        transition-colors hover:brightness-125 focus:outline-none focus:ring-1 focus:ring-gold-accent
        ${eventStyle(event)} ${cancelled ? "line-through opacity-50" : ""}`}
    >
      {event.kind === "viewing" && <Eye size={11} className="inline shrink-0 mr-1" aria-hidden="true" />}
      {showTime && !event.allDay && (
        <span className="font-mono tabular-nums opacity-80 mr-1">{formatTime(event.startsAt)}</span>
      )}
      <span className="font-medium">{event.title}</span>
    </button>
  );
}
