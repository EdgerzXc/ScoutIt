"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  MapPin,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Share2,
  ArrowRight,
  ShieldCheck,
  Zap,
  Bookmark,
  Compass,
  TrendingUp,
  Maximize2,
} from "lucide-react";
import SignalGlyph from "./glyphs/SignalGlyph";
import SignalPostMedia from "./SignalPostMedia";
import SignalMediaUpload from "./SignalMediaUpload";
import { getSession } from "@/lib/authClient";
import { isLiteMode } from "@/lib/liteMode";
import { SIGNALS_PATH } from "@/lib/stratosphereFeed";
import {
  SIGNAL_TYPES,
  SIGNAL_TYPE_LABELS,
  SIGNAL_COLOR_TOKENS,
  getSignalMarketRole,
  MARKET_ROLES,
} from "@/lib/communitySignalsAdapter";
import {
  isSignalSavedLocally,
  saveSignalLocally,
  removeSignalLocally,
} from "@/lib/savedSignalsClient";
import "./signal-dossier-card.css";

const TRANSACTION_LABELS = { lease: "Lease", buy: "Buy", str: "Short-term rental" };
const CONFIRMED_DATE = new Intl.DateTimeFormat("en-PH", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Manila" });

export default function SignalDossierCard({
  signal,
  isActive = false,
  revealActive = true,
  isHovered = false,
  onSelect = () => {},
  onHover = () => {},
  onConnect = () => {},
  onClosed = () => {},
  returnStage = "all",
  communityPost = false,
}) {
  const router = useRouter();
  const [expanded, setExpanded] = useState(false);
  const [relevant, setRelevant] = useState(() => Boolean(signal.isRelevant));
  const [relevantCount, setRelevantCount] = useState(signal.relevantCount || 0);
  const [saved, setSaved] = useState(() => Boolean(signal.isSaved || isSignalSavedLocally(signal.id)));

  useEffect(() => {
    if (typeof signal.isSaved === "boolean") {
      setSaved(signal.isSaved || isSignalSavedLocally(signal.id));
    } else {
      setSaved(isSignalSavedLocally(signal.id));
    }
  }, [signal.id, signal.isSaved]);

  useEffect(() => setRelevant(Boolean(signal.isRelevant)), [signal.id, signal.isRelevant]);

  useEffect(() => {
    const handleSavedChanged = (e) => {
      if (e.detail?.signalId === signal.id && typeof e.detail?.isSaved === "boolean") {
        setSaved(e.detail.isSaved);
      }
    };
    if (typeof window !== "undefined") {
      window.addEventListener("scoutit:signal-saved-changed", handleSavedChanged);
      return () => window.removeEventListener("scoutit:signal-saved-changed", handleSavedChanged);
    }
  }, [signal.id]);
  const [showMetropolisMatches, setShowMetropolisMatches] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [closing, setClosing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [freshnessState, setFreshnessState] = useState(signal.freshness || "fresh");
  // C2: optimism rolls back visibly. A failed tap says so on the card for a
  // few seconds instead of dying silent — the count on screen is a promise.
  const [actionError, setActionError] = useState(null);
  const errorTimer = useRef(null);
  const cardRef = useRef(null);
  useEffect(() => {
    if (isActive && revealActive && cardRef.current) {
      const still = isLiteMode() || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      cardRef.current.scrollIntoView({ behavior: still ? "instant" : "smooth", block: "nearest" });
    }
  }, [isActive, revealActive]);
  const flashActionError = useCallback((message) => {
    setActionError(message);
    if (errorTimer.current) clearTimeout(errorTimer.current);
    errorTimer.current = setTimeout(() => setActionError(null), 4000);
  }, []);
  useEffect(() => () => {
    if (errorTimer.current) clearTimeout(errorTimer.current);
  }, []);

  const resolvedSignalType = signal.signalType || signal.signal_type || "looking_for";
  const typeColor = SIGNAL_COLOR_TOKENS[resolvedSignalType] || "var(--accent)";
  const typeLabel = SIGNAL_TYPE_LABELS[resolvedSignalType] || String(resolvedSignalType || "signal");
  // A-145 separation: one card renders two provenances. Name the source so a
  // reader can tell a human community post from a ScoutIt building update.
  const isPipelineUpdate = typeof signal.id === "string" && signal.id.startsWith("pipeline-");
  const sourceKind = isPipelineUpdate ? "SCOUTIT INTEL" : "COMMUNITY";
  const marketRole = getSignalMarketRole(signal);
  const isDemand = marketRole === MARKET_ROLES.DEMAND;
  const isSupply = marketRole === MARKET_ROLES.SUPPLY;
  const ceilingHeight = signal.glyphData?.ceilingM || signal.requirements?.ceilingHeight;
  const transaction = TRANSACTION_LABELS[signal.requirements?.transaction];
  const confirmedAt = signal.lastConfirmedAt ? new Date(signal.lastConfirmedAt) : null;

  // Live member posts vote through the community endpoints (one tap per
  // account, server-counted). Everything else keeps its prior path: samples
  // stay local-only, pipeline rows keep the A-142 reactions meter.
  const communityFetch = async (path, method, body = null) => {
    const { data: { session } } = await getSession().catch(() => ({ data: {} }));
    const token = session?.access_token;
    if (!token) {
      router.push("/onboarding");
      return null;
    }
    const res = await fetch(`/api/community/signals/${encodeURIComponent(signal.id)}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (res.status === 401) {
      router.push("/onboarding");
      return null;
    }
    return res.json().catch(() => ({}));
  };

  const handleRelevantClick = (e) => {
    e.stopPropagation();
    // A-145 honesty: samples aggregate locally only. They never write to
    // /api/reactions — a fake signal id must not become a stored row.
    if (signal.isSample) {
      setRelevant(!relevant);
      setRelevantCount((c) => (relevant ? Math.max(0, c - 1) : c + 1));
      return;
    }
    if (signal.liveCommunity) {
      const next = !relevant;
      setRelevant(next);
      setRelevantCount((c) => (next ? c + 1 : Math.max(0, c - 1)));
      communityFetch("/relevant", next ? "POST" : "DELETE").then((json) => {
        if (!json || json.ok !== true) {
          setRelevant(!next);
          setRelevantCount((c) => (next ? Math.max(0, c - 1) : c + 1));
          if (json) flashActionError("Couldn't record that: try again.");
        } else if (typeof json.relevantCount === "number") {
          setRelevantCount(json.relevantCount);
        }
      }).catch(() => {
        setRelevant(!next);
        setRelevantCount((c) => (next ? Math.max(0, c - 1) : c + 1));
        flashActionError("Couldn't record that: try again.");
      });
      return;
    }
    if (!relevant) {
      setRelevant(true);
      setRelevantCount((c) => c + 1);
      // Background anonymous reaction under A-142
      try {
        fetch("/api/reactions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            property_id: signal.matchingSpaces?.[0]?.slug || signal.id,
            reaction_type: "Interested",
            city: signal.city || signal.district || "",
            category: signal.category || "",
          }),
        }).catch(() => {});
      } catch {}
    } else {
      setRelevant(false);
      setRelevantCount((c) => Math.max(0, c - 1));
    }
  };

  const notifySavedChanged = (isSavedVal) => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("scoutit:signal-saved-changed", {
          detail: { signalId: signal.id, isSaved: isSavedVal, signal },
        })
      );
    }
  };

  const handleSaveClick = async (e) => {
    e.stopPropagation();
    const nextSaved = !saved;
    setSaved(nextSaved);
    notifySavedChanged(nextSaved);

    // A-145 honesty: sample saves are local-only, never a stored row.
    if (signal.isSample) {
      if (nextSaved) saveSignalLocally(signal);
      else removeSignalLocally(signal.id);
      return;
    }

    if (signal.liveCommunity) {
      try {
        const json = await communityFetch("/save", nextSaved ? "POST" : "DELETE");
        if (json && json.ok === true) {
          if (nextSaved) saveSignalLocally(signal);
          else removeSignalLocally(signal.id);
        } else {
          // If unauthenticated or server error, graceful fallback to local storage
          // ("saved follow-ups should be in your board if they are not login")
          if (nextSaved) {
            saveSignalLocally(signal);
          } else {
            removeSignalLocally(signal.id);
          }
        }
      } catch {
        // Offline / network fallback: save locally to Your Board
        if (nextSaved) {
          saveSignalLocally(signal);
        } else {
          removeSignalLocally(signal.id);
        }
      }
      return;
    }

    if (nextSaved) {
      saveSignalLocally(signal);
      try {
        fetch("/api/reactions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            property_id: signal.matchingSpaces?.[0]?.slug || signal.id,
            reaction_type: "Save",
            city: signal.city || signal.district || "",
            category: signal.category || "",
          }),
        }).catch(() => {});
      } catch {}
    } else {
      removeSignalLocally(signal.id);
    }
  };

  const handleRefreshSignal = async (event) => {
    event.stopPropagation();
    if (refreshing) return;
    setRefreshing(true);
    try {
      const result = await communityFetch("/refresh", "POST");
      if (!result) return;
      if (result.ok !== true) throw new Error(result.error || "refresh failed");
      setFreshnessState("fresh");
      setConfirmClose(false);
      onClosed(signal.id, "refreshed");
    } catch (err) {
      flashActionError(err?.message || "Could not refresh signal for 7 days.");
    } finally {
      setRefreshing(false);
    }
  };

  const handleCloseSignal = async (event, outcome = "withdrawn") => {
    event.stopPropagation();
    if (closing) return;
    setClosing(true);
    try {
      const result = await communityFetch("/close", "POST", { outcome });
      if (!result) return; // The sign-in handoff owns this case.
      if (result.ok !== true) throw new Error("close failed");
      removeSignalLocally(signal.id);
      notifySavedChanged(false);
      onClosed(signal.id, outcome);
    } catch {
      flashActionError("Could not confirm closure. Refresh the feed before trying again.");
    } finally {
      setClosing(false);
    }
  };

  const handlePrimaryAction = (e) => {
    e.stopPropagation();
    if (signal.actionType === "EXPLORE_DATA" && signal.id?.startsWith("pipeline-") && signal.id.slice(9)) {
      const current = new URLSearchParams(window.location.search);
      const query = new URLSearchParams({ fromStratosphere: "1", view: "radar", stage: returnStage, signal: signal.id });
      if (window.location.pathname === SIGNALS_PATH) query.set("surface", "signals");
      for (const key of ["place", "mode", "signalQ", "signalType", "spaceType", "color", "role"]) {
        const value = current.get(key);
        if (value) query.set(key, value);
      }
      router.push(`/intel/${encodeURIComponent(signal.id.slice(9))}?${query}`);
      return;
    }
    if (signal.isSample && signal.actionType === "VIEW_DETAILS") {
      setExpanded(true);
      return;
    }
    if (signal.actionType === "VIEW_SPACE") {
      const slug = signal.matchingSpaces?.[0]?.slug;
      if (slug) router.push(`/property/${encodeURIComponent(slug)}`);
      else setExpanded(true);
      return;
    }
    if (signal.actionType === "PROPOSE_SPACE" || signal.actionType === "VIEW_MATCHES") {
      if (signal.matchingSpaces?.length) {
        setShowMetropolisMatches(true);
        setExpanded(true);
      } else {
        onConnect(signal);
      }
      return;
    }
    if (signal.actionType === "VIEW_DETAILS") setExpanded(true);
    else onConnect(signal);
  };

  const renderActionButton = () => {
    if (communityPost && signal.isMine) {
      return <button type="button" className="sdc-btn sdc-btn-disabled" disabled title="This is your post">Connect</button>;
    }
    if (signal.terminalState && signal.terminalState !== "live") {
      return (
        <button
          type="button"
          className="sdc-btn sdc-btn-disabled"
          disabled
          title={`Signal is ${signal.terminalState}`}
        >
          <span>{String(signal.terminalState || "").toUpperCase()}</span>
        </button>
      );
    }
    const answersFull =
      typeof signal.openAnswersCount === "number" &&
      typeof signal.maxAnswers === "number" &&
      signal.openAnswersCount >= signal.maxAnswers;
    if (answersFull && (isDemand || signal.actionType === "PROPOSE_SPACE" || signal.actionType === "CONNECT")) {
      return (
        <button
          type="button"
          className="sdc-btn sdc-btn-disabled"
          disabled
          title={`Maximum open answers reached (${signal.openAnswersCount}/${signal.maxAnswers})`}
        >
          <span>ANSWERS FULL</span>
        </button>
      );
    }
    const canConnect = Boolean(signal.liveCommunity || signal.matchingSpaces?.[0]?.slug);
    if (signal.isSample && signal.actionType !== "EXPLORE_DATA") {
      if (isDemand) {
        return (
          <button type="button" className="sdc-btn sdc-btn-intercept" onClick={handlePrimaryAction}>
            <Zap size={12} aria-hidden="true" />
            <span>OFFER SPACE</span>
            <span className="sdc-connect-cost">DEMO</span>
          </button>
        );
      }
      return <button type="button" className="sdc-btn sdc-btn-secondary" onClick={handlePrimaryAction}>VIEW DEMO <ArrowRight size={13} aria-hidden="true" /></button>;
    }
    switch (signal.actionType) {
      case "PROPOSE_SPACE":
        if (!signal.matchingSpaces?.length && !canConnect) {
          return (
            <button type="button" className="sdc-btn sdc-btn-ghost" onClick={(e) => { e.stopPropagation(); setExpanded(!expanded); }}>
              <span>VIEW DETAILS</span>
            </button>
          );
        }
        return (
          <button type="button" className="sdc-btn sdc-btn-primary" onClick={handlePrimaryAction}>
            <Zap size={12} aria-hidden="true" />
            <span>OFFER SPACE</span>
            <ArrowRight size={13} aria-hidden="true" />
          </button>
        );
      case "VIEW_SPACE":
        return (
          <button type="button" className="sdc-btn sdc-btn-secondary" onClick={handlePrimaryAction}>
            <span>{signal.matchingSpaces?.length ? "VIEW SPACE" : "VIEW DETAILS"}</span>
            <ArrowRight size={13} aria-hidden="true" />
          </button>
        );
      case "EXPLORE_DATA":
        return (
          <button type="button" className="sdc-btn sdc-btn-secondary" onClick={handlePrimaryAction}>
            <span>READ UPDATE</span>
            <ArrowRight size={13} aria-hidden="true" />
          </button>
        );
      case "VIEW_DETAILS":
        return (
          <button type="button" className="sdc-btn sdc-btn-ghost" onClick={() => setExpanded(!expanded)}>
            <span>VIEW DETAILS</span>
          </button>
        );
      case "CONNECT":
      default:
        if (!canConnect) {
          return (
            <button type="button" className="sdc-btn sdc-btn-ghost" onClick={(e) => { e.stopPropagation(); setExpanded(!expanded); }}>
              <span>VIEW DETAILS</span>
            </button>
          );
        }
        return (
          <button type="button" className="sdc-btn sdc-btn-primary" onClick={handlePrimaryAction}>
            <span>CONNECT</span>
            {!communityPost && <span className="sdc-connect-cost">1 CONNECT</span>}
          </button>
        );
    }
  };

  return (
    <article
      ref={cardRef}
      className={`sdc-card sdc-card--${marketRole}${communityPost ? " sdc-card--community" : ""} ${isActive ? "active" : ""} ${isHovered ? "hovered" : ""}`}
      onClick={() => onSelect(signal)}
      onMouseEnter={() => onHover(signal.id)}
      onMouseLeave={() => onHover(null)}
      aria-label={`${typeLabel}: ${signal.title}`}
    >
      {/* ── CARD HEADER (Crisp 2-Sided Market Taxonomy) ── */}
      <div className="sdc-header">
        <div className="sdc-intent-row">
          {!communityPost && <span className={`sdc-role-badge sdc-role-${marketRole}`}>
            {isDemand ? (
              <Compass size={11} aria-hidden="true" />
            ) : isSupply ? (
              <Building2 size={11} aria-hidden="true" />
            ) : (
              <TrendingUp size={11} aria-hidden="true" />
            )}
            <span className="sdc-role-label-wide">{isDemand ? "SEEKER · DEMAND" : isSupply ? "OFF-MARKET SUPPLY" : "SPATIAL INTEL"}</span>
            <span className="sdc-role-label-mobile">{isDemand ? "DEMAND" : isSupply ? "SUPPLY" : "INTEL"}</span>
          </span>}
          <span className="sdc-type-pill" style={{ "--pill-color": typeColor }}>
            {communityPost && resolvedSignalType === SIGNAL_TYPES.COMMERCIAL_PROMOTION ? "PROMOTION" : String(typeLabel || "signal").toUpperCase()}
          </span>
          <span className="sdc-location-datum">
            <MapPin size={11} aria-hidden="true" />
            <span>
              {communityPost ? signal.location || signal.district || signal.city : (
                <>{signal.city && signal.city !== signal.district ? `${signal.city} · ` : ""}
                {signal.district}
                {signal.radiusKm && signal.radiusKm >= 1 ? ` (${signal.radiusKm}km zone)` : ""}</>
              )}
            </span>
          </span>
        </div>

        <div className="sdc-meta-status">
          {signal.isSample ? (
            <span className="sdc-demo-tag" title="Demonstration signal for exploring radar flow">DEMO</span>
          ) : !communityPost ? (
            <span className="sdc-source-pill" title={isPipelineUpdate ? "ScoutIt building update" : "Community post"}>
              {sourceKind}
            </span>
          ) : null}
          {signal.openAnswersText ? (
            <span className="sdc-answers-chip" title="Active answers under review">
              {signal.openAnswersText}
            </span>
          ) : null}
          <div className="sdc-freshness-chip" title="Signal Freshness (7-day weekly cycle)">
            <span className={`sdc-status-dot ${freshnessState}`} aria-hidden="true" />
            <span>{String(freshnessState || "fresh").toUpperCase()}</span>
          </div>
        </div>
      </div>

      {/* ── CARD BODY (Layout with Micro Spatial Glyph) ── */}
      <div className="sdc-main-split">
        <div className="sdc-content-col">
          <h3 className="sdc-title">{signal.title}</h3>
          {communityPost && (
            <div className="sdc-community-byline">
              <span>{signal.author?.name || signal.author?.scoutId}</span>
              {confirmedAt && Number.isFinite(confirmedAt.getTime()) && (
                <time dateTime={confirmedAt.toISOString()}>Confirmed {CONFIRMED_DATE.format(confirmedAt)}</time>
              )}
            </div>
          )}

          {/* Quick Specifications Strip */}
          <div className="sdc-specs-strip">
            {communityPost && signal.spaceType && <span className="sdc-spec-chip">{signal.spaceType}</span>}
            {communityPost && transaction && <span className="sdc-spec-chip">{transaction}</span>}
            {signal.areaSqm ? (
              <span className="sdc-spec-chip sdc-area-chip">
                <Building2 size={11} aria-hidden="true" />
                <span>
                  {typeof signal.areaSqm === "object"
                    ? `${signal.areaSqm.min}–${signal.areaSqm.max} sqm`
                    : `${signal.areaSqm} sqm`}
                </span>
              </span>
            ) : null}

            {ceilingHeight ? (
              <span className="sdc-spec-chip sdc-ceiling-chip" title="Clear architectural ceiling height">
                <Maximize2 size={10} aria-hidden="true" />
                <span>{ceilingHeight.toString().includes("m") ? ceilingHeight : `${ceilingHeight}m`} Clear</span>
              </span>
            ) : null}

            {signal.timing ? (
              <span className="sdc-spec-chip">
                <Calendar size={11} aria-hidden="true" />
                <span>{signal.timing}</span>
              </span>
            ) : null}

            {signal.budget ? (
              <span className="sdc-spec-chip sdc-budget-chip">
                <span>{signal.budget}</span>
              </span>
            ) : null}
          </div>

          {/* Key tags */}
          {signal.specs && signal.specs.length > 0 && (
            <div className="sdc-tag-list" aria-label="Key specifications">
              {signal.specs.slice(0, 3).map((spec, i) => (
                <span key={i} className="sdc-spec-tag">
                  {spec}
                </span>
              ))}
              {signal.specs.length > 3 && (
                <span className="sdc-spec-more">+{signal.specs.length - 3}</span>
              )}
            </div>
          )}
        </div>

        {/* Micro Spatial Glyph (Architectural Volume or Trend Diagram) */}
        {!communityPost && <div className="sdc-glyph-col">
          <SignalGlyph type={signal.glyphType} data={signal.glyphData} label={signal.title} />
        </div>}
      </div>

      {communityPost && signal.summary && <p className="sdc-community-summary">{signal.summary}</p>}
      {communityPost && signal.media?.length > 0 && <SignalPostMedia signalId={signal.id} title={signal.title} media={signal.media} />}

      {/* ── CARD METRICS & ACTIONS ── */}
      <div className="sdc-footer">
        {!signal.isSample ? <div className="sdc-metric-group">
          {/* Relevant to Me (Demand Aggregation) */}
          <button
            type="button"
            className={`sdc-action-metric ${relevant ? "sdc-relevant-active" : ""}`}
            onClick={handleRelevantClick}
            title="Indicate that this market signal also matters to your organization"
            aria-pressed={relevant}
          >
            <Zap size={12} aria-hidden="true" />
            <span className="sdc-num">{relevantCount}</span>
            <span className="sdc-metric-text">RELEVANT</span>
          </button>

          {/* Matching Metropolis Spaces */}
          {signal.matchingSpaces && signal.matchingSpaces.length > 0 && (
            <button
              type="button"
              className={`sdc-action-metric sdc-spaces-metric ${showMetropolisMatches ? "open" : ""}`}
              onClick={(e) => {
                e.stopPropagation();
                setShowMetropolisMatches(!showMetropolisMatches);
                setExpanded(true);
              }}
              title="Verified spaces in Metropolis matching this signal"
            >
              <Building2 size={12} aria-hidden="true" />
              <span className="sdc-num">{signal.matchingSpaces.length}</span>
              <span className="sdc-metric-text">MATCHING SPACES</span>
            </button>
          )}

          {/* Bookmark / Save */}
          <button
            type="button"
            className={`sdc-icon-btn ${saved ? "saved" : ""}`}
            onClick={handleSaveClick}
            title={saved ? "Saved" : "Save signal"}
            aria-label={saved ? "Saved" : "Save signal"}
            aria-pressed={saved}
          >
            <Bookmark size={13} aria-hidden="true" />
            {communityPost && <span>{saved ? "Saved" : "Save"}</span>}
          </button>
        </div> : null}

        <div className="sdc-cta-group">
          {renderActionButton()}
          {(!communityPost || signal.isMine || signal.specs?.length > 3 || signal.requirements && Object.keys(signal.requirements).length > 0) && <button
            type="button"
            className="sdc-expand-toggle"
            onClick={(e) => {
              e.stopPropagation();
              setExpanded(!expanded);
            }}
            aria-expanded={expanded}
            aria-label={expanded ? "Collapse dossier details" : "Expand dossier details"}
          >
            {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>}
        </div>
      </div>
      {actionError ? (
        <p className="sdc-action-error" role="alert">{actionError}</p>
      ) : null}

      {/* ── EXPANDED DOSSIER DETAILS ── */}
      {expanded && (
        <div className="sdc-expanded-drawer">
          {!communityPost && <p className="sdc-summary-text">{signal.summary}</p>}
          {communityPost && signal.specs?.length > 3 && <p className="sdc-summary-text">{signal.specs.join(" · ")}</p>}
          {signal.liveCommunity && signal.isMine && signal.terminalState === "live" && <SignalMediaUpload signalId={signal.id} />}

          {/* Structured Requirements Matrix */}
          {signal.requirements && Object.keys(signal.requirements).length > 0 && (
            <div className="sdc-req-table">
              <h4 className="sdc-section-heading">STRUCTURED SPECIFICATION</h4>
              <dl className="sdc-dl">
                {Object.entries(signal.requirements).map(([key, val]) => (
                  <div key={key} className="sdc-dl-row">
                    <dt className="sdc-dt">{key.replace(/([A-Z])/g, " $1").toUpperCase()}</dt>
                    <dd className="sdc-dd">{String(val)}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}

          {/* Metropolis Space Matches Bridge */}
          {!signal.isSample && showMetropolisMatches && signal.matchingSpaces && signal.matchingSpaces.length > 0 && (
            <div className="sdc-matches-drawer">
              <h4 className="sdc-section-heading">
                RELATED SPACES ({signal.matchingSpaces.length})
              </h4>
              <ul className="sdc-matches-list">
                {signal.matchingSpaces.map((space, i) => (
                  <li key={i} className="sdc-match-item">
                    <div className="sdc-match-info">
                      <span className="sdc-match-title">{space.title}</span>
                      <span className="sdc-match-dist">{space.distance} from centroid</span>
                    </div>
                    <Link
                      href={`/property/${space.slug}`}
                      className="sdc-match-link"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span>VIEW SPACE</span>
                      <ArrowRight size={11} />
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Author Trust and Sample Disclosure */}
          <div className="sdc-author-bar">
            <div className="sdc-author-info">
              <ShieldCheck size={13} className="sdc-shield-icon" aria-hidden="true" />
              <span className="sdc-scout-id">{signal.author.scoutId}</span>
              <span className="sdc-trust-badge">{signal.author.trustTier}</span>
              {signal.author.name && <span className="sdc-author-name">({signal.author.name})</span>}
            </div>
            {signal.isSample && (
              <span className="sdc-sample-tag" title="Demonstration community signal for launch testing">
                SAMPLE SIGNAL
              </span>
            )}
          </div>
          {signal.receipt ? (
            <div className="sdc-receipt-box">
              <h4 className="sdc-section-heading">LIFECYCLE RECEIPT</h4>
              <div className="sdc-receipt-row">
                <span className="sdc-receipt-state">
                  STATE: <strong>{signal.receipt.terminalState ? String(signal.receipt.terminalState).toUpperCase() : "LIVE"}</strong>
                </span>
                {signal.receipt.openAnswersCount > 0 ? (
                  <span className="sdc-receipt-answers">
                    {signal.receipt.openAnswersCount}/{signal.receipt.maxAnswers} ANSWERS UNDER REVIEW
                  </span>
                ) : null}
              </div>
              {signal.receipt.pendingNotice ? (
                <p className="sdc-receipt-notice">{signal.receipt.pendingNotice}</p>
              ) : null}
              {signal.receipt.fulfilledAt ? (
                <p className="sdc-receipt-date">Fulfilled: {new Date(signal.receipt.fulfilledAt).toLocaleDateString()}</p>
              ) : null}
            </div>
          ) : null}
          {signal.liveCommunity && signal.isMine && (
            <div className="sdc-manage-signal" onClick={(event) => event.stopPropagation()}>
              {confirmClose ? (
                <div className="sdc-close-confirm" role="group" aria-label="Manage or close signal">
                  <p>Close this signal? It leaves the public feed. Existing conversations remain open.</p>
                  <div className="sdc-close-actions">
                    <button type="button" className="sdc-btn sdc-btn-ghost" onClick={() => setConfirmClose(false)} disabled={closing || refreshing}>KEEP LIVE</button>
                    {(!signal.terminalState || signal.terminalState === "live" || signal.terminalState === "expired") && (
                      <button type="button" className="sdc-btn sdc-btn-secondary" onClick={handleRefreshSignal} disabled={closing || refreshing}>
                        {refreshing ? "REFRESHING…" : "REFRESH (+7 DAYS)"}
                      </button>
                    )}
                    <button type="button" className="sdc-btn sdc-btn-primary" onClick={(e) => handleCloseSignal(e, "fulfilled")} disabled={closing || refreshing}>
                      {closing ? "CLOSING…" : "MARK FULFILLED"}
                    </button>
                    <button type="button" className="sdc-btn sdc-close-submit" onClick={(e) => handleCloseSignal(e, "withdrawn")} disabled={closing || refreshing}>
                      {closing ? "CLOSING…" : "CLOSE SIGNAL"}
                    </button>
                    <button type="button" className="sdc-btn sdc-close-submit" onClick={(e) => handleCloseSignal(e, "deleted")} disabled={closing || refreshing}>
                      {closing ? "DELETING…" : "DELETE SIGNAL"}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="sdc-close-actions">
                  {(freshnessState === "aging" || freshnessState === "expired") && (
                    <button type="button" className="sdc-btn sdc-btn-secondary" onClick={handleRefreshSignal} disabled={refreshing}>
                      {refreshing ? "REFRESHING…" : "REFRESH (+7 DAYS)"}
                    </button>
                  )}
                  <button type="button" className="sdc-btn sdc-btn-ghost" onClick={() => setConfirmClose(true)}>CLOSE MY SIGNAL</button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </article>
  );
}
