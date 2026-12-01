"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { bucketOfDeal, isDeletedDeal } from "@/lib/deals/dealStatus";
import { loadDeals as fetchSharedDeals } from "@/lib/deals/dealsClient";
import { readDealIdFromSearch } from "@/lib/deals/dealThreadLink";
import DashboardLayout from "@/components/dashboard/DashboardLayout";
import DeckPanel from "@/components/dashboard/DeckPanel";
import { deckNeighbors, isPipelineRole } from "@/lib/workspaceDeck";
import ChatBox from "@/components/dashboard/ChatBox";
import WorkspaceCommandBar from "@/components/dashboard/WorkspaceCommandBar";
import { getSession, getUser } from "@/lib/authClient";
import { readDevelopmentMockUser } from "@/lib/developmentMock";
import VerifiedWorkspaceBoundary from "@/components/auth/VerifiedWorkspaceBoundary";
import { DashboardProvider, useDashboard } from "@/context/DashboardContext";
import { MessageSquareText, ArrowLeft } from "lucide-react";
import Link from "next/link";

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
  return {
    id: d.id,
    property_title: d.propertyTitle || d.property_title || "Untitled Property",
    propertySlug: d.propertySlug || d.property_slug || null,
    propertyPrice: d.propertyPrice ?? d.property_price ?? null,
    status: d.status,
    other_party: d.otherParty || d.other_party || "Verified User",
    // Role label only -- this is what a recipient sees instead of a name while
    // the request is still pending (§38.3: intent and tier, not identity).
    otherPartyRole: d.otherPartyRole || d.other_party_role || null,
    otherPartyId: d.otherPartyId ?? d.other_party_id ?? null,
    identityRevealed: d.identityRevealed === true,
    otherPartyTrust: d.otherPartyTrust ?? d.other_party_trust ?? null,
    last_message: d.lastMessage || d.last_message || d.pitch_message || "",
    pitch_message: d.pitch_message || d.pitchMessage || "",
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

function InboxInner() {
  const reduceMotion = useReducedMotion();
  const { currentUser } = useDashboard();
  // A-205 Workspace Deck: the Inbox sits right of Workspace for every role;
  // pipeline roles additionally reach Calendar one swipe further left.
  const deckNav = deckNeighbors("inbox", isPipelineRole(currentUser?.active_roles) ? "owner" : "buyer");
  const [deals, setDeals] = useState([]);
  const [selectedDealId, setSelectedDealId] = useState(null);
  const [inboxTab, setInboxTab] = useState("active");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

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
      setDeals(SHOW_DEMO_DEALS ? DEMO_DEALS : []);
      if (!SHOW_DEMO_DEALS) setError("Couldn't load your conversations. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDeals();
  }, [loadDeals]);

  // A-111: honour ?dealId= so a card elsewhere in the product can open its
  // own thread. Read once, after the deals arrive -- the id has to be matched
  // against a real deal before it can select anything, and the tab has to
  // follow the deal's bucket or a waiting request deep-links into a list it is
  // not in and reads as missing.
  //
  // `location.search` rather than useSearchParams: this page is one client
  // tree with no Suspense boundary of its own, and useSearchParams would opt
  // the route into a boundary requirement to read a parameter that is only
  // ever needed after an async fetch has already resolved.
  const deepLinkApplied = useRef(false);
  useEffect(() => {
    if (deepLinkApplied.current || loading || deals.length === 0) return;
    const requested = readDealIdFromSearch(window.location.search);
    if (!requested) {
      deepLinkApplied.current = true;
      return;
    }
    const match = deals.find((d) => d.id === requested);
    if (!match || isDeleted(match.status)) {
      deepLinkApplied.current = true;
      return;
    }
    deepLinkApplied.current = true;
    setInboxTab(tabForBucket(bucketOf(match)));
    setSelectedDealId(match.id);
    if (match.unreadCount > 0) {
      setDeals((prev) => prev.map((d) => (d.id === match.id ? { ...d, unreadCount: 0 } : d)));
    }
  }, [deals, loading]);

  // Sorting per §38.4 -- Universal Deal Inbox connects to one user account.
  // All conversations flow here with clear internal role tags on each thread.
  const visibleDeals = deals.filter((d) => !isDeleted(d.status));
  const waitingDeals = visibleDeals.filter((d) => bucketOf(d) === "waiting").sort(byDateDesc("created_at"));
  const activeDeals = visibleDeals.filter((d) => bucketOf(d) === "active").sort(byDateDesc("last_activity_at"));
  // Oldest first: the one closest to being deleted needs attention most.
  const archivedDeals = visibleDeals
    .filter((d) => bucketOf(d) === "archived")
    .sort((a, b) => new Date(a.pending_clock_reset_at || 0) - new Date(b.pending_clock_reset_at || 0));
  const declinedDeals = visibleDeals.filter((d) => bucketOf(d) === "closed").sort(byDateDesc("closed_at"));
  const showingHistory = inboxTab === "archived" || inboxTab === "declined";

  // §38.4: only ACTIVE conversations count as unread. WAITING and CLOSED are
  // status states, not messages -- a badge on them nags about nothing.
  const activeUnread = activeDeals.reduce((n, d) => n + (d.unreadCount || 0), 0);

  const currentList =
    inboxTab === "waiting"
      ? waitingDeals
      : inboxTab === "archived"
      ? archivedDeals
      : inboxTab === "declined"
      ? declinedDeals
      : activeDeals;

  const selectedDeal = deals.find((d) => d.id === selectedDealId) || null;

  const handleSelectDeal = (deal) => {
    setSelectedDealId(deal.id);
    if (deal.unreadCount > 0) {
      setDeals((prev) => prev.map((d) => (d.id === deal.id ? { ...d, unreadCount: 0 } : d)));
    }
  };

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
    setSelectedDealId(null);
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
      setError(err.message);
      setTimeout(() => setError(null), 5000);
    }
  };

  // §38.3 State 3 -- there was no decline path at all before this. A recipient
  // could only ignore a request and let it rot in the sender's WAITING tab.
  const handleDeclineRequest = async (dealId) => {
    try {
      await patchDealStatus(dealId, "declined");
      setDeals((prev) => prev.map((d) => (d.id === dealId ? { ...d, status: "declined", closed_at: new Date().toISOString() } : d)));
      setSelectedDealId(null);
    } catch (err) {
      setError(err.message);
      setTimeout(() => setError(null), 5000);
    }
  };

  // The SENDER taking their own request back (§40.15). This is the release
  // valve that replaced the 72-hour auto-expiry: nothing times out, so the one
  // person who should be able to end an unanswered request is the person who
  // sent it. The recipient can still take as long as they need.
  const handleWithdrawRequest = async (dealId) => {
    try {
      await patchDealStatus(dealId, "withdrawn");
      setDeals((prev) => prev.map((d) => (d.id === dealId ? { ...d, status: "withdrawn", closed_at: new Date().toISOString() } : d)));
      setSelectedDealId(null);
    } catch (err) {
      setError(err.message);
      setTimeout(() => setError(null), 5000);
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
      setError(err.message);
      setTimeout(() => setError(null), 5000);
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
  };
  return (
    <DashboardLayout className="pb-0 md:pb-0">
      <DeckPanel leftHref={deckNav.leftHref} rightHref={deckNav.rightHref}>
      {/* Mobile: single-column master/detail — show the list, then swap to the
          chat when a lead is picked (with a Back button). Side-by-side from md up. */}
      {/* dvh, not vh: on mobile Safari/Chrome, 100vh is the height WITHOUT the
          browser chrome, so the composer sat under the address bar and the
          user had to scroll the page to reach Send. */}
      <div className="relative flex h-[calc(100dvh-64px)] flex-col overflow-hidden bg-background md:h-[calc(100vh-64px)] md:flex-row">

        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-70"
          style={{ background: "radial-gradient(circle at 12% 8%, rgba(var(--accent-rgb), 0.07), transparent 34%)" }}
        />

        {/* Left Sidebar - Deal List */}
        <div className={`relative z-10 w-full min-h-0 border-r border-surface-variant flex-col bg-background/85 backdrop-blur-xl md:w-[38%] xl:w-[34%] ${selectedDeal ? "hidden md:flex" : "flex"}`}>
          <div className="shrink-0 border-b border-surface-variant p-4 sm:p-5">
            <div className="flex items-center gap-3.5 mb-2">
              <Link
                href="/dashboard"
                className="min-h-11 min-w-11 inline-flex items-center justify-center p-2 border border-surface-variant rounded-full text-text-secondary hover:text-on-surface hover:border-gold-accent/50 transition shrink-0"
                title="Back to Workspace"
                aria-label="Back to Workspace"
              >
                <ArrowLeft size={20} />
              </Link>
              <div>
                <h1 className="font-headline-editorial text-3xl text-on-surface leading-tight">Inbox</h1>
                {activeUnread > 0 && <p className="text-sm text-gold-accent">{activeUnread} unread</p>}
              </div>
            </div>
            <WorkspaceCommandBar active="inbox" badges={{ inbox: activeUnread }} mode={isPipelineRole(currentUser?.active_roles) ? "owner" : "buyer"} className="mt-4" />

            <div role="group" aria-label="Inbox view" className="grid grid-cols-3 gap-1 mt-4 p-1 bg-surface rounded-lg border border-gold-accent/20">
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
                    {tab.label} ({tab.count})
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
                    {label} ({count})
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto">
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
              <div className="p-6 text-error text-sm">{error}</div>
            ) : currentList.length === 0 ? (
              <div className="p-6 text-text-secondary text-xs font-mono uppercase tracking-wider">
                {inboxTab === "waiting"
                  ? "No pending Connect requests."
                  : inboxTab === "archived"
                  ? "Nothing archived. Requests move here after 7 days unanswered; they stay acceptable."
                  : inboxTab === "declined"
                  ? "Nothing closed yet."
                  : "No active conversations."}
              </div>
            ) : (
              currentList.map((deal, index) => (
                <motion.div
                  key={deal.id}
                  initial={reduceMotion ? false : { opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: reduceMotion ? 0 : 0.3, delay: reduceMotion ? 0 : index * 0.05 }}
                  onClick={() => handleSelectDeal(deal)}
                  className={`min-h-20 cursor-pointer border-b border-surface-variant p-4 transition-all duration-300 ease-out ${selectedDealId === deal.id ? 'border-l-2 border-l-gold-accent bg-surface-variant/80' : 'border-l-2 border-l-transparent hover:bg-surface-variant/40 active:bg-surface-variant/60'}`}
                >
                  <div className="flex justify-between items-start mb-1 gap-2">
                    {/* A-096: h2, not h3 — the page outline is H1 Inbox, and
                        the empty-state heading is already h2. Level only;
                        styling untouched. */}
                    <h2 className="font-working-title text-sm text-on-surface truncate pr-2">
                      {deal.property_title}
                    </h2>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {/* Unread pips only in ACTIVE (§38.4). A pulsing badge on
                          a declined thread is a notification for nothing. */}
                      {deal.unreadCount > 0 && bucketOf(deal) === "active" && (
                        <motion.span 
                          className="min-w-[18px] h-[18px] px-1 rounded-full bg-gold-accent text-background text-[12px] font-bold font-mono flex items-center justify-center"
                          animate={reduceMotion ? undefined : { opacity: [0.75, 1, 0.75], scale: [1, 1.06, 1] }}
                          transition={reduceMotion ? undefined : { repeat: Infinity, duration: 2.4, ease: "easeInOut" }}
                        >
                          {deal.unreadCount}
                        </motion.span>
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
                </motion.div>
              ))
            )}
          </div>
        </div>

        {/* Right Content - ChatBox */}
        <div className={`relative z-10 w-full min-h-0 flex-col bg-background/70 md:w-[62%] xl:w-[66%] ${selectedDeal ? "flex" : "hidden md:flex"}`}>
          {selectedDeal && (
            <div className="md:hidden flex items-center justify-between border-b border-surface-variant px-4 py-1 bg-surface/40 shrink-0">
              <button
                onClick={() => setSelectedDealId(null)}
                className="flex items-center gap-2 text-sm font-working-title text-gold-accent min-h-11 py-2 text-left"
              >
                ← Back to leads
              </button>
              <Link
                href="/dashboard"
                className="flex items-center gap-1.5 font-mono text-[12px] uppercase tracking-wider text-text-secondary hover:text-gold-accent min-h-11 py-2 px-2"
                title="Back to Workspace"
              >
                <ArrowLeft size={14} className="text-gold-accent" />
                <span>Workspace</span>
              </Link>
            </div>
          )}
          {selectedDeal ? (
            <ChatBox
              key={selectedDeal.id}
              deal={selectedDeal}
              onCloseDeal={handleCloseDeal}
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
        <InboxInner />
      </VerifiedWorkspaceBoundary>
    </DashboardProvider>
  );
}
