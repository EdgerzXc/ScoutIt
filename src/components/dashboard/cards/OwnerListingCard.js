import React, { memo } from 'react';
import Link from 'next/link';
import {
  Lock,
  MessageSquare,
  AlertCircle,
  Clock,
  Box,
  CheckCircle2,
  Edit3,
  Share2,
  Loader2,
} from 'lucide-react';
import HoverCard from '../../ui/HoverCard';
import ShareModal from "@/components/property/ShareModal";
import ProvenanceBadge from "@/components/ui/ProvenanceBadge";
import { buildShareText } from "@/lib/shareBriefing";
import { COMPLETENESS_UNKNOWN_LABEL } from "@/lib/dashboardListings";
import { buildOwnerListingSignals } from "@/lib/ownerPortfolioSignals";

const BADGE_STYLE = {
  gold: "border-gold-accent/50 bg-gold-accent/15 text-gold-bright hover:bg-gold-accent/25",
  amber: "border-amber-700/50 bg-amber-950/40 text-amber-300 hover:bg-amber-900/40",
  emerald: "border-emerald-800/45 bg-emerald-950/40 text-emerald-400 hover:bg-emerald-900/35",
  neutral: "border-surface-variant bg-surface-alt/70 text-on-surface hover:border-gold-accent/40",
  muted: "border-surface-variant/80 bg-surface-alt/50 text-text-secondary hover:text-gold-accent hover:border-gold-accent/40",
};

function renderBadgeIcon(id) {
  if (id === "messages" || id === "active") return <MessageSquare size={12} aria-hidden="true" />;
  if (id === "update") return <AlertCircle size={12} aria-hidden="true" />;
  if (id === "verify") return <Clock size={12} aria-hidden="true" />;
  if (id === "no3d") return <Box size={12} aria-hidden="true" />;
  return <CheckCircle2 size={12} aria-hidden="true" />;
}

const OwnerListingCard = memo(({
  listing,
  pendingPitchesCount = 0,
  isSelected,
  completeness,
  selectMode,
  toggleSelected,
  setViewingDossierId,
  signals: passedSignals,
  onQuickEdit,
  onOpenSpatial,
  index = 0,
}) => {
  const [shareTextOpen, setShareTextOpen] = React.useState(null);

  const signals = passedSignals || buildOwnerListingSignals(listing, []);
  const isAiDrafting = listing.pipelineStatus === 'ai_drafting';
  const missingList = signals.strength?.missing || [];
  const ringTooltip = Number.isFinite(completeness)
    ? (missingList.length > 0
      ? `${completeness}% complete. Missing: ${missingList.join(", ")}`
      : `${completeness}% complete`)
    : "Listing strength has not been computed yet";

  const handleShare = (e) => {
    e.stopPropagation();
    const cleanUrl = `${window.location.origin}/property/${listing.slug || listing.id}`;
    const shareText = buildShareText(listing, cleanUrl);
    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);

    if (isMobile && navigator.share) {
      navigator.share({
        title: `${listing.title || "Premium Space"} - ScoutIt`,
        text: shareText,
      }).catch((err) => {
        if (err.name !== 'AbortError') {
          setShareTextOpen(shareText);
        }
      });
    } else {
      setShareTextOpen(shareText);
    }
  };

  const renderBadge = (badge) => {
    const className = `inline-flex items-center gap-1.5 min-h-[34px] px-2.5 py-1 rounded-full border font-mono text-[12px] uppercase tracking-wider transition ${BADGE_STYLE[badge.tone] || BADGE_STYLE.muted}`;

    if (badge.action === "inbox" && badge.href) {
      return (
        <Link
          key={badge.id}
          href={badge.href}
          onClick={(e) => e.stopPropagation()}
          title={badge.tooltip}
          aria-label={badge.tooltip}
          className={className}
        >
          {renderBadgeIcon(badge.id)}
          <span>{badge.label}</span>
        </Link>
      );
    }

    const handleBadgeClick = (e) => {
      e.stopPropagation();
      if (badge.action === "edit" && onQuickEdit) {
        onQuickEdit(listing.id);
        return;
      }
      if (badge.action === "spatial" && onOpenSpatial) {
        onOpenSpatial(listing);
        return;
      }
      setViewingDossierId?.(listing.id);
    };

    return (
      <button
        key={badge.id}
        type="button"
        onClick={handleBadgeClick}
        title={badge.tooltip}
        aria-label={badge.tooltip}
        className={className}
      >
        {renderBadgeIcon(badge.id)}
        <span>{badge.label}</span>
      </button>
    );
  };

  const { primaryAction } = signals;
  const primaryBtnClass = primaryAction.emphasize
    ? "min-h-11 px-4 rounded bg-gold-accent text-background hover:bg-gold-bright font-label-caps text-xs uppercase tracking-wider font-bold inline-flex items-center justify-center gap-1.5 active:scale-95 transition whitespace-nowrap"
    : "min-h-11 px-4 rounded border border-gold-accent/40 text-gold-accent hover:bg-gold-accent hover:text-background font-label-caps text-xs uppercase tracking-wider font-bold inline-flex items-center justify-center gap-1.5 active:scale-95 transition whitespace-nowrap";

  return (
    <>
      <HoverCard
        className="p-4 md:px-5 md:py-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3.5 md:gap-5 cursor-pointer w-full"
        isSelected={isSelected}
        isCta={pendingPitchesCount > 0 || signals.hasMessages}
        index={index}
        onClick={() => (selectMode ? toggleSelected(listing.id) : setViewingDossierId(listing.id))}
      >
        {/* Zone 1: Identity, completeness ring & current visibility */}
        <div className="flex items-start md:items-center gap-3.5 min-w-0 md:w-[40%] md:shrink-0">
          {selectMode ? (
            <input
              type="checkbox"
              checked={isSelected}
              onChange={() => toggleSelected(listing.id)}
              onClick={(e) => e.stopPropagation()}
              aria-label={`Select ${listing.title || 'property'}`}
              className="w-5 h-5 mt-1 md:mt-0 accent-gold-accent cursor-pointer shrink-0 z-10"
            />
          ) : Number.isFinite(completeness) ? (
            <div className="relative w-10 h-10 shrink-0 mt-0.5 md:mt-0" title={ringTooltip}>
              <svg className="w-full h-full transform -rotate-90" viewBox="0 0 36 36">
                <path className="text-surface-variant" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" fill="none" stroke="currentColor" strokeWidth="3"></path>
                <path className="text-gold-accent" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" fill="none" stroke="currentColor" strokeDasharray={`${completeness}, 100`} strokeWidth="3"></path>
              </svg>
              <div className="absolute inset-0 flex items-center justify-center">
                <span className="font-data-tabular font-bold text-[12px] text-text-primary leading-none">{completeness}%</span>
              </div>
            </div>
          ) : (
            <span className="shrink-0 font-label-caps text-[12px] tracking-widest uppercase text-text-secondary" title={ringTooltip}>{COMPLETENESS_UNKNOWN_LABEL}</span>
          )}

          <div className="min-w-0 flex-1">
            <h3 className="font-working-title text-base md:text-lg text-on-surface group-hover:text-gold-accent transition-colors break-words min-w-0 [overflow-wrap:anywhere]">
              {listing.title || 'Untitled Property'}
              <ProvenanceBadge record={listing} />
            </h3>
            <div className="flex flex-wrap items-center gap-2 mt-1">
              <span className="text-xs text-text-secondary break-words [overflow-wrap:anywhere]">
                {listing.location || 'Location missing'}
              </span>
              {listing.lifecycleState === "off_market" || listing.pipelineStatus === "off_market" ? (
                <span
                  title="Stored privately in your off-market cloud vault."
                  className="inline-flex items-center gap-1 font-mono text-[12px] uppercase tracking-wider text-[var(--accent-bright)] bg-[var(--accent)]/10 border border-[var(--accent-muted)] px-2 py-0.5 rounded"
                >
                  <Lock size={11} className="text-[var(--accent)] shrink-0" aria-hidden="true" />
                  <span>Off-Market</span>
                </span>
              ) : listing.lifecycleState === "live" || listing.pipelineStatus === "approved" ? (
                <span
                  title="Published and visible on the public directory."
                  className="inline-flex items-center gap-1.5 font-mono text-[12px] uppercase tracking-wider text-emerald-400 bg-emerald-950/40 border border-emerald-800/40 px-2 py-0.5 rounded"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" aria-hidden="true"></span>
                  <span>Live</span>
                </span>
              ) : isAiDrafting ? (
                <span
                  title="ScoutIt staff is drafting your listing from your document."
                  className="inline-flex items-center gap-1 font-mono text-[12px] uppercase tracking-wider text-amber-400 bg-amber-950/40 border border-amber-800/40 px-2 py-0.5 rounded"
                >
                  <span>Team Draft</span>
                </span>
              ) : (
                <span
                  title="Saved as a private draft. Not published yet."
                  className="inline-flex items-center gap-1 font-mono text-[12px] uppercase tracking-wider text-text-secondary bg-surface-variant/40 border border-surface-variant px-2 py-0.5 rounded"
                >
                  <span>Draft</span>
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Zone 2: Live attention signals (hover for details, click to jump straight there) */}
        <div className="flex-1 flex flex-wrap items-center gap-2 min-w-0">
          {isAiDrafting ? (
            <div
              title="Our team is reviewing your document before publication."
              className="bg-surface-alt/60 px-3 py-1.5 rounded-full border border-surface-variant inline-flex items-center gap-2"
            >
              <Loader2 size={13} className="animate-spin text-gold-accent shrink-0" aria-hidden="true" />
              <span className="text-[12px] text-text-secondary font-label-caps uppercase tracking-widest">With the ScoutIt team</span>
            </div>
          ) : (
            signals.badges.map(renderBadge)
          )}
        </div>

        {/* Zone 3: Primary action + tooltip utility icons */}
        <div className="flex items-center justify-end gap-2 shrink-0 border-t border-surface-variant/60 pt-3 md:border-t-0 md:pt-0">
          {primaryAction.id === "inbox" && primaryAction.href ? (
            <Link
              href={primaryAction.href}
              onClick={(e) => e.stopPropagation()}
              title={primaryAction.tooltip}
              className={primaryBtnClass}
            >
              {primaryAction.label}
            </Link>
          ) : (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (primaryAction.id === "edit" && onQuickEdit) {
                  onQuickEdit(listing.id);
                } else {
                  setViewingDossierId?.(listing.id);
                }
              }}
              title={primaryAction.tooltip}
              className={primaryBtnClass}
            >
              {primaryAction.label}
            </button>
          )}

          {!isAiDrafting && (
            <>
              {primaryAction.id !== "edit" && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (onQuickEdit) {
                      onQuickEdit(listing.id);
                    } else {
                      setViewingDossierId?.(listing.id);
                    }
                  }}
                  title="Edit listing details"
                  aria-label="Edit listing details"
                  className="min-h-11 min-w-11 rounded border border-surface-variant text-text-secondary hover:text-gold-accent hover:border-gold-accent/40 inline-flex items-center justify-center transition"
                >
                  <Edit3 size={15} aria-hidden="true" />
                </button>
              )}

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (onOpenSpatial) {
                    onOpenSpatial(listing);
                  } else {
                    setViewingDossierId?.(listing.id);
                  }
                }}
                title={signals.has3dVault ? "Manage 3D Spatial Studio" : "Generate 3D from floor plan"}
                aria-label={signals.has3dVault ? "Manage 3D Spatial Studio" : "Generate 3D from floor plan"}
                className="min-h-11 min-w-11 rounded border border-surface-variant text-text-secondary hover:text-gold-accent hover:border-gold-accent/40 inline-flex items-center justify-center transition"
              >
                <Box size={15} aria-hidden="true" />
              </button>

              {!listing.is_sample && (
                <button
                  type="button"
                  onClick={handleShare}
                  title="Share property link"
                  aria-label="Share property link"
                  className="min-h-11 min-w-11 rounded border border-surface-variant text-text-secondary hover:text-gold-accent hover:border-gold-accent/40 inline-flex items-center justify-center transition"
                >
                  <Share2 size={15} aria-hidden="true" />
                </button>
              )}
            </>
          )}
        </div>

        <ShareModal
          isOpen={!!shareTextOpen}
          onClose={() => setShareTextOpen(null)}
          shareText={shareTextOpen}
          propertyUrl={typeof window !== 'undefined' ? `${window.location.origin}/property/${listing.slug || listing.id}` : ''}
        />
      </HoverCard>
    </>
  );
});

OwnerListingCard.displayName = 'OwnerListingCard';

export default OwnerListingCard;
