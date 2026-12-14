"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import DashboardLayout from "@/components/dashboard/DashboardLayout";
import DeckPanel from "@/components/dashboard/DeckPanel";
import { deckNeighbors, isPipelineRole } from "@/lib/workspaceDeck";
import { DashboardProvider, useDashboard } from "@/context/DashboardContext";
import CalendarShell from "@/components/calendar/CalendarShell";
import VerifiedWorkspaceBoundary from "@/components/auth/VerifiedWorkspaceBoundary";
import WorkspaceCommandBar from "@/components/dashboard/WorkspaceCommandBar";
import {
  getHeldRoles,
  getPersistedWorkspaceRole,
  resolveActiveWorkspaceSelection,
} from "@/lib/dashboardModes";

function CalendarInner() {
  const { currentUser } = useDashboard();
  const searchParams = useSearchParams();
  const heldRoles = getHeldRoles(currentUser);
  const isPipeline = isPipelineRole(heldRoles);
  const selection = resolveActiveWorkspaceSelection({
    requestedRole: searchParams.get("role") || searchParams.get("mode"),
    persistedRole: getPersistedWorkspaceRole(),
    user: currentUser,
  });
  const fallbackMode = isPipeline ? "owner" : "buyer";
  const resolvedMode = selection.mode || fallbackMode;
  const activeMode = resolvedMode === "all" && !isPipeline ? "buyer" : resolvedMode;
  const canHostViewings = heldRoles.some((role) =>
    ["owner", "broker", "salesperson", "operator", "admin", "staff"].includes(
      String(role || "").trim().toLowerCase()
    )
  );

  return (
    <DashboardLayout>
      <DeckPanel {...deckNeighbors("calendar", activeMode)}>
        {/* Main container: pad the bottom on mobile so the calendar
            and availability editor clear the fixed bottom nav. */}
        <div className="flex flex-col w-full bg-background p-4 sm:p-6 pb-36 sm:pb-12">
          <div className="max-w-6xl mx-auto w-full flex flex-col flex-1 min-h-0">
            <div className="mb-4 flex flex-wrap items-center gap-3.5">
              <h1 className="font-headline-editorial text-3xl text-on-surface sm:text-4xl leading-tight">Calendar</h1>
              {canHostViewings && (
                <a
                  href="#calendar-availability"
                  className="ml-auto min-h-11 inline-flex items-center rounded-md border border-surface-variant bg-surface px-3 font-mono text-xs uppercase text-gold-accent focus-visible:outline-2 focus-visible:outline-gold-accent"
                >
                  Availability
                </a>
              )}
            </div>
            <WorkspaceCommandBar active="calendar" mode={activeMode} className="mb-5 w-full md:max-w-xl" />
            {/* Give the calendar surface real height to render month/week grids. */}
            <div className="flex flex-col min-h-[560px]">
              <CalendarShell />
            </div>
          </div>
        </div>
      </DeckPanel>
    </DashboardLayout>
  );
}

export default function CalendarPage() {
  return (
    <DashboardProvider>
      <VerifiedWorkspaceBoundary>
        <Suspense fallback={<p role="status" className="p-6 text-sm text-text-secondary">Loading calendar...</p>}>
          <CalendarInner />
        </Suspense>
      </VerifiedWorkspaceBoundary>
    </DashboardProvider>
  );
}
