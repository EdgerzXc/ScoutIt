"use client";

import { useState, useEffect } from "react";
import { Play, Pause, Film } from "lucide-react";

export const TOUR_CLIPS = [
  {
    id: "radar",
    number: "01",
    title: "10-Layer Space Radar & GIS Hazards",
    subtitle: "3D Vector Terrain, Project NOAH Flood Envelopes & Fault Buffers",
    duration: "1:00",
    totalSeconds: 60,
    telemetry: "RADAR // GIS-L10 // ACTIVE",
    description:
      "Interactive 3D elevation modeling cross-referenced with statutory hazards: 5m/25m/100m flood return intervals, West Valley Fault line proximity, and PEZA economic zone boundaries.",
    statutoryBasis: "DOST-PAGASA Project NOAH / PHIVOLCS VFS 2024",
    embedUrl: null, // Pluggable external YouTube / CDN URL
    videoUrl: "/video/scoutit-60s-commercial.mp4",
  },
  {
    id: "dual-cms",
    number: "02",
    title: "Dual-CMS Publishing & Slug Continuity",
    subtitle: "Airtable Public Read-Only + Supabase Private Workspace Bridge",
    duration: "1:00",
    totalSeconds: 60,
    telemetry: "DUAL-CMS // SYNC-V2 // LOCKED",
    description:
      "Dual-database architecture: owner drafts stay in private Supabase PostgreSQL, sync to Airtable CMS on publication, and lock their canonical public URL to prevent broken links.",
    statutoryBasis: "Dual-Database Architectural Invariant",
    embedUrl: null,
    videoUrl: "/video/scoutit-60s-commercial.mp4",
  },
  {
    id: "via-attribution",
    number: "03",
    title: "VIA Priority Attribution & Broker Portal",
    subtitle: "RESA RA 9646 Lead Protection & Position Zero Routing",
    duration: "1:00",
    totalSeconds: 60,
    telemetry: "RESA-RA9646 // PRC-VERIFIED // DIRECT",
    description:
      "Every licensed broker receives a personal VIA link (/property/[id]/via/[broker]). Tenant inquiries route directly to their private inbox with no middleman commission cuts.",
    statutoryBasis: "Republic Act No. 9646 (RESA Law)",
    embedUrl: null,
    videoUrl: "/video/scoutit-60s-commercial.mp4",
  },
  {
    id: "open-gate",
    number: "04",
    title: "Open Gate Inbound Landlord Flow",
    subtitle: "Zero-Connect Inquiry Delivery for Direct Building Owners",
    duration: "1:00",
    totalSeconds: 60,
    telemetry: "OPEN-GATE // 0-CONNECT // LIVE",
    description:
      "Direct property owners and leasing desks receive qualified enterprise tenant inquiries at zero Connect credit cost. Inbound demand flows directly into their private Landlord Cockpit.",
    statutoryBasis: "ScoutIt Open Gate Standard",
    embedUrl: null,
    videoUrl: "/video/scoutit-60s-commercial.mp4",
  },
  {
    id: "crm-mobility",
    number: "05",
    title: "People & Dealings CRM & 1-Click Mobility",
    subtitle: "5-Stage Pipeline, Account-Scoped Notes & Complete CSV/vCard Export",
    duration: "1:00",
    totalSeconds: 60,
    telemetry: "CRM // 5-STAGE // ZERO-LOCKIN",
    description:
      "A fast, focused CRM for inquiries, viewings, and negotiations. Includes 1-click CSV and vCard export so professionals maintain complete data portability.",
    statutoryBasis: "Data Sovereignty & Portability Standard",
    embedUrl: null,
    videoUrl: "/video/scoutit-60s-commercial.mp4",
  },
];

const normalizeClipId = (id) => (id === "crm-engine" ? "crm-mobility" : id);

export default function PlatformTheaterPlayer({
  initialClipId = "radar",
  onClipSelect = null,
  className = "",
}) {
  const [activeClipId, setActiveClipId] = useState(() => normalizeClipId(initialClipId));
  const [isVideoOpen, setIsVideoOpen] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [progressSec, setProgressSec] = useState(0);
  const [videoDurationSec, setVideoDurationSec] = useState(null);

  const activeClip = TOUR_CLIPS.find((c) => c.id === activeClipId) || TOUR_CLIPS[0];
  const totalSec = videoDurationSec || activeClip.totalSeconds || 60;

  useEffect(() => {
    const normalized = normalizeClipId(initialClipId);
    setActiveClipId(normalized);
    setIsVideoOpen(false);
    setIsPlaying(false);
    setProgressSec(0);
    setVideoDurationSec(null);
  }, [initialClipId]);

  const handleSelectClip = (clip) => {
    setActiveClipId(clip.id);
    setIsVideoOpen(false);
    setIsPlaying(false);
    setProgressSec(0);
    setVideoDurationSec(null);
    if (onClipSelect) onClipSelect(clip);
  };

  return (
    <div className={`platform-theater-container ${className}`}>
      {/* HUD Telemetry Top Rail */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-t-xl border border-surface-variant bg-surface px-3 py-2 text-[12px] font-mono tracking-wider sm:px-4">
        <span className="font-bold uppercase text-gold-accent">Mantle</span>
        <span className="break-words text-text-secondary">{activeClip.telemetry}</span>
      </div>

      {/* 16:9 Obsidian Theater Stage */}
      <div className="relative aspect-video min-h-52 w-full bg-background border-x border-surface-variant overflow-hidden group select-none shadow-[0_20px_60px_rgba(0,0,0,0.8)] lg:max-h-[32rem]">
        {/* Corner Reticles */}
        <div className="absolute top-2 left-2 w-4 h-4 border-t-2 border-l-2 border-gold-accent pointer-events-none z-20 opacity-80" />
        <div className="absolute top-2 right-2 w-4 h-4 border-t-2 border-r-2 border-gold-accent pointer-events-none z-20 opacity-80" />
        <div className="absolute bottom-2 left-2 w-4 h-4 border-b-2 border-l-2 border-gold-accent pointer-events-none z-20 opacity-80" />
        <div className="absolute bottom-2 right-2 w-4 h-4 border-b-2 border-r-2 border-gold-accent pointer-events-none z-20 opacity-80" />

        {/* Ambient Backdrop Grid & Glow */}
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_40%,rgba(var(--accent-rgb),0.12),transparent_70%)] pointer-events-none" />
        <div
          className="absolute inset-0 opacity-15 pointer-events-none"
          style={{
            backgroundImage:
              "linear-gradient(rgba(var(--accent-rgb),0.2) 1px, transparent 1px), linear-gradient(90deg, rgba(var(--accent-rgb),0.2) 1px, transparent 1px)",
            backgroundSize: "48px 48px",
          }}
        />

        {/* Dynamic Scanline Beam when playing */}
        {isPlaying && (
          <div
            className="absolute inset-y-0 w-32 bg-gradient-to-r from-transparent via-gold-accent/15 to-transparent pointer-events-none z-15 motion-safe:animate-[pulse_2s_ease-in-out_infinite]"
            aria-hidden="true"
          />
        )}

        {activeClip.embedUrl ? (
          <iframe
            src={activeClip.embedUrl}
            title={activeClip.title}
            className="absolute inset-0 z-10 h-full w-full border-0"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
          />
        ) : isVideoOpen && activeClip.videoUrl ? (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-background">
            <video
              src={activeClip.videoUrl}
              autoPlay
              controls
              playsInline
              aria-label="ScoutIt platform video"
              onLoadedMetadata={(e) => {
                if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
                  setVideoDurationSec(e.currentTarget.duration);
                }
              }}
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              onTimeUpdate={(e) => setProgressSec(e.currentTarget.currentTime)}
              onEnded={() => {
                setIsPlaying(false);
                setIsVideoOpen(false);
                setProgressSec(0);
              }}
              className="w-full h-full object-contain"
            />
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                setIsVideoOpen(false);
                setProgressSec(0);
              }}
              className="absolute top-2 right-2 z-30 min-h-11 px-3 rounded-full bg-surface/80 border border-gold-muted text-gold-accent font-mono text-xs uppercase tracking-wider backdrop-blur hover:bg-surface hover:border-gold-accent transition-colors sm:top-4 sm:right-4"
            >
              Close video
            </button>
          </div>
        ) : (
          /* Interactive Simulation Stage */
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center p-4 text-center sm:p-6">
            <h2 className="max-w-xl font-display text-xl font-semibold tracking-tight text-on-surface text-balance sm:text-2xl md:text-3xl">
              {activeClip.title}
            </h2>
            <p className="mt-1 mb-3 max-w-lg text-xs leading-relaxed text-text-secondary text-pretty sm:mb-5 sm:text-sm">
              {activeClip.subtitle}
            </p>

            {/* Tactical Play Trigger */}
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setIsVideoOpen(true);
                  setIsPlaying(true);
                }}
                className="inline-flex min-h-11 items-center gap-2.5 rounded-full bg-gold-accent px-5 py-3 font-mono text-[12px] font-bold uppercase tracking-wider text-background transition-colors duration-150 hover:bg-gold-bright focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-bright motion-safe:active:scale-95 sm:px-6"
              >
                {isPlaying ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
                <span>{isPlaying ? "Pause preview" : `Watch platform video · ${activeClip.duration}`}</span>
              </button>
            </div>

          </div>
        )}

        {/* Timeline Scrub Rail */}
        <div className="absolute bottom-0 left-0 right-0 h-1 bg-surface-variant/60 z-20 overflow-hidden pointer-events-none">
          <div
            className="h-full origin-left bg-gold-accent transition-transform duration-200 motion-reduce:transition-none"
            style={{ transform: `scaleX(${Math.min(1, progressSec / totalSec)})` }}
          />
        </div>
      </div>

      {/* Modular Clip Playlist Selector Rail */}
      <div className="bg-surface border-x border-b border-surface-variant rounded-b-xl p-3 sm:p-4">
        <p className="mb-3 text-xs text-text-secondary">Reference · {activeClip.statutoryBasis}</p>
        <div className="text-[12px] font-mono tracking-wider text-text-secondary uppercase mb-3">
          <span className="flex items-center gap-1.5">
            <Film size={14} className="text-gold-accent" aria-hidden="true" />
            <span>Technical topics</span>
          </span>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
          {TOUR_CLIPS.map((clip) => {
            const isSelected = clip.id === activeClipId;
            return (
              <button
                key={clip.id}
                type="button"
                onClick={() => handleSelectClip(clip)}
                aria-pressed={isSelected}
                className={`min-h-11 rounded-lg border p-2.5 text-left transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-gold-accent focus-visible:outline-none sm:p-3 ${
                  isSelected
                    ? "bg-gold-accent/10 border-gold-accent/55"
                    : "bg-surface-variant/30 border-surface-variant hover:border-gold-muted hover:bg-surface-variant/50"
                }`}
              >
                <div
                  className={`font-mono text-[12px] font-semibold leading-tight ${
                    isSelected ? "text-on-surface" : "text-text-secondary"
                  }`}
                >
                  {clip.title}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
