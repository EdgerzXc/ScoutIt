"use client";

import {
  getMonthGrid,
  addDays,
  eventsInRange,
  formatDayHeading,
  WEEKDAY_LABELS,
  isSameDay,
  isSameMonth,
  isToday,
} from "@/lib/calendar/calendarDates";
import EventChip from "./EventChip";
import useCalendarCells from "./useCalendarCells";

const MAX_CHIPS_PER_DAY = 3;

function eventsOnDay(events, day) {
  return eventsInRange(events, day, addDays(day, 1))
    .sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
}

/**
 * @param {{
 *   viewDate: Date,
 *   events: object[],
 *   onSelectEvent: (event)=>void,
 *   onSelectDay: (Date)=>void,   // click empty space in a cell → create
 * }} props
 */
export default function MonthView({ viewDate, events, onSelectEvent, onSelectDay }) {
  const grid = getMonthGrid(viewDate);
  const { gridRef, cellProps } = useCalendarCells(6, grid.findIndex(day => isSameDay(day, viewDate)));

  return (
    <div className="flex flex-col h-full">
      {/* Weekday header */}
      <div className="grid grid-cols-7 border-b border-surface-variant">
        {WEEKDAY_LABELS.map((d) => (
          <div
            key={d}
            className="px-2 py-2 text-[12px] uppercase tracking-wider font-mono text-text-muted text-center"
          >
            {d}
          </div>
        ))}
      </div>

      {/* 6-row grid */}
      <div ref={gridRef} role="group" aria-label="Calendar days. Use the arrow keys to choose a date." className="grid grid-cols-7 grid-rows-6 flex-1 min-h-0">
        {grid.map((day, index) => {
          const dayEvents = eventsOnDay(events, day);
          const inMonth = isSameMonth(day, viewDate);
          const today = isToday(day);
          const shown = dayEvents.slice(0, MAX_CHIPS_PER_DAY);
          const overflow = dayEvents.length - shown.length;

          return (
            <div
              key={day.toISOString()}
              className={`relative text-left border-b border-r border-surface-variant/60 p-1 overflow-hidden
                flex flex-col gap-0.5 min-h-[72px] transition-colors hover:bg-surface-variant/20 cursor-pointer
                ${inMonth ? "bg-transparent" : "bg-background/40"}`}
            >
              <button
                {...cellProps(index)}
                type="button"
                onClick={() => onSelectDay(day)}
                aria-label={`New event on ${formatDayHeading(day)}`}
                aria-current={today ? "date" : undefined}
                className="absolute inset-0 h-full w-full focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold-accent"
              />
              <span aria-hidden="true"
                className={`relative pointer-events-none self-end text-xs font-mono w-6 h-6 flex items-center justify-center rounded-full
                  ${today ? "bg-gold-accent text-background font-bold" : inMonth ? "text-text-secondary" : "text-text-muted/50"}`}
              >
                {day.getDate()}
              </span>

              <div className="relative pointer-events-none [&_button]:pointer-events-auto flex flex-col gap-0.5 min-h-0">
                {shown.map((ev) => (
                  <EventChip key={ev.id} event={ev} onClick={() => onSelectEvent(ev)} />
                ))}
                {overflow > 0 && (
                  <span className="text-[12px] font-mono text-text-muted pl-1">+{overflow} more</span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
