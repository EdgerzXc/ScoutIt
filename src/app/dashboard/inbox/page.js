"use client";

import { Suspense, useEffect, useState, useCallback, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { bucketOfDeal, isDeletedDeal, isOutgoingBrokerPitch } from "@/lib/deals/dealStatus";
import { loadDeals as fetchSharedDeals } from "@/lib/deals/dealsClient";
import { DEAL_THREAD_PARAM, readDealIdFromSearch } from "@/lib/deals/dealThreadLink";
import DashboardLayout from "@/components/dashboard/DashboardLayout";
import DeckPanel from "@/components/dashboard/DeckPanel";
import { deckNeighbors, isPipelineRole } from "@/lib/workspaceDeck";
import ChatBox from "@/components/dashboard/ChatBox";
import WorkspaceCommandBar from "@/components/dashboard/WorkspaceCommandBar";
import { getSession, getUser } from "@/lib/authClient";
import { readDevelopmentMockUser } from "@/lib/developmentMock";
import VerifiedWorkspaceBoundary from "@/components/auth/VerifiedWorkspaceBoundary";
import { getHeldRoles } from "@/lib/dashboardModes";
import { DashboardProvider, useDashboard } from "@/context/DashboardContext";
import { MessageSquareText, ArrowLeft, Search, X, ChevronDown } from "lucide-react";
import styles from "./inbox.module.css";

// Real Supabase session first; an explicit localhost E2E fixture may provide
// read-only mock identity when the browser suite enables its public test flag.
async function resolveAuth() {
  const [{ data: { user } }, { data: { session } }] = await Promise.all([getUser(), getSession()]);
  if (user && session?.access_token && session.user?.id === user.id) {
    return { token: session.access_token, mockOwnerId: null };
  }
  const mockUser = readDevelopmentMockUser(localStorage, {
    nodeEnv: process.env.NODE_ENV,
    hostname: window.location.hostname,
  });
  return mockUser
    ? { token: null, mockOwnerId: mockUser.id }
    : { token: null, mockOwnerId: null };
}

// GET /api/deals returns camelCase fields; ChatBox (built against the old
// mock shape) expects snake_case -- map here rather than touching ChatBox's
// internals more than necessary.
function toChatBoxDeal(d) {
  const otherParty = d.otherParty || d.other_party || "Verified User";
  const propertyTitle = d.propertyTitle || d.property_title || "Untitled Property";
  return {
    id: d.id,
    propertyId: d.propertyId || d.property_id || null,
    propertyTitle,
    property_title: propertyTitle,
    propertySlug: d.propertySlug || d.property_slug || null,
    propertyPrice: d.propertyPrice ?? d.property_price ?? null,
    status: d.status,
    otherParty,
    other_party: otherParty,
    // Role label only -- this is what a recipient sees instead of a name while
    // the request is still pending (§38.3: intent and tier, not identity).
    otherPartyRole: d.otherPartyRole || d.other_party_role || null,
    otherPartyId: d.otherPartyId ?? d.other_party_id ?? null,
    identityRevealed: d.identityRevealed === true,
    otherPartyTrust: d.otherPartyTrust ?? d.other_party_trust ?? null,
    lastMessage: d.lastMessage || d.last_message || d.pitch_message || "",
    last_message: d.lastMessage || d.last_message || d.pitch_message || "",
    pitch_message: d.pitch_message || d.pitchMessage || "",
    private_notes: d.private_notes ?? d.privateNotes ?? "",
    handshakeState: d.handshakeState || d.handshake_state || null,
    contactRevealed: d.contactRevealed === true,
    other_party_contact: d.other_party_contact || d.otherPartyContact || null,
    myRole: d.myRole || d.my_role || "buyer",
    targetRole: d.targetRole || d.target_role || null,
    sourceLayer: d.sourceLayer || d.source_layer || null,
    intentBadge: d.intentBadge || d.intent_badge || null,
    intentSummary: d.intentSummary || d.intent_summary || null,
    // NULL on pre-2026-08-05 rows; ChatBox's badge is guarded by
    // Number.isFinite so it stays hidden rather than rendering a guess.
    connects_spent: d.connects_spent ?? d.connectsSpent ?? null,
    open_gate_inbound: d.open_gate_inbound === true || d.openGateInbound === true,
    archived_at: d.archivedAt || d.archived_at || null,
    pending_clock_reset_at: d.pendingClockResetAt || d.pending_clock_reset_at || null,
    unreadCount: d.unreadCount || d.unread_count || 0,
    created_at: d.createdAt || d.created_at || null,
    last_activity_at: d.lastActivityAt || d.last_activity_at || d.createdAt || d.created_at || null,
    expires_at: d.expiresAt || d.expires_at || null,
    closed_at: d.closedAt || d.closed_at || null,
  };
}

// Status buckets, the deleted-request filter and the archived rule all live in
// lib/deals/dealStatus.js now. They were inline arrays here, which meant the
// dashboard attention rail would have had to re-derive them — and a second
// copy of "is this request still waiting on someone" is exactly the drift the
// original comment warned about.
const isDeleted = (status) => isDeletedDeal(status);
const bucketOf = (deal) => bucketOfDeal(deal);

// The tab names and the status buckets are NOT the same vocabulary: the
// "closed" bucket is shown under the tab labelled "declined". Deep-linking
// straight to bucketOf()'s answer would set a tab that does not exist and
// render an empty list.
const tabForBucket = (bucket) => (bucket === "closed" ? "declined" : bucket);

const byDateDesc = (key) => (a, b) => new Date(b[key] || 0) - new Date(a[key] || 0);

// Development scaffolding ONLY. These used to be merged into every real
// inbox and served as the fetch-failure fallback, so a live user with zero
// leads saw three fabricated ones -- including invented PRC-broker identities,
// which is a RESA problem on top of a trust problem. A production user with an
// empty inbox must see an empty inbox.
const SHOW_DEMO_DEALS = process.env.NODE_ENV !== "production";

const DEMO_DEALS = [
  {
    id: "demo-deal-owner",
    property_title: "One Bonifacio High Street Penthouse",
    propertySlug: "one-bonifacio-high-street-penthouse",
    status: "pending",
    other_party: "Elena Vance (Tech Executive)",
    last_message: "Awaiting your review (Inquiry for 3BR Penthouse)",
    pitch_message: "Hi! I would like to schedule a viewing of this 3BR BGC Penthouse for this Friday afternoon. Is the owner open to flexible lease terms?",
    myRole: "owner",
    intentBadge: "PROPERTY · REQUIRES OWNER",
    intentSummary: "Wants Property: One Bonifacio High Street Penthouse (Requires Owner Action)",
    unreadCount: 1,
  },
  {
    id: "demo-deal-photographer",
    property_title: "Rockwell Center Luxury 2BR Suite",
    propertySlug: "rockwell-center-luxury-2br-suite",
    status: "pending",
    other_party: "Rafael Santos (Listing Agent)",
    last_message: "Booked Spatial Photography session for unit 24B",
    pitch_message: "Requesting twilight architectural photography and virtual tour capture.",
    myRole: "photographer",
    intentBadge: "LAYER 4 · REQUIRES PHOTOGRAPHER",
    intentSummary: "Needs Spatial Photographer · Layer 4 Professional Booking",
    unreadCount: 1,
  },
  {
    id: "demo-deal-active",
    property_title: "Makati CBD Executive Commercial Suite",
    propertySlug: "makati-cbd-executive-commercial-suite",
    status: "accepted",
    other_party: "Maria Elena Reyes (Property Manager)",
    last_message: "Confirmed! Walkthrough scheduled for Thursday 2:00 PM.",
    pitch_message: "We are looking for a 250 sqm commercial office space for a fintech team of 25. Need 24/7 HVAC options.",
    myRole: "buyer",
    intentBadge: "YOUR SEEKER INQUIRY",
    intentSummary: "You inquired about Property: Makati CBD Executive Commercial Suite",
    unreadCount: 0,
  },
  {
    id: "demo-deal-declined",
    property_title: "Shang Salcedo Place Corner Suite",
    propertySlug: "shang-salcedo-place-corner-suite",
    status: "declined",
    other_party: "Juan Carlos Tan (Listing Representative)",
    last_message: "Connect request declined or expired",
    pitch_message: "Requesting floor plan and zonal tax breakdown.",
    myRole: "buyer",
    intentBadge: "YOUR SEEKER INQUIRY",
    intentSummary: "Inquiry closed",
    unreadCount: 0,
  },
];

function formatDealLensLabel(deal) {
  if (!deal) return null;
  if (isOutgoingBrokerPitch(deal)) return "YOUR BROKER PITCH";
  if (deal.status === "invited" && deal.myRole === "owner") return "YOUR INVITATION";
  const rawBadge = deal.intentBadge;
  if (rawBadge) {
    if (rawBadge === "FOR OWNER · PROPERTY INQUIRY") return "PROPERTY · REQUIRES OWNER";
    if (rawBadge === "NEEDS PHOTOGRAPHER · LAYER 4") return "LAYER 4 · REQUIRES PHOTOGRAPHER";
    if (rawBadge === "NEEDS DESIGNER · LAYER 4") return "LAYER 4 · REQUIRES DESIGNER";
    if (rawBadge === "NEEDS RESEARCHER · LAYER 4") return "LAYER 4 · REQUIRES RESEARCHER";
    if (rawBadge === "NEEDS CREATOR · LAYER 4") return "LAYER 4 · REQUIRES CREATOR";
    if (rawBadge === "FOR OPERATOR · UNIT INQUIRY") return "PROPERTY · REQUIRES OPERATOR";
    if (rawBadge === "FOR BROKER · PROPERTY / MANDATE") return "MANDATE · REQUIRES BROKER";
    if (rawBadge === "YOUR PROPERTY INQUIRY") return "YOUR SEEKER INQUIRY";
    return rawBadge;
  }
  const rawRole = String(deal.myRole || "").trim().toLowerCase();
  if (rawRole === "owner") return "PROPERTY · REQUIRES OWNER";
  if (rawRole === "photographer") return "LAYER 4 · REQUIRES PHOTOGRAPHER";
  if (rawRole === "designer") return "LAYER 4 · REQUIRES DESIGNER";
  if (rawRole === "researcher") return "LAYER 4 · REQUIRES RESEARCHER";
  if (rawRole === "provider") return "LAYER 4 · REQUIRES CREATOR";
  if (rawRole === "operator") return "PROPERTY · REQUIRES OPERATOR";
  if (rawRole === "broker" || rawRole === "salesperson") return "MANDATE · REQUIRES BROKER";
  if (rawRole === "buyer" || rawRole === "seeker") return "YOUR SEEKER INQUIRY";
  return rawRole ? `REQUIRES ${rawRole.toUpperCase()}` : null;
}

function dealLensKey(deal) {
  if (!deal) return null;
  const badge = String(deal.intentBadge || "").toUpperCase();
  const rawRole = String(deal.myRole || "").trim().toLowerCase();
  if (rawRole === "owner" || badge.includes("OWNER")) return "owner";
  if (rawRole === "operator" || badge.includes("OPERATOR")) return "operator";
  if (rawRole === "broker" || rawRole === "salesperson" || badge.includes("BROKER")) return "broker";
  if (
    rawRole === "photographer" ||
    rawRole === "designer" ||
    rawRole === "researcher" ||
    rawRole === "provider" ||
    badge.includes("LAYER 4") ||
    badge.includes("PHOTOGRAPHER") ||
    badge.includes("DESIGNER") ||
    badge.includes("RESEARCHER") ||
    badge.includes("CREATOR")
  ) {
    return "creator";
  }
  if (
    rawRole === "buyer" ||
    rawRole === "seeker" ||
    badge.includes("SEEKER") ||
    badge.includes("YOUR PROPERTY INQUIRY")
  ) {
    return "seeker";
  }
  return null;
}

const LENS_OPTIONS = [
  { id: "owner", label: "Owner" },
  { id: "operator", label: "Operator" },
  { id: "broker", label: "Broker" },
  { id: "creator", label: "Creator" },
  { id: "seeker", label: "Seeker" },
];

function useReducedMotion() {
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduceMotion(mq.matches);
    const onChange = () => setReduceMotion(mq.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);
  return reduceMotion;
}

function InboxInner() {
  const reduceMotion = useReducedMotion();
  const { currentUser, updatePitchStatus } = useDashboard();
  // A-205 Workspace Deck: the Inbox sits right of Workspace for every role;
  // pipeline roles additionally reach Calendar one swipe further left.
  const deckMode = isPipelineRole(getHeldRoles(currentUser)) ? "owner" : "buyer";
  const deckNav = deckNeighbors("inbox", deckMode);
  const [deals, setDeals] = useState([]);
  const selectedRow = useRef(null);
  const backToLeads = useRef(null);
  const [inboxTab, setInboxTab] = useState("active");
  const [searchQuery, setSearchQuery] = useState("");
  const [lensFilter, setLensFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [actionError, setActionError] = useState(null);

  const loadDeals = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { mockOwnerId } = await resolveAuth();
      const fetchedDeals = (await fetchSharedDeals({ mockUserId: mockOwnerId })).map(toChatBoxDeal);
      const realIds = new Set(fetchedDeals.map((d) => d.id));
      const filteredDemo = SHOW_DEMO_DEALS ? DEMO_DEALS.filter((d) => !realIds.has(d.id)) : [];
      setDeals([...fetchedDeals, ...filteredDemo]);
    } catch (err) {
      console.error("Failed to load deals", err);
      // Showing invented leads on a network error told the user their inbox
      // was full when we had no idea what was in it. Say we couldn't load it.
      setDeals([]);
      setError("Couldn't load your conversations. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDeals();
  }, [loadDeals]);

  const searchParams = useSearchParams();
  const requestedId = readDealIdFromSearch(searchParams.toString());
  const match = deals.find((deal) => deal.id === requestedId);
  const selectedDeal = match && !isDeleted(match.status) ? match : null;
  const selectedDealId = selectedDeal?.id;
  const selectedTab = selectedDeal && tabForBucket(bucketOf(selectedDeal));
  const unavailable = requestedId && !loading && !error && !selectedDeal;

  useEffect(() => {
    if (selectedTab) setInboxTab(selectedTab);
  }, [selectedDealId, selectedTab]);

  useEffect(() => {
    if (selectedDealId) {
      backToLeads.current?.focus({ preventScroll: true });
    } else {
      selectedRow.current?.focus();
      selectedRow.current = null;
    }
  }, [selectedDealId]);

  function openConversation(id) {
    if (id === requestedId) return;
    const url = new URL(window.location.href);
    url.searchParams.set(DEAL_THREAD_PARAM, id);
    window.history.pushState(null, "", url);
  }

  function returnToList(id) {
    const url = new URL(window.location.href);
    if (url.pathname !== "/dashboard/inbox" || readDealIdFromSearch(window.location.search) !== id) return;
    url.searchParams.delete(DEAL_THREAD_PARAM);
    window.history.replaceState(null, "", url);
  }

  // Sorting per §38.4 -- Universal Deal Inbox connects to one user account.
  // All conversations flow here with clear internal role tags on each thread.
  const visibleDeals = deals.filter((d) => !isDeleted(d.status));
  const presentLenses = LENS_OPTIONS.filter((opt) =>
    visibleDeals.some((d) => dealLensKey(d) === opt.id)
  );
  const effectiveLens =
    lensFilter !== "all" && presentLenses.some((l) => l.id === lensFilter) ? lensFilter : "all";
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const hasActiveFilter = Boolean(normalizedQuery) || effectiveLens !== "all";
  const matchesFilter = (deal) => {
    if (effectiveLens !== "all" && dealLensKey(deal) !== effectiveLens) return false;
    if (!normalizedQuery) return true;
    const lensLabel = formatDealLensLabel(deal) || "";
    return [
      deal.property_title,
      deal.other_party,
      deal.last_message,
      deal.intentSummary,
      lensLabel,
    ].some((field) => field && String(field).toLowerCase().includes(normalizedQuery));
  };

  const baseActiveDeals = visibleDeals.filter((d) => bucketOf(d) === "active");
  // §38.4: only ACTIVE conversations count as unread. WAITING and CLOSED are
  // status states, not messages -- a badge on them nags about nothing.
  const activeUnread = baseActiveDeals.reduce((n, d) => n + (d.unreadCount || 0), 0);

  const waitingDeals = visibleDeals
    .filter((d) => bucketOf(d) === "waiting" && matchesFilter(d))
    .sort(byDateDesc("created_at"));
  const activeDeals = baseActiveDeals
    .filter(matchesFilter)
    .sort(byDateDesc("last_activity_at"));
  // Oldest first: the one closest to being deleted needs attention most.
  const archivedDeals = visibleDeals
    .filter((d) => bucketOf(d) === "archived" && matchesFilter(d))
    .sort((a, b) => new Date(a.pending_clock_reset_at || 0) - new Date(b.pending_clock_reset_at || 0));
  const declinedDeals = visibleDeals
    .filter((d) => bucketOf(d) === "closed" && matchesFilter(d))
    .sort(byDateDesc("closed_at"));
  const showingHistory = inboxTab === "archived" || inboxTab === "declined";

  const currentList =
    inboxTab === "waiting"
      ? waitingDeals
      : inboxTab === "archived"
      ? archivedDeals
      : inboxTab === "declined"
      ? declinedDeals
      : activeDeals;

  const handleMessagesRead = useCallback((dealId) => {
    setDeals((prev) => prev.map((d) => d.id === dealId && d.unreadCount ? { ...d, unreadCount: 0 } : d));
  }, []);

  const patchDealStatus = async (dealId, status) => {
    if (typeof dealId === "string" && dealId.startsWith("demo-")) {
      return { status, success: true };
    }
    const { token, mockOwnerId } = await resolveAuth();
    const res = await fetch(`/api/deals/${dealId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ status, mockOwnerId }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || "Couldn't update this conversation.");
    }
    return res.json().catch(() => ({}));
  };

  const handleCloseDeal = (dealId, status = "closed") => {
    setDeals((prev) => prev.map((d) => (d.id === dealId ? { ...d, status, closed_at: new Date().toISOString() } : d)));
    returnToList(dealId);
  };

  // WAITING -> ACTIVE. This is the recipient opening the conversation, and is
  // a different act from the contact-reveal handshake below -- the two were
  // previously conflated onto one button, so there was no way to accept a
  // Connect request without also agreeing to publish your phone number.
  const handleAcceptRequest = async (dealId) => {
    try {
      await patchDealStatus(dealId, "accepted");
      setDeals((prev) => prev.map((d) => (d.id === dealId ? { ...d, status: "accepted" } : d)));
      setInboxTab("active");
    } catch (err) {
      setActionError(err.message || "Couldn't accept this request.");
    }
  };

  // §38.3 State 3 -- there was no decline path at all before this. A recipient
  // could only ignore a request and let it rot in the sender's WAITING tab.
  const handleDeclineRequest = async (dealId) => {
    try {
      await patchDealStatus(dealId, "declined");
      setDeals((prev) => prev.map((d) => (d.id === dealId ? { ...d, status: "declined", closed_at: new Date().toISOString() } : d)));
      returnToList(dealId);
    } catch (err) {
      setActionError(err.message || "Couldn't decline this request.");
    }
  };

  // The SENDER taking their own request back (§40.15). This is the release
  // valve that replaced the 72-hour auto-expiry: nothing times out, so the one
  // person who should be able to end an unanswered request is the person who
  // sent it. The recipient can still take as long as they need.
  const handleWithdrawRequest = async (dealId) => {
    if (selectedDeal?.id !== dealId || selectedDeal.status !== "pending") return;
    setActionError(null);
    try {
      if (isOutgoingBrokerPitch(selectedDeal)) {
        if (!await updatePitchStatus(dealId, "withdrawn")) {
          setActionError("Couldn't withdraw this pitch. Check its status and try again.");
          return;
        }
      } else {
        await patchDealStatus(dealId, "withdrawn");
      }
      setDeals((prev) => prev.map((d) => (d.id === dealId ? { ...d, status: "withdrawn", closed_at: new Date().toISOString() } : d)));
      returnToList(dealId);
    } catch (err) {
      setActionError(err.message || "Couldn't withdraw this request.");
    }
  };

  // Pull a request back out of the archive. This is the "extend" — the server
  // resets pending_clock_reset_at, restarting BOTH the 7-day archive and the
  // 30-day deletion clocks from zero (§40.15). The new timestamp comes back
  // from the server rather than being guessed here, so the countdown the user
  // then sees is the one the sweep will actually act on.
  const handleUnarchive = async (dealId) => {
    try {
      if (typeof dealId === "string" && dealId.startsWith("demo-")) {
        setDeals((prev) =>
          prev.map((d) =>
            d.id === dealId
              ? { ...d, archived_at: null, status: "pending" }
              : d,
          ),
        );
        setInboxTab("waiting");
        return;
      }
      const { token, mockOwnerId } = await resolveAuth();
      const res = await fetch(`/api/deals/${dealId}/unarchive`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ mockOwnerId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't reopen this request.");
      setDeals((prev) =>
        prev.map((d) =>
          d.id === dealId
            ? { ...d, archived_at: null, pending_clock_reset_at: data.pending_clock_reset_at }
            : d,
        ),
      );
      setInboxTab("waiting");
    } catch (err) {
      setActionError(err.message || "Couldn't reopen this request.");
    }
  };

  // Contact reveal. ChatBox now calls /api/deals/handshake itself and passes
  // the SERVER's verdict back up; these two only reconcile local state, and
  // never assume success.
  const handleOfferHandshake = (dealId) => {
    setDeals((prev) => prev.map((d) => (d.id === dealId ? { ...d, handshakeState: 'offered' } : d)));
  };

  const handleAcceptHandshake = (dealId) => {
    setDeals((prev) => prev.map((d) => (d.id === dealId ? { ...d, handshakeState: 'linked', contactRevealed: true } : d)));
    loadDeals();
  };

  const handleDealUpdate = useCallback((dealId, updates) => {
    setDeals((prev) => prev.map((d) => (d.id === dealId ? { ...d, ...updates } : d)));
  }, []);
  return (
    <DashboardLayout className={`h-dvh !min-h-0 [&>header]:shrink-0 [&>main]:min-h-0 ${selectedDeal ? "max-md:[&>header]:hidden" : ""}`}>
      <DeckPanel className={styles.panel} leftHref={deckNav.leftHref} rightHref={deckNav.rightHref}>
      {/* Mobile: single-column master/detail — show the list, then swap to the
          chat when a lead is picked (with a Back button). Side-by-side from md up. */}
      {/* dvh, not vh: on mobile Safari/Chrome, 100vh is the height WITHOUT the
          browser chrome, so the composer sat under the address bar and the
          user had to scroll the page to reach Send. */}
      <div className="relative flex h-full flex-col overflow-hidden bg-background md:flex-row">

        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-70"
          style={{ background: "radial-gradient(circle at 12% 8%, rgba(var(--accent-rgb), 0.07), transparent 34%)" }}
        />

        {/* Left Sidebar - Deal List */}
        <div className={`${styles.sidebar} relative z-10 h-full w-full min-h-0 min-w-0 border-r border-surface-variant flex-col bg-background/85 backdrop-blur-xl md:w-[38%] xl:w-[34%] ${selectedDeal ? "hidden md:flex" : "flex"}`}>
          <div className="shrink-0 border-b border-surface-variant p-3 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-baseline gap-2">
                <h1 className="font-headline-editorial text-3xl text-on-surface leading-tight">Inbox</h1>
                {activeUnread > 0 && <p className="text-sm text-gold-accent">{activeUnread} unread</p>}
              </div>
              {presentLenses.length >= 2 && (
                <div className="relative">
                  <select
                    aria-label="Filter conversations by lens"
                    value={effectiveLens}
                    onChange={(event) => setLensFilter(event.target.value)}
                    className="!min-h-11 !appearance-none !rounded-lg !bg-surface !bg-none !py-2 !pl-3 !pr-8 !font-mono !text-xs uppercase tracking-wider text-on-surface"
                  >
                    <option value="all">All roles</option>
                    {presentLenses.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
                  </select>
                  <ChevronDown size={14} aria-hidden="true" className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-gold-accent" />
                </div>
              )}
            </div>
            <WorkspaceCommandBar active="inbox" badges={{ inbox: activeUnread }} mode={deckMode} className="mt-2" />

            <div className="relative mt-3">
              <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-text-secondary" />
              <input
                type="search"
                aria-label="Search conversations"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search conversations"
                className="w-full min-h-11 rounded-lg border border-surface-variant bg-surface !pl-10 !pr-11 !py-2 text-base md:text-sm text-on-surface placeholder:text-text-muted focus:border-gold-accent focus:outline-none transition-colors [&::-webkit-search-cancel-button]:appearance-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-0.5 top-1/2 -translate-y-1/2 min-h-11 min-w-11 inline-flex items-center justify-center rounded-md text-text-secondary hover:text-on-surface transition-colors"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              )}
            </div>

            <div role="group" aria-label="Inbox view" className="grid grid-cols-3 gap-1 mt-3 p-1 bg-surface rounded-lg border border-gold-accent/20">
              {[
                { id: "active", label: "ACTIVE", count: activeDeals.length },
                { id: "waiting", label: "WAITING", count: waitingDeals.length },
                { id: "history", label: "HISTORY", count: archivedDeals.length + declinedDeals.length },
              ].map((tab) => {
                const isActive = tab.id === "history" ? showingHistory : inboxTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setInboxTab(tab.id === "history" ? (showingHistory ? inboxTab : "archived") : tab.id)}
                    className={`min-h-11 min-w-0 rounded-md border px-1 py-1.5 font-mono text-xs transition-colors duration-150 ${
                      isActive
                        ? "bg-gold-accent/20 text-gold-bright border border-gold-accent/50 font-bold"
                        : "text-text-secondary hover:text-on-surface hover:bg-surface-variant/50 border border-transparent"
                    }`}
                  >
                    {tab.label}{!loading && !error && ` (${tab.count})`}
                  </button>
                );
              })}
            </div>
            {showingHistory && (
              <div role="group" aria-label="History filter" className="grid grid-cols-2 gap-2 mt-2">
                {[
                  { id: "archived", label: "Archived", count: archivedDeals.length },
                  { id: "declined", label: "Closed", count: declinedDeals.length },
                ].map(({ id, label, count }) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={inboxTab === id}
                    onClick={() => setInboxTab(id)}
                    className={`min-h-11 rounded-md border px-2 font-mono text-xs uppercase ${inboxTab === id ? "border-gold-accent/50 text-gold-bright" : "border-surface-variant text-text-secondary"}`}
                  >
                    {label}{!loading && !error && ` (${count})`}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className={`${styles.results} flex-1 overflow-y-auto`}>
            {actionError && (
              <div role="alert" className="flex items-center justify-between gap-2 border-b border-error/40 bg-error/10 px-4 py-2 text-xs text-error">
                <span>{actionError}</span>
                <button type="button" onClick={() => setActionError(null)} className="min-h-11 shrink-0 font-mono uppercase tracking-wider text-on-surface hover:text-gold-accent">
                  Dismiss
                </button>
              </div>
            )}
            {unavailable && (
              <div role="status" className="border-b border-surface-variant px-4 py-2 text-sm text-text-secondary">
                This conversation is unavailable.
                <button type="button" onClick={() => returnToList(requestedId)} className="ml-2 min-h-11 font-mono text-xs uppercase tracking-wider text-gold-accent">
                  Dismiss
                </button>
              </div>
            )}
            {loading ? (
              <div className="p-4 space-y-3" aria-busy="true" aria-label="Loading conversations">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} aria-hidden="true" className="p-4 rounded-lg border border-surface-variant/50 bg-surface/40 animate-pulse space-y-2.5">
                    <div className="flex items-center justify-between">
                      <div className="h-3.5 w-28 rounded bg-surface-variant/60" />
                      <div className="h-3 w-12 rounded bg-gold-accent/20" />
                    </div>
                    <div className="h-3 w-3/4 rounded bg-surface-variant/40" />
                  </div>
                ))}
              </div>
            ) : error && currentList.length === 0 ? (
              <div className="p-6 text-sm">
                <p role="alert" className="text-text-primary">{error}</p>
                <button type="button" onClick={loadDeals} className="min-h-11 font-mono text-xs uppercase tracking-wider text-gold-accent hover:text-gold-bright">
                  Retry inbox
                </button>
              </div>
            ) : currentList.length === 0 ? (
              <div className="p-6 text-text-secondary text-xs font-mono uppercase tracking-wider space-y-3">
                {hasActiveFilter ? (
                  <>
                    <p>No conversations match your current filter.</p>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery("");
                        setLensFilter("all");
                      }}
                      className="min-h-11 rounded-md border border-gold-accent/40 bg-gold-accent/10 px-4 py-2 font-mono text-xs uppercase tracking-wider text-gold-accent hover:bg-gold-accent/20 transition-colors"
                    >
                      Clear filters
                    </button>
                  </>
                ) : inboxTab === "waiting" ? (
                  "No pending Connect requests."
                ) : inboxTab === "archived" ? (
                  "Nothing archived. Requests move here after 7 days unanswered; they stay acceptable."
                ) : inboxTab === "declined" ? (
                  "Nothing closed yet."
                ) : (
                  "No active conversations."
                )}
              </div>
            ) : (
              currentList.map((deal) => (
                <div
                  key={deal.id}
                  className={`relative min-h-20 cursor-pointer border-b border-surface-variant p-4 focus-within:ring-1 focus-within:ring-inset focus-within:ring-gold-accent ${reduceMotion ? "" : "transition-all duration-300 ease-out"} ${selectedDealId === deal.id ? 'border-l-2 border-l-gold-accent bg-surface-variant/80' : 'border-l-2 border-l-transparent hover:bg-surface-variant/40 active:bg-surface-variant/60'}`}
                >
                  <div className="flex justify-between items-start mb-1 gap-2">
                    {/* A-096: h2, not h3 — the page outline is H1 Inbox, and
                        the empty-state heading is already h2. Level only;
                        styling untouched. */}
                    <h2 className="font-working-title text-sm text-on-surface truncate pr-2">
                      <button
                        type="button"
                        aria-current={selectedDealId === deal.id ? "true" : undefined}
                        aria-label={`${deal.property_title}, ${deal.other_party}${deal.unreadCount && bucketOf(deal) === "active" ? `, ${deal.unreadCount} unread` : ""}`}
                        className="block max-w-full truncate text-left after:absolute after:inset-0 focus:outline-none"
                        onClick={(event) => {
                          selectedRow.current = event.currentTarget;
                          openConversation(deal.id);
                        }}
                      >
                        {deal.property_title}
                      </button>
                    </h2>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {/* Unread pips only in ACTIVE (§38.4). A pulsing badge on
                          a declined thread is a notification for nothing. */}
                      {deal.unreadCount > 0 && bucketOf(deal) === "active" && (
                        <span
                          className="min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--accent-fill)] text-[var(--on-accent)] text-[12px] font-bold font-mono flex items-center justify-center"
                        >
                          {deal.unreadCount}
                        </span>
                      )}
                      {bucketOf(deal) === "archived" ? (
                        <span className="px-2 py-0.5 rounded bg-surface-variant/60 text-text-secondary border border-surface-variant text-[12px] font-mono uppercase tracking-wider whitespace-nowrap">
                          Archived
                        </span>
                      ) : bucketOf(deal) === "waiting" ? (
                        <span className="px-2 py-0.5 rounded bg-gold-accent/20 text-gold-bright border border-gold-accent/40 text-[12px] font-mono uppercase tracking-wider whitespace-nowrap">
                          Pending
                        </span>
                      ) : bucketOf(deal) === "closed" ? (
                        // Was one flat "Closed" for everything. A reported
                        // conversation is a Trust & Safety matter and a
                        // declined one is a rejection -- burying both under the
                        // same grey pill hides which is which.
                        <span className={`px-2 py-0.5 rounded text-[12px] font-mono uppercase tracking-wider whitespace-nowrap ${
                          deal.status === "reported"
                            ? "bg-error/20 text-error border border-error/40"
                            : "bg-surface-variant text-text-secondary"
                        }`}>
                          {deal.status === "reported" ? "Reported"
                            : deal.status === "declined" ? "Declined"
                            : deal.status === "withdrawn" ? "Withdrawn"
                            : deal.status === "expired" ? "Expired"
                            : "Closed"}
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded bg-success/10 text-success border border-success/30 text-[12px] font-mono uppercase tracking-wider whitespace-nowrap">
                          Active
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 mb-1 min-w-0">
                    {formatDealLensLabel(deal) && (
                      <span className="px-1.5 py-0.5 rounded bg-surface-alt border border-gold-accent/40 font-mono text-[12px] uppercase tracking-wider text-gold-accent font-semibold shrink-0">
                        {formatDealLensLabel(deal)}
                      </span>
                    )}
                    {deal.open_gate_inbound && (
                      <span className="px-1.5 py-0.5 rounded bg-gold-accent/15 border border-gold-accent/40 font-mono text-[12px] uppercase tracking-wider text-gold-bright shrink-0">
                        OPEN GATE
                      </span>
                    )}
                    <p className="text-xs text-text-primary truncate">{deal.other_party}</p>
                  </div>
                  {deal.intentSummary && (
                    <p className="text-xs text-gold-accent/90 font-medium truncate mb-0.5">
                      {deal.intentSummary}
                    </p>
                  )}
                  <p className="text-xs text-text-secondary truncate">{deal.last_message}</p>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right Content - ChatBox */}
        <div className={`relative z-10 h-full w-full min-h-0 flex-col bg-background/70 md:w-[62%] xl:w-[66%] ${selectedDeal ? "flex" : "hidden md:flex"}`}>
          {selectedDeal && <h1 className="sr-only md:hidden">Inbox</h1>}
          {selectedDeal ? (
            <ChatBox
              key={selectedDeal.id}
              deal={selectedDeal}
              backButton={
                <button
                  ref={backToLeads}
                  type="button"
                  aria-label="Back to leads"
                  onClick={() => returnToList(selectedDeal.id)}
                  className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-gold-accent hover:bg-surface-variant md:hidden"
                >
                  <ArrowLeft size={21} aria-hidden="true" />
                </button>
              }
              onMessagesRead={handleMessagesRead}
              onCloseDeal={handleCloseDeal}
              onDealUpdate={handleDealUpdate}
              onOfferHandshake={() => handleOfferHandshake(selectedDeal.id)}
              onAcceptHandshake={() => handleAcceptHandshake(selectedDeal.id)}
              onAcceptRequest={handleAcceptRequest}
              onDeclineRequest={handleDeclineRequest}
              onWithdrawRequest={handleWithdrawRequest}
              onUnarchive={handleUnarchive}
            />
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
              <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full border border-gold-accent/20 bg-surface/70 text-gold-accent shadow-[0_0_28px_rgba(var(--accent-rgb),0.08)]">
                <MessageSquareText size={26} strokeWidth={1.5} aria-hidden="true" />
              </div>
              <span className="font-mono text-[12px] uppercase tracking-[0.12em] text-gold-accent">Private deal room</span>
              <h2 className="font-headline-editorial text-2xl text-on-surface mb-2">Select a conversation</h2>
              <p className="text-sm text-text-secondary max-w-sm">
                Choose a lead from the sidebar to continue the negotiation or schedule a viewing.
              </p>
            </div>
          )}
        </div>

      </div>
      </DeckPanel>
    </DashboardLayout>
  );
}

export default function InboxPage() {
  return (
    <DashboardProvider>
      <VerifiedWorkspaceBoundary>
        <Suspense fallback={<p role="status">Loading inbox…</p>}>
          <InboxInner />
        </Suspense>
      </VerifiedWorkspaceBoundary>
    </DashboardProvider>
  );
}
