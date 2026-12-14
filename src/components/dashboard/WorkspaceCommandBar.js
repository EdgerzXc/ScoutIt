"use client";

import Link from "next/link";
import { BriefcaseBusiness, CalendarDays, LayoutGrid, MessageSquareText } from "lucide-react";
import { useUser } from "@/context/UserContext";
import { getHeldRoles } from "@/lib/dashboardModes";
import { isPipelineRole } from "@/lib/workspaceDeck";
import { WORKSPACE_COMMAND_DESTINATIONS } from "@/lib/navigationManifest";
import styles from "./WorkspaceCommandBar.module.css";

const ICONS = {
  workspace: LayoutGrid,
  inbox: MessageSquareText,
  crm: BriefcaseBusiness,
  calendar: CalendarDays,
};

const DEFAULT_DESTINATIONS = [
  { id: "workspace", href: "/dashboard", label: "Workspace", detail: "Home" },
  { id: "inbox", href: "/dashboard/inbox", label: "Inbox", detail: "Deal rooms" },
  { id: "crm", href: "/dashboard/crm", label: "CRM", detail: "Pipeline" },
  { id: "calendar", href: "/dashboard/calendar", label: "Calendar", detail: "Viewings" },
];

const DESTINATIONS = (WORKSPACE_COMMAND_DESTINATIONS?.length ? WORKSPACE_COMMAND_DESTINATIONS : DEFAULT_DESTINATIONS).map((dest) => ({
  ...dest,
  Icon: ICONS[dest.id] || LayoutGrid,
}));

/**
 * The shared navigation language for ScoutIt's connected deal workspace.
 * Keeping this in one component makes Workspace, Inbox, CRM and Calendar
 * feel like views of the same system instead of unrelated tools.
 *
 * A-205 (Workspace Deck) & A-295: the bar is the deck's tab strip.
 * Buyers keep Calendar for viewings. Only pipeline roles see CRM.
 * Pipeline roles (owner / broker / salesperson) receive all four tools.
 */
export default function WorkspaceCommandBar({
  active,
  badges = {},
  roleLabel = null,
  className = "",
  mode = "owner",
  heldRoles = null,
}) {
  const { currentUser } = useUser();
  const resolvedHeldRoles =
    Array.isArray(heldRoles) && heldRoles.length > 0
      ? heldRoles
      : getHeldRoles(currentUser);

  let isPipeline = false;
  if (Array.isArray(mode)) {
    isPipeline = isPipelineRole(mode);
  } else if (mode === "all") {
    isPipeline = Array.isArray(heldRoles)
      ? isPipelineRole(heldRoles)
      : (resolvedHeldRoles.length > 0 ? isPipelineRole(resolvedHeldRoles) : isPipelineRole([mode]));
  } else if (mode) {
    isPipeline = isPipelineRole([mode]);
  }

  const visibleDestinations = DESTINATIONS.filter((d) => {
    if (d.id === "crm") {
      return isPipeline;
    }
    return true;
  });

  const gridClass = visibleDestinations.length === 3 ? "grid-cols-3" : "grid-cols-4";

  return (
    <nav
      aria-label="Deal workspace"
      data-count={visibleDestinations.length}
      className={`${styles.bar} grid ${gridClass} gap-1 rounded-lg border border-gold-accent/20 bg-surface/75 p-1.5 backdrop-blur-xl ${className}`}
    >
      {visibleDestinations.map(({ id, href, label, detail, Icon }) => {
        const selected = active === id;
        const displayLabel = id === "workspace" && roleLabel ? roleLabel : label;
        const displayDetail = id === "workspace" && roleLabel ? "Workspace" : detail;
        const badge = Number.isFinite(badges[id]) && badges[id] > 0 ? badges[id] : null;
        return (
          <Link
            key={id}
            href={href}
            aria-current={selected ? "page" : undefined}
            aria-label={badge ? `${displayLabel}, ${badge} unread` : displayLabel}
            title={`${displayLabel} · ${displayDetail}`}
            className={`relative flex min-h-16 min-w-0 flex-col items-center justify-center gap-1.5 rounded-md border py-2 text-center transition-all duration-300 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-accent/70 active:scale-[0.98] touch-manipulation ${
              selected
                ? "border-gold-accent/50 bg-gold-accent text-background shadow-[0_0_18px_rgba(var(--accent-rgb),0.18)]"
                : "border-transparent text-text-secondary hover:border-gold-accent/25 hover:bg-surface-variant/50 hover:text-on-surface"
            }`}
          >
            <Icon size={19} strokeWidth={1.7} aria-hidden="true" />
            <span className={styles.label}>{displayLabel}</span>
            {badge && (
              <span
                aria-hidden="true"
                className={`absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-xs font-bold ${
                  selected ? "bg-background text-gold-accent" : "bg-gold-accent text-background"
                }`}
              >
                {badge > 9 ? "9+" : badge}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
