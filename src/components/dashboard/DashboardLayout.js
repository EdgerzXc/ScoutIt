"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import AtmosphereBackground from "@/components/ui/AtmosphereBackground";
import { ArrowLeft } from "lucide-react";
import { getPersistedWorkspaceRole } from "@/lib/dashboardModes";

const LENS_SHORT_LABELS = {
  all: "All Lenses",
  owner: "Owner Lens",
  broker: "Broker Lens",
  salesperson: "Salesperson Lens",
  buyer: "Seeker Lens",
  seeker: "Seeker Lens",
  exploring: "Seeker Lens",
  operator: "Operator Lens",
  photographer: "Photographer Lens",
  designer: "Designer Lens",
  researcher: "Researcher Lens",
  provider: "Creator Lens",
  mc_enterprise: "Enterprise Preview",
};

export default function DashboardLayout({ children, variant = "dashboard", className = "" }) {
  const [activeLensLabel, setActiveLensLabel] = useState("Dashboard");

  useEffect(() => {
    const syncLensLabel = () => {
      const persisted = getPersistedWorkspaceRole();
      if (persisted && LENS_SHORT_LABELS[persisted]) {
        setActiveLensLabel(LENS_SHORT_LABELS[persisted]);
      } else {
        setActiveLensLabel("Dashboard");
      }
    };
    syncLensLabel();
    window.addEventListener("scoutit:workspace-changed", syncLensLabel);
    window.addEventListener("storage", syncLensLabel);
    return () => {
      window.removeEventListener("scoutit:workspace-changed", syncLensLabel);
      window.removeEventListener("storage", syncLensLabel);
    };
  }, []);

  return (
    <div className={`relative min-h-screen bg-background text-text-primary flex flex-col ${className || "pb-16 md:pb-20"}`}>
      <AtmosphereBackground variant={variant} />

      {/* Top Nav (Persistent) */}
      <header className="relative z-40 sticky top-0 bg-background/60 backdrop-blur-2xl border-b border-white/[0.04] px-4 py-3 md:px-6 md:py-4 flex items-center justify-between transition-all duration-300">
        <div className="flex items-center gap-3 sm:gap-5 min-w-0">
          <Link
            href="/dashboard"
            className="flex items-center gap-2 text-text-secondary hover:text-gold-accent active:scale-[0.98] transition-all duration-300 ease-out min-h-11 px-2 -ml-2 rounded-lg hover:bg-surface-variant/40 shrink-0"
            title="Back to Workspace"
            aria-label="Back to Workspace"
          >
            <ArrowLeft size={16} className="text-gold-accent shrink-0" />
            <span className="font-mono text-[12px] font-bold uppercase tracking-[0.12em] text-text-secondary hover:text-on-surface">Workspace</span>
          </Link>
          <div className="h-4 w-px bg-white/10 shrink-0" />
          <Link href="/dashboard" className="font-display-md text-xl md:text-2xl text-gold-accent tracking-tighter active:scale-[0.98] transition-all duration-300 ease-out group relative shrink-0">
            <span className="absolute inset-0 bg-gold-accent/20 blur-md rounded-full opacity-0 group-hover:opacity-100 transition-opacity duration-300" />
            <span className="relative">S<span className="text-on-surface">cout</span>IT</span>
          </Link>
        </div>
        {/* Right side: direct return to active workspace (hidden on narrow mobile to prevent header squeeze) */}
        <div className="hidden sm:flex items-center gap-2 sm:gap-3 shrink-0">
          <Link
            href="/dashboard"
            className="font-mono text-xs uppercase tracking-wider text-gold-accent bg-gold-accent/10 hover:bg-gold-accent/20 border border-gold-accent/30 px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-full transition-all active:scale-95 min-h-11 flex items-center gap-1.5 shadow-[0_0_12px_rgba(var(--accent-rgb),0.1)]"
            title="Return to Workspace Command Center"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-gold-accent shrink-0" />
            <span className="font-semibold">{activeLensLabel}</span>
          </Link>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 flex-1 flex flex-col">
        {children}
      </main>
    </div>
  );
}
