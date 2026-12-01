"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useDashboard } from "@/context/DashboardContext";
import { crmFetch } from "@/lib/crmClient";
import {
  fetchCalendarEvents,
  createCalendarEvent,
  updateCalendarEvent,
  deleteCalendarEvent,
} from "@/lib/calendar/calendarClient";
import {
  startOfWeek,
  startOfMonth,
  startOfDay,
  addDays,
  addMonths,
  fromDateTimeInputs,
  toDateInputValue,
} from "@/lib/calendar/calendarDates";
import CalendarToolbar from "./CalendarToolbar";
import MonthView from "./MonthView";
import WeekView from "./WeekView";
import AgendaView from "./AgendaView";
import EventEditorModal from "./EventEditorModal";
import ViewingDetailModal from "./ViewingDetailModal";
import AvailabilityPanel from "./AvailabilityPanel";
import ConnectCalendarPanel from "./ConnectCalendarPanel";

// Length of a NEW block the host drags out on the calendar, and the fallback
// for a legacy viewing row that carries no duration.
const DEFAULT_VIEWING_MINUTES = 60;
const VIEWING_DURATION_MS = DEFAULT_VIEWING_MINUTES * 60 * 1000;
const VALID_VIEWS = ["month", "week", "agenda"];

// Fetch window for the active view. Month/agenda use the visible 6-week grid;
// week uses its 7 days. Buffered so events touching the edges still appear.
function getRange(view, viewDate) {
  if (view === "week") {
    const from = startOfWeek(viewDate);
    return { from, to: addDays(from, 7) };
  }
  const from = startOfWeek(startOfMonth(viewDate));
  return { from, to: addDays(from, 42) };
}

// Turn a viewing appointment into the calendar's normalized event shape.
//
// The end time is the one the API stores, not an assumption. This used to add a
// flat VIEWING_DURATION_MS to every viewing, so a 30- or 90-minute booking was
// drawn as an hour and the block on the calendar disagreed with the booking.
// The fallback only covers rows written before viewings carried a duration.
function normalizeViewing(appt) {
  const start = new Date(appt.scheduledAt);
  const endsAt = appt.endsAt
    || new Date(start.getTime() + (appt.durationMinutes || DEFAULT_VIEWING_MINUTES) * 60 * 1000).toISOString();
  return {
    id: appt.id,
    kind: "viewing",
    title: appt.propertyTitle || "Property viewing",
    description: appt.notes || "",
    location: "",
    startsAt: appt.scheduledAt,
    endsAt,
    allDay: false,
    status: appt.status,
    updatedAt: appt.updatedAt,
    color: "blue",
    isHost: appt.isHost,
    contactName: appt.contactName,
  };
}

export default function CalendarShell() {
  const { addToast, currentUser } = useDashboard();
  const userId = currentUser?.id;

  // Deterministic first render (month / today) so SSR and hydration agree; the
  // URL is read once after mount below, avoiding a hydration mismatch and the
  // useSearchParams Suspense-boundary requirement.
  const [view, setView] = useState("month");
  const [viewDate, setViewDate] = useState(() => new Date());

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlView = params.get("view");
    if (VALID_VIEWS.includes(urlView)) {
      setView(urlView);
    } else if (window.matchMedia("(max-width: 639px)").matches) {
      // A seven-column month grid is not a useful first view on a phone.
      // Keep explicit deep links intact, but make the default mobile entry the
      // legible agenda used for actual viewing decisions.
      setView("agenda");
    }
    const dateStr = params.get("date");
    if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) setViewDate(fromDateTimeInputs(dateStr));
  }, []);

  const [events, setEvents] = useState([]); // free-form calendar_events
  const [viewings, setViewings] = useState([]); // read-only appointments
  const [loading, setLoading] = useState(true);
  const loadGeneration = useRef(0);
  // A failed fetch used to be indistinguishable from an empty week: both
  // rendered a blank grid. The banner keeps whatever did load visible.
  const [loadError, setLoadError] = useState("");

  const [editorSeed, setEditorSeed] = useState(null); // null=closed
  const [detailViewing, setDetailViewing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [respondingId, setRespondingId] = useState(null);

  const isFirstMount = useRef(true);
  // Keep the URL shareable (view + date) via replaceState — no re-render churn.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (isFirstMount.current) {
      isFirstMount.current = false;
      return;
    }
    const params = new URLSearchParams(window.location.search);
    params.set("view", view);
    params.set("date", toDateInputValue(viewDate));
    window.history.replaceState(null, "", `${window.location.pathname}?${params}`);
  }, [view, viewDate]);

  const loadData = useCallback(async () => {
    const generation = ++loadGeneration.current;
    if (!userId) {
      setEvents([]);
      setViewings([]);
      setLoading(false);
      setLoadError("");
      return;
    }

    setLoading(true);
    const { from, to } = getRange(view, viewDate);

    let [eventsRes, viewingsRes] = await Promise.allSettled([
      fetchCalendarEvents({ from: from.toISOString(), to: to.toISOString(), userId }),
      crmFetch("/api/viewing-appointments", { mockUserId: userId }),
    ]);

    if (generation !== loadGeneration.current) return;

    // Silent 1-shot retry for transient cold-start or connection drops
    if (eventsRes.status === "rejected" || viewingsRes.status === "rejected") {
      await new Promise((r) => setTimeout(r, 300));
      if (generation !== loadGeneration.current) return;
      const [retryEvents, retryViewings] = await Promise.allSettled([
        eventsRes.status === "rejected"
          ? fetchCalendarEvents({ from: from.toISOString(), to: to.toISOString(), userId })
          : Promise.resolve(eventsRes.value),
        viewingsRes.status === "rejected"
          ? crmFetch("/api/viewing-appointments", { mockUserId: userId })
          : Promise.resolve(viewingsRes.value),
      ]);
      if (eventsRes.status === "rejected") eventsRes = retryEvents;
      if (viewingsRes.status === "rejected") viewingsRes = retryViewings;
    }

    if (generation !== loadGeneration.current) return;

    if (eventsRes.status === "fulfilled") setEvents(eventsRes.value);
    if (viewingsRes.status === "fulfilled") {
      const appts = Array.isArray(viewingsRes.value.appointments) ? viewingsRes.value.appointments : [];
      setViewings(appts.map(normalizeViewing));
    }

    const isNonFatalAuthOrPerm = (reason) =>
      /401|403|unauthorized|forbidden|canceled|abort|rate limit/i.test(reason?.message || "");
    const failed = [
      eventsRes.status === "rejected" && !isNonFatalAuthOrPerm(eventsRes.reason) ? "your events" : null,
      viewingsRes.status === "rejected" ? "your viewings" : null,
    ].filter(Boolean);
    if (failed.length) {
      console.warn("Calendar load notice:", eventsRes.reason || viewingsRes.reason);
      setLoadError(`Couldn't load ${failed.join(" or ")}. This calendar may be incomplete.`);
    } else {
      setLoadError("");
    }
    setLoading(false);
  }, [view, viewDate, userId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Reload after a "Sync now" pulls new events from Google.
  useEffect(() => {
    const onRefresh = () => loadData();
    window.addEventListener("calendar:refresh", onRefresh);
    return () => window.removeEventListener("calendar:refresh", onRefresh);
  }, [loadData]);

  // Merge + clamp to the active window so agenda/week don't show stray items.
  const visibleEvents = useMemo(() => {
    const { from, to } = getRange(view, viewDate);
    const fromMs = from.getTime();
    const toMs = to.getTime();
    return [...events, ...viewings].filter((e) => {
      const s = new Date(e.startsAt).getTime();
      const en = new Date(e.endsAt || e.startsAt).getTime();
      return s < toMs && en >= fromMs;
    });
  }, [events, viewings, view, viewDate]);

  // ── Navigation ─────────────────────────────────────────────────────────────
  const step = view === "week" ? (n) => addDays(viewDate, n * 7) : (n) => addMonths(viewDate, n);
  const goPrev = () => setViewDate(step(-1));
  const goNext = () => setViewDate(step(1));
  const goToday = () => setViewDate(new Date());

  // ── Event selection ──────────────────────────────────────────────────────
  const handleSelectEvent = (ev) => {
    if (ev.kind === "viewing") setDetailViewing(ev);
    else setEditorSeed(ev);
  };

  // Clicking an empty day (month) seeds a 9am–10am event on that day.
  const handleSelectDay = (day) => {
    const start = fromDateTimeInputs(toDateInputValue(day), "09:00");
    setEditorSeed({ startsAt: start.toISOString(), endsAt: new Date(start.getTime() + VIEWING_DURATION_MS).toISOString() });
  };

  // Clicking a week time-slot seeds a 1h event at that hour.
  const handleSelectSlot = (slotDate) => {
    setEditorSeed({
      startsAt: slotDate.toISOString(),
      endsAt: new Date(slotDate.getTime() + VIEWING_DURATION_MS).toISOString(),
    });
  };

  const handleNewEvent = () => {
    const base = startOfDay(viewDate).getTime() === startOfDay(new Date()).getTime() ? new Date() : viewDate;
    const start = fromDateTimeInputs(toDateInputValue(base), "09:00");
    setEditorSeed({ startsAt: start.toISOString(), endsAt: new Date(start.getTime() + VIEWING_DURATION_MS).toISOString() });
  };

  // ── CRUD ─────────────────────────────────────────────────────────────────
  const handleSave = async (payload) => {
    setSaving(true);
    try {
      if (editorSeed?.id) {
        const updated = await updateCalendarEvent(editorSeed.id, payload, userId);
        setEvents((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
        addToast?.("Event updated", "✅");
      } else {
        const created = await createCalendarEvent(payload, userId);
        setEvents((prev) => [...prev, created]);
        addToast?.("Event created", "✅");
      }
      setEditorSeed(null);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    setSaving(true);
    try {
      await deleteCalendarEvent(id, userId);
      setEvents((prev) => prev.filter((e) => e.id !== id));
      addToast?.("Event deleted", "🗑");
      setEditorSeed(null);
    } catch {
      addToast?.("Couldn't delete the event.", "❌");
    } finally {
      setSaving(false);
    }
  };

  const handleRespondViewing = async ({ id, updatedAt }, status) => {
    if (respondingId) return;
    setRespondingId(id);
    try {
      const { appointment } = await crmFetch(`/api/viewing-appointments/${id}`, {
        method: "PATCH",
        body: { status, expectedUpdatedAt: updatedAt },
        mockUserId: userId,
      });
      // An older read must not restore the status from before this write.
      loadGeneration.current += 1;
      setLoading(false);
      const changes = { status: appointment.status, updatedAt: appointment.updated_at };
      setViewings((prev) => prev.map((v) => (v.id === id && v.updatedAt === updatedAt ? { ...v, ...changes } : v)));
      setDetailViewing((prev) => (prev?.id === id && prev.updatedAt === updatedAt ? { ...prev, ...changes } : prev));
      addToast?.(status === "confirmed" ? "Viewing confirmed" : "Viewing declined", status === "confirmed" ? "✅" : "🚫");
    } catch (err) {
      if (err.status === 409) {
        setDetailViewing((prev) => (prev?.id === id ? null : prev));
        addToast?.(err.message, "❌");
        await loadData();
      } else {
        addToast?.("Couldn't update the viewing.", "❌");
      }
    } finally {
      setRespondingId(null);
    }
  };

  return (
    <div className="flex flex-col h-full">
      <CalendarToolbar
        view={view}
        onViewChange={setView}
        viewDate={viewDate}
        onPrev={goPrev}
        onNext={goNext}
        onToday={goToday}
        onNewEvent={handleNewEvent}
      />

      {loadError && (
        <div
          role="alert"
          className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-gold-accent/35 bg-surface/90 px-4 py-3 shadow-[0_4px_16px_rgba(0,0,0,0.4)] backdrop-blur-md"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-2 h-2 rounded-full bg-gold-accent shrink-0 animate-pulse" />
            <p className="font-mono text-[12px] uppercase tracking-wider text-text-secondary truncate">{loadError}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={loadData}
              className="shrink-0 rounded-lg border border-gold-accent/40 bg-gold-accent/10 px-3 py-1 font-mono text-[12px] font-semibold uppercase tracking-wider text-gold-accent transition-all hover:bg-gold-accent hover:text-background"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => setLoadError("")}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-text-muted hover:text-text-primary hover:bg-surface-variant transition"
              aria-label="Dismiss notice"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Calendar surface */}
      <div className="flex-1 min-h-0 bg-surface border border-surface-variant rounded-lg overflow-hidden relative cal-lens">
        {loading && (
          <div className="absolute top-2 right-3 text-[12px] uppercase tracking-wider font-mono text-text-muted animate-pulse z-30">
            Loading…
          </div>
        )}
        {view === "month" && (
          <MonthView
            viewDate={viewDate}
            events={visibleEvents}
            onSelectEvent={handleSelectEvent}
            onSelectDay={handleSelectDay}
          />
        )}
        {view === "week" && (
          <WeekView
            viewDate={viewDate}
            events={visibleEvents}
            onSelectEvent={handleSelectEvent}
            onSelectSlot={handleSelectSlot}
          />
        )}
        {view === "agenda" && (
          <AgendaView
            events={visibleEvents}
            onSelectEvent={handleSelectEvent}
            onRespondViewing={handleRespondViewing}
            respondingId={respondingId}
          />
        )}
      </div>

      {/* Connected calendars (self-hides until Google OAuth is configured) */}
      <div className="mt-6">
        <ConnectCalendarPanel userId={userId} addToast={addToast} />
      </div>

      <section id="calendar-availability" tabIndex={-1} aria-label="Host availability" className="mt-6 scroll-mt-24">
        <AvailabilityPanel userId={userId} addToast={addToast} />
      </section>

      <EventEditorModal
        seed={editorSeed}
        onSave={handleSave}
        onDelete={handleDelete}
        onClose={() => setEditorSeed(null)}
        saving={saving}
      />
      <ViewingDetailModal
        viewing={detailViewing}
        onRespond={handleRespondViewing}
        respondingId={respondingId}
        onClose={() => setDetailViewing(null)}
      />
    </div>
  );
}
