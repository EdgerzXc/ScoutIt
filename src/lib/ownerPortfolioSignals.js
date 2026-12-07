import { computeListingStrength, MIN_PUBLISH_STRENGTH } from "./listingStrength";
import { getFreshness, freshnessAgeLabel } from "./freshness";
import { dealThreadHref } from "./deals/dealThreadLink";

/**
 * Normalizes a location string into a stable grouping key while preserving
 * a clean display label.
 *
 * @param {string|null|undefined} rawLocation
 * @returns {{ key: string, label: string }}
 */
export function normalizeLocationGroup(rawLocation) {
  const cleaned = typeof rawLocation === "string"
    ? rawLocation.replace(/\s+/g, " ").trim()
    : "";
  if (!cleaned) {
    return { key: "unspecified", label: "Unspecified Location" };
  }

  const key = cleaned
    .toLowerCase()
    .replace(/[.,;:/\\-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!key) {
    return { key: "unspecified", label: "Unspecified Location" };
  }

  return { key, label: cleaned };
}

/**
 * Groups owner listings by normalized location so punctuation variants like
 * "BGC TAGUIG" and "BGC, TAGUIG" stay together under one section heading.
 *
 * @param {Array<object>} listings
 * @returns {Array<{ key: string, label: string, items: Array<object> }>}
 */
export function groupOwnerListingsByLocation(listings = []) {
  const groups = new Map();

  for (const listing of listings) {
    if (!listing) continue;
    const { key, label } = normalizeLocationGroup(listing.location || listing.loc);
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, { key, label, items: [listing] });
      continue;
    }

    // Prefer a punctuated label (e.g. "BGC, Taguig") over an unpunctuated one.
    if (!existing.label.includes(",") && label.includes(",")) {
      existing.label = label;
    }
    existing.items.push(listing);
  }

  return Array.from(groups.values()).sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * Computes real attention signals, tooltip text, compact pills, and the single
 * most helpful next action for an owner listing row.
 *
 * @param {object} listing
 * @param {Array<object>} [listingPitches]
 * @param {number} [now]
 * @returns {object}
 */
export function buildOwnerListingSignals(listing, listingPitches = [], now = Date.now()) {
  const safeListing = listing || {};
  const pitches = Array.isArray(listingPitches) ? listingPitches : [];
  const strength = computeListingStrength(safeListing);
  const isAiDrafting = safeListing.pipelineStatus === "ai_drafting";
  const isLive = safeListing.lifecycleState === "live" || safeListing.pipelineStatus === "approved";
  const isOffMarket = safeListing.lifecycleState === "off_market" || safeListing.pipelineStatus === "off_market";

  const pendingPitches = pitches.filter((p) => p?.status === "pending");
  const activePitches = pitches.filter((p) => p?.status === "accepted");
  const primaryDeal = pendingPitches[0] || activePitches[0] || null;
  const primaryDealHref = primaryDeal ? dealThreadHref(primaryDeal.id) : "/dashboard/inbox";

  const needsUpdate = !isAiDrafting && strength.score < MIN_PUBLISH_STRENGTH && strength.missing.length > 0;
  const freshness = getFreshness(safeListing.lastVerifiedDate, now);
  const needsVerify = !isAiDrafting && isLive && freshness.id !== "fresh";
  const has3dVault = Boolean(
    safeListing.matterportTourUrl ||
    safeListing.details?.spatial_floorplan_3d ||
    safeListing.spatial_generation_status === "LIVE"
  );

  const badges = [];

  if (pendingPitches.length > 0) {
    badges.push({
      id: "messages",
      label: `${pendingPitches.length} ${pendingPitches.length === 1 ? "Message" : "Messages"}`,
      tooltip: `${pendingPitches.length} pending ${pendingPitches.length === 1 ? "inquiry" : "inquiries"} waiting for your reply.`,
      tone: "gold",
      action: "inbox",
      href: primaryDealHref,
    });
  } else if (activePitches.length > 0) {
    badges.push({
      id: "active",
      label: `${activePitches.length} Active`,
      tooltip: `${activePitches.length} open ${activePitches.length === 1 ? "conversation" : "conversations"} on this property.`,
      tone: "neutral",
      action: "inbox",
      href: primaryDealHref,
    });
  }

  if (needsUpdate) {
    badges.push({
      id: "update",
      label: "Needs Update",
      tooltip: `${strength.score}% complete (${MIN_PUBLISH_STRENGTH}% recommended). Missing: ${strength.missing.join(", ")}.`,
      tone: "amber",
      action: "edit",
    });
  }

  if (needsVerify) {
    badges.push({
      id: "verify",
      label: freshness.id === "unverified" ? "Unverified" : "Re-verify",
      tooltip: `${freshnessAgeLabel(safeListing.lastVerifiedDate, now)}. ${freshness.ownerNote}`,
      tone: "amber",
      action: "open",
    });
  }

  if (!has3dVault && !isAiDrafting) {
    badges.push({
      id: "no3d",
      label: "No 3D",
      tooltip: "No 3D floor plan or tour yet. Click to open 3D Spatial Studio.",
      tone: "muted",
      action: "spatial",
    });
  }

  if (!isAiDrafting && badges.length === 0) {
    badges.push({
      id: "ready",
      label: "All Good",
      tooltip: "Listing is complete, verified, and up to date.",
      tone: "emerald",
      action: "open",
    });
  }

  let primaryAction;
  if (isAiDrafting) {
    primaryAction = {
      id: "open",
      label: "Status",
      tooltip: "View drafting status",
      emphasize: false,
    };
  } else if (pendingPitches.length > 0) {
    primaryAction = {
      id: "inbox",
      label: "Reply",
      tooltip: "Open pending message in Inbox",
      href: primaryDealHref,
      emphasize: true,
    };
  } else if (needsUpdate) {
    primaryAction = {
      id: "edit",
      label: "Update",
      tooltip: `Complete missing details: ${strength.missing.slice(0, 3).join(", ")}`,
      emphasize: true,
    };
  } else if (needsVerify) {
    primaryAction = {
      id: "open",
      label: "Verify",
      tooltip: "Open dossier to confirm property details",
      emphasize: true,
    };
  } else {
    primaryAction = {
      id: "open",
      label: "Open",
      tooltip: "Open full property dossier",
      emphasize: false,
    };
  }

  return {
    strength,
    pendingCount: pendingPitches.length,
    activeCount: activePitches.length,
    hasMessages: pendingPitches.length > 0,
    needsUpdate,
    needsVerify,
    needsAttention: pendingPitches.length > 0 || needsUpdate || needsVerify,
    has3dVault,
    isLive,
    isOffMarket,
    primaryDealHref,
    badges,
    primaryAction,
  };
}
