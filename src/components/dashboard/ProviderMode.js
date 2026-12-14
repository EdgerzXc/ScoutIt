"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { Lock, MessageSquare, FileText, Shield, Radio } from "lucide-react";
import InfoTip from "@/components/ui/InfoTip";
import PhotographerHUD from "./providers/PhotographerHUD";
import ResearcherHUD from "./providers/ResearcherHUD";
import DesignerHUD from "./providers/DesignerHUD";
import { MOCK_QUESTS, USE_MOCK_DATA } from "@/data/mock";

const ACTIVE_SERVICES = ["photographer", "researcher", "designer"];

export default function ProviderMode({ type = "photographer" }) {
  // Define which services are currently active for the MVP
  const isActiveService = ACTIVE_SERVICES.includes(type?.toLowerCase());

  const [activeProjectId, setActiveProjectId] = useState(null);
  const [quests, setQuests] = useState([]);
  const [loading, setLoading] = useState(isActiveService);
  const [feedError, setFeedError] = useState(null);
  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestSeqRef.current += 1;
    };
  }, []);

  // Fetch live bounties from the QuestIT API we built. Lifted to component
  // scope (A-092) so Refresh Board re-runs the same read instead of toasting
  // a completion nothing performed.
  const fetchQuests = useCallback(async () => {
    if (!isActiveService) {
      if (mountedRef.current) {
        setLoading(false);
        setFeedError(null);
      }
      return;
    }

    const seq = ++requestSeqRef.current;
    setLoading(true);
    setFeedError(null);
    try {
      const res = await fetch("/api/v1/questit/quests");
      if (!mountedRef.current || seq !== requestSeqRef.current) return;
      if (!res.ok) {
        throw new Error(`Unable to load QuestIT bounties (${res.status}).`);
      }
      const data = await res.json();
      if (!mountedRef.current || seq !== requestSeqRef.current) return;
      const nextQuests = Array.isArray(data?.quests)
        ? data.quests
        : (Array.isArray(data?.data) ? data.data : []);
      setQuests(nextQuests);
    } catch (err) {
      if (!mountedRef.current || seq !== requestSeqRef.current) return;
      setFeedError(err?.message || "Could not load live QuestIT bounties right now.");
      setQuests(USE_MOCK_DATA ? MOCK_QUESTS : []);
    } finally {
      if (mountedRef.current && seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [isActiveService]);

  useEffect(() => {
    if (!isActiveService) {
      setLoading(false);
      return;
    }
    let active = true;
    if (active) {
      fetchQuests();
    }
    return () => {
      active = false;
      requestSeqRef.current += 1;
    };
  }, [isActiveService, fetchQuests]);

  const providerLabel = type ? type.charAt(0).toUpperCase() + type.slice(1) : "Provider";

  if (!isActiveService) {
    return (
      <div className="w-full max-w-[1200px] mx-auto grid grid-cols-1 md:grid-cols-3 gap-6 animate-slide-up-fade py-12">
        <div className="md:col-span-3 card-atmosphere p-6 sm:p-12 md:p-24 rounded-3xl flex flex-col items-center text-center relative overflow-hidden group break-words">
          <div className="absolute top-0 right-0 w-64 h-64 bg-gold-accent/5 rounded-full blur-3xl group-hover:bg-gold-accent/10 transition duration-500 -translate-y-1/2 translate-x-1/3" />
          <div className="w-20 h-20 bg-surface/50 border border-white/[0.04] rounded-full flex items-center justify-center mb-8 relative">
            <div className="absolute inset-0 bg-gold-accent blur-xl opacity-20 rounded-full group-hover:opacity-40 transition-opacity duration-300" />
            <Lock size={28} className="text-gold-accent relative z-10" />
          </div>
          <h1 className="font-display-md text-4xl md:text-5xl text-on-surface mb-6 relative z-10 break-words">The Roster is Curation-Only.</h1>
          <p className="text-text-secondary font-body-md max-w-xl mb-10 leading-relaxed relative z-10">
            The <strong>{providerLabel}</strong> ecosystem is currently in Phase 2 development. We are allowing top-tier professionals to create their accounts and establish their verified identities now, ahead of the official marketplace launch.
          </p>
          <div className="flex gap-4 relative z-10">
            <button
              className="min-h-11 bg-gold-accent text-black font-working-title font-bold py-4 px-10 rounded-full shadow-[0_0_20px_rgba(var(--accent-rgb),0.3)] hover:shadow-[0_0_30px_rgba(var(--accent-bright-rgb),0.5)] hover:-translate-y-1 transition-all duration-300 ease-out active:scale-95"
              onClick={() => window.dispatchEvent(new CustomEvent("scoutit:open-waitlist", { detail: { role: type?.toLowerCase(), source: "provider-roster" } }))}
            >
              Secure Your Position
            </button>
          </div>
        </div>

        <div className="md:col-span-1 card-atmosphere p-8 rounded-2xl flex flex-col justify-center hov-card">
          <MessageSquare size={24} className="mb-4 text-gold-accent opacity-75" />
          <h2 className="text-on-surface font-medium mb-2">Provider Community</h2>
          <p className="text-xs text-text-secondary leading-relaxed">Connect with other top-tier operators while you wait.</p>
          <span className="mt-3 font-mono text-[12px] uppercase tracking-widest text-text-secondary">Phase 2</span>
        </div>

        <div className="md:col-span-1 card-atmosphere p-8 rounded-2xl flex flex-col justify-center hov-card">
          <FileText size={24} className="mb-4 text-gold-accent opacity-75" />
          <h2 className="text-on-surface font-medium mb-2">Quality Standards</h2>
          <p className="text-xs text-text-secondary leading-relaxed">Review the minimum requirements for the ScoutIt roster.</p>
          <span className="mt-3 font-mono text-[12px] uppercase tracking-widest text-text-secondary">Phase 2</span>
        </div>

        <div className="md:col-span-1 card-atmosphere p-8 rounded-2xl flex flex-col justify-center hov-card">
          <Shield size={24} className="mb-4 text-gold-accent opacity-75" />
          <h2 className="text-on-surface font-medium mb-2">Vetting Status</h2>
          <p className="text-xs text-text-secondary leading-relaxed">Track your application through the curation pipeline.</p>
          <span className="mt-3 font-mono text-[12px] uppercase tracking-widest text-text-secondary">Phase 2</span>
        </div>
      </div>
    );
  }

  // Determine which curated HUD to render based on provider type
  const renderCuratedHUD = () => {
    if (loading) {
      return <div className="p-12 text-center text-text-secondary animate-pulse">Syncing QuestIT Bounties...</div>;
    }

    switch (type?.toLowerCase()) {
      case "photographer":
        return <PhotographerHUD projects={quests} activeProjectId={activeProjectId} setActiveProjectId={setActiveProjectId} />;
      case "researcher":
        return <ResearcherHUD quests={quests} activeQuestId={activeProjectId} setActiveQuestId={setActiveProjectId} />;
      case "designer":
        return <DesignerHUD projects={quests} activeProjectId={activeProjectId} setActiveProjectId={setActiveProjectId} />;
      default:
        return <PhotographerHUD projects={quests} activeProjectId={activeProjectId} setActiveProjectId={setActiveProjectId} />;
    }
  };

  // --- MASTER CONTROL PAGE ---
  return (
    <div className="w-full max-w-[1200px] mx-auto flex flex-col gap-8 animate-[fadeIn_0.5s_ease-out]">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-4 border-b border-surface-variant pb-6">
        <div>
          <span className="font-label-caps text-xs tracking-widest text-gold-accent uppercase mb-1 block">Command Center</span>
          <h1 className="font-headline-editorial text-3xl md:text-5xl text-gradient-gold mb-2">{providerLabel} Command Center</h1>
        </div>
        <div className="flex flex-col sm:flex-row w-full md:w-auto gap-3 items-stretch sm:items-center">
          <div className="inline-flex items-center gap-1.5">
            <Link
              href={`/stratosphere?view=radar&role=${encodeURIComponent(type || "provider")}`}
              className="min-h-11 inline-flex items-center justify-center gap-2 px-4 py-2 rounded border border-gold-accent/40 bg-gold-accent/10 hover:bg-gold-accent/20 text-gold-accent font-mono text-xs uppercase tracking-wider transition"
            >
              <Radio size={14} aria-hidden="true" />
              <span>Live Radar</span>
            </Link>
            <InfoTip tipId="signalSources" label="About Live Radar" />
          </div>
          <button
            type="button"
            className="w-full sm:w-auto min-h-11 bg-gold-accent text-background font-working-title font-bold px-6 py-2 rounded shadow-lg hover:opacity-90 transition-opacity disabled:opacity-60 disabled:cursor-wait"
            disabled={loading}
            onClick={fetchQuests}
          >
            Refresh Board
          </button>
        </div>
      </div>

      {/* Render the specific HUD injected into the master layout */}
      <div className="w-full">
        {feedError && (
          <div
            role="alert"
            className="mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-error/40 bg-error/10 p-4 text-sm text-on-surface"
          >
            <div>
              <p className="font-semibold text-error">Live bounty feed unavailable</p>
              <p className="text-xs text-text-secondary mt-0.5">
                {feedError} Your Showcase, Studio, and Credentials tabs remain available.
              </p>
            </div>
            <button
              type="button"
              onClick={fetchQuests}
              className="min-h-11 px-4 py-2 rounded-lg border border-gold-accent/40 bg-gold-accent text-background font-mono text-xs font-bold uppercase tracking-wider hover:opacity-95 transition shrink-0"
            >
              Retry
            </button>
          </div>
        )}
        {USE_MOCK_DATA && quests === MOCK_QUESTS && !feedError && (
          <div className="text-sm text-gold-accent bg-gold-accent/10 p-3 rounded-md mb-4 border border-gold-accent/20">
            Showing sample bounties: live feed unavailable.
          </div>
        )}
        {renderCuratedHUD()}
      </div>
    </div>
  );
}
