"use client";

import DashboardLayout from "@/components/dashboard/DashboardLayout";
import DeckPanel from "@/components/dashboard/DeckPanel";
import { deckNeighbors } from "@/lib/workspaceDeck";
import { DashboardProvider, useDashboard } from "@/context/DashboardContext";
import CalendarShell from "@/components/calendar/CalendarShell";
import VerifiedWorkspaceBoundary from "@/components/auth/VerifiedWorkspaceBoundary";
import WorkspaceCommandBar from "@/components/dashboard/WorkspaceCommandBar";
import { isPipelineRole } from "@/lib/workspaceDeck";
import { getHeldRoles } from "@/lib/dashboardModes";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";

function CalendarInner() {
  const { currentUser } = useDashboard();
  const heldRoles = getHeldRoles(currentUser);
  const isPipeline = isPipelineRole(heldRoles);
  const activeMode = isPipeline ? "owner" : "buyer";
  const canHostViewings = heldRoles.some((role) => ["owner", "broker", "salesperson", "operator"].includes(role));

  return (
    <DashboardLayout>
      {/* A-205 Workspace Deck: Calendar closes the deck — swipe-right returns
          to the Inbox for every role; the left end rubber-bands. */}
      <DeckPanel {...deckNeighbors("calendar", "owner")}>
      {/* Main container — pad the bottom on mobile so the calendar
          and availability editor clear the fixed bottom nav. */}
      <div className="flex flex-col w-full bg-background p-4 sm:p-6 pb-36 sm:pb-12">
        <div className="max-w-6xl mx-auto w-full flex flex-col flex-1 min-h-0">
          <div className="mb-4 flex flex-wrap items-center gap-3.5">
            <Link
              href="/dashboard"
              className="min-h-11 min-w-11 inline-flex items-center justify-center p-2 border border-surface-variant rounded-full text-text-secondary hover:text-on-surface hover:border-gold-accent/50 transition shrink-0"
              title="Back to Workspace"
              aria-label="Back to Workspace"
            >
              <ArrowLeft size={20} />
            </Link>
            <h1 className="font-headline-editorial text-3xl text-on-surface sm:text-4xl leading-tight">Calendar</h1>
            {canHostViewings && (
              <a href="#calendar-availability" className="ml-auto min-h-11 inline-flex items-center rounded-md border border-surface-variant bg-surface px-3 font-mono text-xs uppercase text-gold-accent focus-visible:outline-2 focus-visible:outline-gold-accent">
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
        <CalendarInner />
      </VerifiedWorkspaceBoundary>
    </DashboardProvider>
  );
}
