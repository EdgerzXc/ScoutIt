 

"use client";

import { createContext, useContext, useState, useEffect, useCallback, useRef, useMemo } from "react";
import { supabase } from "../lib/supabaseClient";
import { loadDeals } from "../lib/deals/dealsClient";
import { onAuthStateChange, getSession, getUser, signInWithPassword } from "../lib/authClient";
import { Bookmark } from "lucide-react";
import {
  getBalance,
  getUniversalWalletOverview,
  getWallet,
  initWalletIfEmpty,
  resolveConnectRole,
  resolveWalletRoleForMode,
  spendConnects,
} from "../lib/connectsWallet";
import { getHeldRoles, getPersistedWorkspaceRole } from "../lib/dashboardModes";
import { syncAuthenticatedUserCache, getCurrentTier as getEntitlementTier } from "../lib/entitlements";
import ListerDeclarationModal from "../components/dashboard/ListerDeclarationModal";
import QuotaSwapModal from "../components/dashboard/QuotaSwapModal";
import { isOnboardingComplete } from "../lib/onboardingProfile";
import { readDevelopmentMockUser } from "../lib/developmentMock";
import { trackEvent, GA_EVENTS } from "../lib/analytics";
import { stripAllTags } from '../lib/sanitize';
import { ownerEditFailureMessage } from "../lib/ownerEditFeedback";
import { createPropertyEditCoalescer } from "../lib/propertyEditCoalescer";
import { assessGeocode } from "../lib/geocodeConfidence";
import { catalogueInRadius, completenessScoreOf, mapCatalogueListing } from "@/lib/dashboardListings";
import { sanitizeError } from "../lib/sanitizeError";

import { ListingsContext, useListings } from "./ListingsContext";
import { DealsContext, useDeals } from "./DealsContext";
import { WalletContext, useWallet } from "./WalletContext";
import { NotificationsContext, NotificationsProvider, useNotifications } from "./NotificationsContext";
import { UserContext, useUser } from "./UserContext";

export { useListings, ListingsContext, DEFAULT_LISTINGS_VALUE } from "./ListingsContext";
export { useDeals, DealsContext, DEFAULT_DEALS_VALUE } from "./DealsContext";
export { useWallet, WalletContext, DEFAULT_WALLET_VALUE } from "./WalletContext";
export { useNotifications, NotificationsContext, DEFAULT_NOTIFICATIONS_VALUE } from "./NotificationsContext";
export { useUser, UserContext, DEFAULT_USER_VALUE } from "./UserContext";

const DashboardContext = createContext();

// Default Center: Makati CBD
const DEFAULT_MAP_CENTER = [121.0215, 14.5547]; 

export const DEFAULT_CONTEXT_VALUE = {
  listings: [],
  catalogue: [],
  intel: [],
  pitches: [],
  notifications: [],
  connects: 1,
  walletBreakdown: null,
  currentUser: null,
  getCurrentTier: () => "starry",
  toasts: [],
  savedIds: [],
  identityResolved: false,
  isLoading: false,
  isInventoryLoading: false,
  inventoryError: false,
  inventoryStats: null,
  publicationHold: null,
  isRecoveringHold: false,
  publicationRecoveryMessage: null,
  refetchInventory: () => {},
  refreshPublicationHold: async () => null,
  recoverPublicationHold: async () => ({ ok: false }),
  clearPublicationRecoveryMessage: () => {},
  searchByRadius: async () => {},
  DEFAULT_MAP_CENTER,
  authedFetch: async () => ({ ok: false, status: 401, json: async () => ({}) }),
  addToast: () => {},
  toggleSave: () => {},
  raiseQuest: async () => false,
  updateListing: async () => false,
  closeListing: async () => {},
  permanentlyRemoveListing: async () => false,
  publishListing: async () => false,
  addListing: async () => {},
  bulkAddListings: async () => ({ error: "Your dashboard is still loading. Try again." }),
  addConciergeListing: async () => {},
  sendPitch: async () => false,
  inviteBroker: async () => false,
  updatePitchStatus: async () => false,
  markNotificationsRead: async () => {},
  clearAllNotifications: async () => {},
  addNotification: async () => {},
  setNotifications: () => {},
};

export function useDashboard() {
  const context = useContext(DashboardContext);
  return context || DEFAULT_CONTEXT_VALUE;
}

// An auth call that never settles must not become a permanent spinner. This
// resolves to a signed-out shape instead, so the UI can move on and offer
// sign-in. Generous on purpose: this is a deadlock guard, not a latency budget.
const AUTH_RESOLVE_TIMEOUT_MS = 15000;

function withAuthTimeout(promise, ms = AUTH_RESOLVE_TIMEOUT_MS) {
  return Promise.race([
    promise,
    new Promise((resolve) =>
      setTimeout(() => {
        console.warn("Auth check did not settle in time; treating as signed out.");
        resolve({ data: { user: null }, error: new Error("auth-timeout") });
      }, ms)
    ),
  ]);
}

// Helper to map DB row to UI model
const mapSupabaseProperties = (propertiesData) => {
  return propertiesData.map(p => ({
    id: p.id,
    // Published listings sync to Airtable keyed by slug, and the public
    // /property/[id] page ONLY ever resolves against the Airtable feed —
    // it never queries Supabase at all. Every link built from `.id` (the
    // Supabase UUID) instead of `.slug` was a link to a page that loads
    // forever, including the owner's own "View Public File" button.
    slug: p.slug || null,
    type: p.type,
    title: p.title,
    desc: p.description || '',
    loc: p.location,
    location: p.location,
    hasMedia: !!p.media_link,
    mediaLink: p.media_link || null,
    price: p.price ?? null,
    tag: 'LIVE',
    tagClass: 'bg-gold-accent/20 text-gold-accent',
    time: p.created_at ? new Date(p.created_at).toLocaleDateString() : 'Just now',
    ownerId: p.owner_id || null,
    spaceCategory: p.space_category || p.type,
    details: p.details || {},
    pipelineStatus: p.pipeline_status || 'pending',
    lifecycleState: p.lifecycle_state || null,
    canonicalSlug: p.canonical_slug || p.slug || null,
    quietlyOpenToOffers: p.quietly_open_to_offers === true,
    completenessScore: completenessScoreOf(p),
    verified: !!p.verified,
    updatedAt: p.updated_at || p.updatedAt || null,
    coordinates: p.coordinates || null,
    signals: {
      accountAge: null,
    }
  }));
};

function DashboardCompositeBridge({
  userValue,
  walletValue,
  listingsValue,
  dealsValue,
  declarationPrompt,
  quotaSwapPrompt,
  onDeclarationSubmit,
  onDeclarationCancel,
  onQuotaSwapSubmit,
  onQuotaSwapCancel,
  children,
}) {
  const notificationsValue = useNotifications();
  const compositeValue = useMemo(() => ({
    ...userValue,
    ...walletValue,
    ...listingsValue,
    ...dealsValue,
    ...notificationsValue,
  }), [userValue, walletValue, listingsValue, dealsValue, notificationsValue]);

  return (
    <DashboardContext.Provider value={compositeValue}>
      {children}
      {/* Rendered at provider level so every publish path is gated, not just
          OwnerMode's. See the askForDeclaration comment above. */}
      <ListerDeclarationModal
        open={Boolean(declarationPrompt)}
        listingTitle={declarationPrompt?.listingTitle}
        busy={declarationPrompt?.busy === true}
        error={declarationPrompt?.error || null}
        onSubmit={onDeclarationSubmit}
        onCancel={onDeclarationCancel}
      />
      {/* Active listing cap & swap modal (A-271) */}
      <QuotaSwapModal
        open={Boolean(quotaSwapPrompt)}
        listingTitle={quotaSwapPrompt?.listingTitle}
        tier={quotaSwapPrompt?.tier}
        limit={quotaSwapPrompt?.limit}
        currentActiveCount={quotaSwapPrompt?.currentActiveCount}
        liveProperties={quotaSwapPrompt?.liveProperties || []}
        busy={quotaSwapPrompt?.busy === true}
        error={quotaSwapPrompt?.error || null}
        onSwap={onQuotaSwapSubmit}
        onCancel={onQuotaSwapCancel}
      />
    </DashboardContext.Provider>
  );
}

export function DashboardProvider({ children }) {
  const [currentUser, setCurrentUser] = useState(null);
  const ownerId = currentUser?.id;
  const [privateListings, setPrivateListings] = useState([]);
  const [publicCatalogue, setCatalogue] = useState([]);
  const [intel, setIntel] = useState([]);
  const [radarRadius, setRadarRadius] = useState(null);
  const catalogue = useMemo(() => radarRadius ? catalogueInRadius(publicCatalogue, radarRadius) : publicCatalogue, [publicCatalogue, radarRadius]);
  const listings = useMemo(() => [
    ...catalogue,
    ...privateListings.filter((listing) => listing.ownerId === ownerId),
  ], [catalogue, privateListings, ownerId]);
  const [pitches, setPitches] = useState([]);
  const [connects, setConnects] = useState(1);
  const [walletBreakdown, setWalletBreakdown] = useState(null);
  const [savedIds, setSavedIds] = useState([]);
  const [accountSaves, setAccountSaves] = useState(null);
  const [identityResolved, setIdentityResolved] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [inventorySnapshot, setInventorySnapshot] = useState(null);
  const currentInventory = inventorySnapshot?.ownerId === ownerId ? inventorySnapshot : null;
  const isInventoryLoading = Boolean(ownerId) && (!currentInventory || currentInventory.status === "loading");
  const inventoryError = currentInventory?.status === "error";
  const inventoryStats = currentInventory?.stats ?? null;
  const notificationsApiRef = useRef(null);
  // Which identity the provider has already resolved. Auth events that do not
  // change it are ignored, which is what stops the re-verification loop.
  const resolvedUserIdRef = useRef(null);
  const readInventoryRef = useRef(null);
  const publishingIdsRef = useRef(new Set());
  const closingIdsRef = useRef(new Set());
  const latestUpdatedAtRef = useRef(new Map());
  const editCoalescerRef = useRef(null);
  const commitListingUpdateRef = useRef(null);

  useEffect(() => {
    const map = latestUpdatedAtRef.current;
    for (const listing of privateListings) {
      if (listing?.id && listing.updatedAt) {
        map.set(listing.id, listing.updatedAt);
      }
    }
  }, [privateListings]);

  useEffect(() => {
    editCoalescerRef.current = createPropertyEditCoalescer({
      delayMs: 350,
      commit: (listingId, patch, meta) =>
        commitListingUpdateRef.current
          ? commitListingUpdateRef.current(listingId, patch, { ...meta, returnReceipt: true })
          : Promise.resolve({ ok: false }),
    });
    return () => {
      editCoalescerRef.current?.dispose();
      editCoalescerRef.current = null;
    };
  }, []);
  // Open lister-declaration prompt (§50 · W2). null = closed. Holds the
  // promise resolver so publishListing can await the user's answer.
  const [declarationPrompt, setDeclarationPrompt] = useState(null);
  // Open quota-swap prompt for owners at active listing limit (A-271).
  const [quotaSwapPrompt, setQuotaSwapPrompt] = useState(null);
  const [publicationHold, setPublicationHold] = useState(null);
  const [isRecoveringHold, setIsRecoveringHold] = useState(false);
  const [publicationRecoveryMessage, setPublicationRecoveryMessage] = useState(null);

  // ── Notifications (persisted — Track 1, PLAN_STAFF_ENTERPRISE_ANALYTICS_NOTIFICATIONS.md) ──
  // Stable reference (no reactive closures — reads session/localStorage fresh
  // on each call) so consumers can safely list it in their own hook deps.
  const authedFetch = useCallback(async (url, options = {}, expectedUserId = null) => {
    const { data: { session } } = await getSession();
    const token = session?.access_token;
    const mockUser = !token && typeof window !== "undefined"
      ? readDevelopmentMockUser(localStorage, {
          nodeEnv: process.env.NODE_ENV,
          hostname: window.location.hostname,
        })
      : null;
    if (expectedUserId && (token ? session.user?.id : mockUser?.id) !== expectedUserId) {
      throw new Error("Account changed");
    }
    const mockUserId = mockUser?.id || "";
    return fetch(url, {
      ...options,
      headers: {
        ...(options.headers || {}),
        "Authorization": token ? `Bearer ${token}` : "",
        ...(mockUserId ? { "x-mock-user-id": mockUserId } : {})
      },
    });
  }, []);

  const buildLocalWalletBreakdown = useCallback((targetRole, userObj) => {
    const heldRoles = getHeldRoles(userObj);
    const tier = String(userObj?.subscription_tier || userObj?.tier || "starry").toLowerCase();
    const normalizedTarget = String(targetRole || "").trim().toLowerCase();
    const providerType = userObj?.provider_type || userObj?.providerType;

    if (normalizedTarget === "all") {
      const overview = getUniversalWalletOverview(heldRoles, tier);
      return {
        balance: overview.universalTotal,
        granted: overview.totalGranted,
        purchased: overview.purchased,
        reward: overview.earned,
        grantedMonth: overview.roleBuckets?.[0]?.grantedMonth || new Date().toISOString().slice(0, 7),
        role: resolveWalletRoleForMode("all", providerType, heldRoles),
        tier,
        source: "local",
      };
    }

    const mappedRole = resolveWalletRoleForMode(normalizedTarget, providerType, heldRoles);
    const roleKey = resolveConnectRole(mappedRole, "seeker") || "seeker";
    initWalletIfEmpty(roleKey, tier);
    const localWallet = getWallet(roleKey, tier);
    return {
      balance: (localWallet.granted || 0) + (localWallet.purchased || 0) + (localWallet.earned || 0),
      granted: localWallet.granted || 0,
      purchased: localWallet.purchased || 0,
      reward: localWallet.earned || 0,
      grantedMonth: localWallet.grantedMonth || new Date().toISOString().slice(0, 7),
      role: roleKey,
      tier,
      source: "local",
    };
  }, []);

  const syncServerWalletForRole = useCallback(async (targetRole, userObj) => {
    const localState = buildLocalWalletBreakdown(targetRole, userObj);
    setConnects(localState.balance);
    setWalletBreakdown(localState);

    const normalizedTarget = String(targetRole || "").trim().toLowerCase();
    const queryRole = normalizedTarget === "all" ? "all" : localState.role;
    try {
      const res = await authedFetch(`/api/wallet?role=${encodeURIComponent(queryRole)}`);
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (data && typeof data.balance === "number") {
        setConnects(data.balance);
        setWalletBreakdown({
          balance: data.balance,
          granted: typeof data.granted === "number" ? data.granted : 0,
          purchased: typeof data.purchased === "number" ? data.purchased : 0,
          reward: typeof data.reward === "number" ? data.reward : 0,
          grantedMonth: data.grantedMonth || localState.grantedMonth,
          role: data.role || localState.role,
          tier: data.tier || localState.tier,
          source: data.source || "server",
        });
      }
    } catch {}
  }, [authedFetch, buildLocalWalletBreakdown]);

  const applyConnectsSpendBalance = useCallback((nextBalance, role, tier) => {
    setConnects(nextBalance);
    setWalletBreakdown((prev) => {
      const localWallet = getWallet(role, tier);
      if (!prev) {
        return {
          balance: nextBalance,
          granted: localWallet.granted || 0,
          purchased: localWallet.purchased || 0,
          reward: localWallet.earned || 0,
          grantedMonth: localWallet.grantedMonth || new Date().toISOString().slice(0, 7),
          role,
          tier,
          source: "server",
        };
      }
      const delta = Math.max(0, (prev.balance ?? 0) - nextBalance);
      let rem = delta;
      const spentGranted = Math.min(prev.granted ?? 0, rem);
      rem -= spentGranted;
      const spentPurchased = Math.min(prev.purchased ?? 0, rem);
      rem -= spentPurchased;
      const spentReward = Math.min(prev.reward ?? 0, rem);
      return {
        ...prev,
        balance: nextBalance,
        granted: delta > 0 ? Math.max(0, (prev.granted ?? 0) - spentGranted) : prev.granted,
        purchased: delta > 0 ? Math.max(0, (prev.purchased ?? 0) - spentPurchased) : prev.purchased,
        reward: delta > 0 ? Math.max(0, (prev.reward ?? 0) - spentReward) : prev.reward,
      };
    });
  }, []);

  const fetchNotifications = async (userId) => {
    if (!userId) return;
    try {
      const res = await authedFetch(`/api/notifications`);
      if (!res.ok) return;
      const data = await res.json();
      notificationsApiRef.current?.setNotifications((data.notifications || []).map(n => ({
        id: n.id,
        title: n.title,
        desc: n.desc,
        icon: n.icon,
        read: n.read,
        propertyId: n.propertyId,
        notificationType: n.notificationType,
        link: n.link,
      })));
    } catch (e) {
      console.error("Failed to fetch notifications", e);
    }
  };

  const handleUserLogin = async (authUser) => {
    // Fetch fresh profile data
    const { data: profile } = await supabase
      .from('user_profiles')
      .select('*')
      .eq('id', authUser.id)
      .single();

    if (!isOnboardingComplete(profile)) {
      if (typeof window !== "undefined") {
        localStorage.removeItem("scoutit_user");
        setCurrentUser(null);
        setIsLoading(false);
        if (window.location.pathname !== "/onboarding") {
          const returnPath = `${window.location.pathname}${window.location.search}${window.location.hash}`;
          window.location.replace(`/onboarding?next=${encodeURIComponent(returnPath)}`);
        }
        return false;
      }
      return false;
    }

    const isStaffAdmin =
      ["admin", "staff"].includes(String(profile?.role || "").trim().toLowerCase()) ||
      (Array.isArray(profile?.active_roles) &&
        profile.active_roles.some((r) => ["admin", "staff"].includes(String(r || "").trim().toLowerCase())));
    const mergedActiveRoles = isStaffAdmin
      ? [
          ...new Set([
            ...(Array.isArray(profile?.active_roles) ? profile.active_roles : []),
            "buyer",
            "owner",
            "broker",
            "salesperson",
            "operator",
            "photographer",
            "designer",
            "researcher",
            "admin",
          ]),
        ]
      : profile?.active_roles;

    const mergedUser = {
      ...authUser,
      ...profile,
      active_roles: mergedActiveRoles,
      id: authUser.id,
    };
    setCurrentUser(mergedUser);
    syncAuthenticatedUserCache(mergedUser);

    const persistedRole = getPersistedWorkspaceRole();
    const rawProfileRole = String(persistedRole || profile?.primary_mode || profile?.role || "seeker").trim().toLowerCase();
    syncServerWalletForRole(rawProfileRole, mergedUser);

    // Local Board -> account merge is now an explicit, idempotent action the
    // user triggers from /wishlist ("Bring your N saved spaces into your
    // account"), backed by /api/wishlist/merge.
    fetchNotifications(authUser.id);
    return true;
  };

  useEffect(() => {
    if (typeof window === "undefined" || !currentUser) return;
    const handleWorkspaceChanged = (e) => {
      const targetRole = String(e?.detail?.role || e?.detail?.mode || "").trim().toLowerCase();
      if (!targetRole) return;
      syncServerWalletForRole(targetRole, currentUser);
    };
    window.addEventListener("scoutit:workspace-changed", handleWorkspaceChanged);
    return () => window.removeEventListener("scoutit:workspace-changed", handleWorkspaceChanged);
  }, [currentUser, syncServerWalletForRole]);

  // A dashboard identity is either validated by Supabase Auth or an explicit
  // localhost-only development mock. Browser profile cache is never authority.
  useEffect(() => {
    const localDevelopmentUser = () => readDevelopmentMockUser(localStorage, {
      nodeEnv: process.env.NODE_ENV,
      hostname: window.location.hostname,
    });

    const fetchVerifiedUser = async () => {
      try {
        setIdentityResolved(false);
        setIsLoading(true);
        // Bounded, so a never-settling auth call can never leave the
        // workspace boundary showing "Verifying your access…" forever. A
        // timeout is treated as "not signed in", which sends the visitor to
        // sign-in rather than stranding them on a spinner.
        const { data: { user }, error } = await withAuthTimeout(getUser());
        if (!error && user) {
          resolvedUserIdRef.current = user.id;
          const ready = await handleUserLogin(user);
          setIdentityResolved(true);
          if (!ready) setIsLoading(false);
          return;
        }
      } catch (error) {
        console.warn("Supabase user validation failed:", error);
      }

      const mockUser = localDevelopmentUser();
      if (mockUser) {
        const initialRole =
          getPersistedWorkspaceRole() || mockUser.primaryMode || mockUser.primary_mode || mockUser.role || "seeker";
        const localWalletState = buildLocalWalletBreakdown(initialRole, mockUser);
        setConnects(localWalletState.balance);
        setWalletBreakdown(localWalletState);
        setCurrentUser(mockUser);
        setIdentityResolved(true);
        fetchNotifications(mockUser.id);
        return;
      }

      resolvedUserIdRef.current = null;
      localStorage.removeItem("scoutit_user");
      const guestWalletState = buildLocalWalletBreakdown("seeker", null);
      setConnects(guestWalletState.balance);
      setWalletBreakdown(guestWalletState);
      setCurrentUser(null);
      setIdentityResolved(true);
      setIsLoading(false);
    };
    fetchVerifiedUser();

    // supabase-js holds an internal lock for the duration of this callback.
    // Calling any supabase.auth.* method inside it — which is what awaiting
    // fetchVerifiedUser() did, via getUser() — deadlocks: the call waits for
    // the lock the callback still holds, so its promise never settles and
    // isLoading stays true. Clicking an emailed magic link fires this event,
    // which is why sign-in hung on "Verifying your access…" every time while
    // an ordinary page load was fine.
    //
    // The callback must therefore stay synchronous and defer the real work
    // out of the lock. INITIAL_SESSION is skipped because the direct
    // fetchVerifiedUser() call above already covers first paint.
    // Only an identity TRANSITION is worth re-verifying. Reacting to every
    // event re-entered getUser(), and getUser() can itself trigger a token
    // refresh, which fires TOKEN_REFRESHED, which re-entered it again — an
    // endless loop that flickered the workspace between its spinner and the
    // dashboard. INITIAL_SESSION is already covered by the call above, and
    // TOKEN_REFRESHED / USER_UPDATED do not change who is signed in.
    //
    // The id comparison is what makes this safe: a repeated SIGNED_IN for the
    // same person is a no-op rather than another full round trip.
    const { data: { subscription } } = onAuthStateChange((event, session) => {
      if (event !== "SIGNED_IN" && event !== "SIGNED_OUT") return;
      const nextUserId = session?.user?.id || null;
      if (nextUserId === resolvedUserIdRef.current) return;
      resolvedUserIdRef.current = nextUserId;
      setTimeout(() => { fetchVerifiedUser(); }, 0);
    });

    return () => subscription?.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fetch from Supabase
  useEffect(() => {
    if (!identityResolved) return;
    if (!ownerId) {
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    let latestInventoryRead = 0;
    const readInventory = async () => {
      const read = ++latestInventoryRead;
      setInventorySnapshot(previous => ({
        ownerId,
        status: "loading",
        stats: previous?.ownerId === ownerId ? previous.stats : null,
      }));
      try {
        const response = await authedFetch('/api/dashboard/inventory', {}, ownerId);
        const data = response.ok ? await response.json() : null;
        if (cancelled || read !== latestInventoryRead) return;
        if (!Array.isArray(data?.properties)) throw new Error("Inventory unavailable");
        setPrivateListings(mapSupabaseProperties(data.properties));
        setInventorySnapshot({ ownerId, status: "ready", stats: data.stats ?? null });
      } catch (error) {
        if (cancelled || read !== latestInventoryRead) return;
        console.warn("[DashboardContext] Failed to load inventory from server", error);
        setInventorySnapshot({ ownerId, status: "error", stats: null });
      }
    };

    readInventoryRef.current = readInventory;
    const initialInventory = readInventory();
    const fetchLiveIntelligence = async () => {
      setIsLoading(true);
      try {
        const { data: { session } } = await getSession();
        const token = session?.access_token;
        const mockUser = !token
          ? readDevelopmentMockUser(localStorage, {
              nodeEnv: process.env.NODE_ENV,
              hostname: window.location.hostname,
            })
          : null;

        if (cancelled || (token ? session.user?.id !== ownerId : mockUser?.id !== ownerId)) return;

        const settled = (promise) => promise.catch(() => null);
        const mockOwnerId = mockUser?.id || "";
        const cmsPromise = settled(fetch('/api/cms'));
        const holdPromise = settled(refreshPublicationHold());
        // Shared loader: the page mounting alongside this provider asks for
        // the same rows at the same moment, and used to get its own request.
        const dealsPromise = settled(loadDeals({ mockUserId: mockOwnerId || null }));
        const savedIntelPromise = token
          ? settled(authedFetch('/api/wishlist/saved').then((res) => res.ok ? res.json() : null))
          : Promise.resolve(null);

        let airtableListings = [];
        let airtableIntel = [];
        try {
          const cmsRes = await cmsPromise;
          if (cmsRes?.ok) {
            const cmsData = await cmsRes.json();
            if (cmsData.properties) {
              airtableListings = cmsData.properties.map(p => (mapCatalogueListing(p)));
            }
            if (Array.isArray(cmsData?.intel)) {
              airtableIntel = cmsData.intel;
            }
          }
        } catch (e) {
          console.error("Failed to fetch CMS properties:", e);
        }

        await initialInventory;
        await holdPromise;
        if (cancelled) return;
        setCatalogue(airtableListings);
        setIntel(airtableIntel);

        // 2. Fetch Deals (Pitches) — via the real /api/deals server route, NOT
        // a direct client select(). The direct query this replaced had no
        // per-row role resolution at all: every single deal in the result
        // set (RLS still scoped that set correctly to the signed-in user's
        // own deals) got isCurrentUserBroker/isCurrentUserOwner hardcoded to
        // true simultaneously, brokerName hardcoded to the literal string
        // "Broker User", and title set to the raw property UUID. That meant
        // OwnerMode's "Active Inquiries" and BrokerMode's "Active Deal
        // Files"/"Verified Advisory Portfolio" — which both filter this same
        // `pitches` array by those flags — could never reliably tell an
        // owner's incoming pitch apart from a broker's own sent pitch, and
        // never showed a real name. /api/deals already resolves myRole and
        // the other party's real display name server-side; just remap that
        // into the field names BrokerMode/OwnerMode already read.
        try {
          // The localhost E2E fixture has no session token. `/api/deals`
          // accepts the mock identity header only under SCOUTIT_E2E on a
          // localhost host and only for reads (see lib/serverAuth.js).
          const dealsData = await dealsPromise;
          if (cancelled) return;
          if (dealsData) {
            const mappedDeals = dealsData.map(d => ({
              id: d.id,
              listingId: d.propertyId,
              propertySlug: d.propertySlug,
              title: d.propertyTitle,
              type: 'Deal',
              loc: undefined,
              brokerName: d.myRole === 'owner' ? d.otherParty : (currentUser?.name || 'You'),
              brokerFirm: d.myRole === 'owner' ? 'Independent' : 'ScoutIt Pro Member',
              // Which template a card should render — an owner's incoming
              // deals can be either a broker's pitch OR a buyer's direct
              // inquiry, and they were previously shown with the same
              // hardcoded "PRC VERIFIED" badge regardless of which.
              otherPartyRole: d.otherPartyRole,
              myRole: d.myRole,
              message: d.pitch_message,
              privateNotes: d.private_notes || '',
              status: d.status,
              timeRemaining: new Date(d.createdAt).toLocaleDateString(),
              statusText: d.status.charAt(0).toUpperCase() + d.status.slice(1),
              badgeText: d.status === 'accepted' ? 'check_circle' : '',
              isCurrentUserBroker: d.myRole === 'broker',
              isCurrentUserOwner: d.myRole === 'owner',
            }));
            setPitches(mappedDeals);
          }
        } catch (dealFetchErr) {
          console.error("Failed to fetch deals:", dealFetchErr);
        }

        // 3. Fetch Saved Intel
        const savedData = await savedIntelPromise;
        const savedItems = Array.isArray(savedData?.items) ? savedData.items : [];
        const savedKeys = new Set(savedItems.flatMap((item) => [item.property_id, item.account_property_id]));
        const supabaseSavedIds = airtableListings.filter((item) => savedKeys.has(item.slug)).map((item) => item.id);

        // Also merge local storage reactions (Your Board stays on device)
        let localSavedIds = [];
        try {
          const raw = localStorage.getItem("scoutit_reactions");
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              localSavedIds = parsed.map(p => p.property_id);
            }
          }
        } catch(e) {}

        if (!cancelled) {
          setAccountSaves({ ownerId, items: savedItems });
          setSavedIds([...new Set([...savedKeys, ...supabaseSavedIds, ...localSavedIds])]);
        }

      } catch (error) {
        console.error("Error fetching intelligence from Ledger:", error);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    fetchLiveIntelligence();
    return () => {
      cancelled = true;
      readInventoryRef.current = null;
    };
    // Loading is keyed to the resolved identity; presentation fields do not
    // authorize or refetch private data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identityResolved, ownerId]);

  const refreshPublicationHold = useCallback(async () => {
    if (!ownerId) {
      setPublicationHold(null);
      return null;
    }
    try {
      const res = await authedFetch("/api/dashboard/publication-recovery", {}, ownerId);
      if (!res?.ok) return null;
      const data = await res.json().catch(() => null);
      const nextHold = data?.hold || null;
      setPublicationHold(nextHold);
      return nextHold;
    } catch {
      return null;
    }
  }, [authedFetch, ownerId]);

  const clearPublicationRecoveryMessage = useCallback(() => {
    setPublicationRecoveryMessage(null);
  }, []);

  const refetchInventory = useCallback(() => {
    return readInventoryRef.current?.();
  }, []);

  // ── Toasts ──
  const addToast = useCallback((message, icon = "✓") => {
    notificationsApiRef.current?.addToast(message, icon);
  }, []);

  const recoverPublicationHold = useCallback(async () => {
    if (!ownerId || isRecoveringHold) return { ok: false };
    setIsRecoveringHold(true);
    try {
      const res = await authedFetch(
        "/api/dashboard/publication-recovery",
        { method: "POST", headers: { "Content-Type": "application/json" } },
        ownerId,
      );
      const data = await res.json().catch(() => ({}));
      const message = typeof data?.message === "string"
        ? data.message
        : typeof data?.error === "string"
          ? data.error
          : "Could not verify sync status right now. Try again shortly.";

      if (res.ok && data?.ok) {
        setPublicationHold(null);
        setPublicationRecoveryMessage(message);
        addToast(message, "✓");
        await readInventoryRef.current?.();
        return { ...data, ok: true };
      }

      if (data?.hold !== undefined) {
        setPublicationHold(data.hold);
      } else {
        await refreshPublicationHold();
      }
      setPublicationRecoveryMessage(message);
      addToast(message, "⚠️");
      return { ...data, ok: false };
    } catch {
      const fallbackMsg = "Could not verify sync status right now. Try again shortly.";
      setPublicationRecoveryMessage(fallbackMsg);
      addToast(fallbackMsg, "⚠️");
      return { ok: false, message: fallbackMsg };
    } finally {
      setIsRecoveringHold(false);
    }
  }, [ownerId, isRecoveringHold, authedFetch, addToast, refreshPublicationHold]);

  const addNotification = useCallback((notif) => {
    notificationsApiRef.current?.addNotification(notif);
  }, []);

  const markNotificationsRead = useCallback(() => {
    notificationsApiRef.current?.markNotificationsRead();
  }, []);

  const clearAllNotifications = useCallback(() => {
    notificationsApiRef.current?.clearAllNotifications();
  }, []);

  // ── Save / unsave (Supabase & Local Storage) ──
  const toggleSave = useCallback(async (item) => {
    const propertySlug = item.slug || item.property_slug;
    const aliases = new Set([item.id, propertySlug].filter(Boolean));
    const isSaved = [...aliases].some((id) => savedIds.includes(id));
    const saved = currentUser?.id && accountSaves?.ownerId === currentUser.id
      ? accountSaves.items.find((entry) => aliases.has(entry.property_id) || aliases.has(entry.account_property_id))
      : null;
    if (isSaved) {
      if (saved) {
        try {
          const { data: { session } } = await getSession();
          if (session?.user?.id !== currentUser.id || !session?.access_token) throw new Error("Account changed");
          const res = await fetch("/api/wishlist/saved", {
            method: "DELETE",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
            body: JSON.stringify({ propertyId: saved.account_property_id }),
          });
          if (!res.ok) throw new Error("Account save removal failed");
          setAccountSaves((prev) => prev?.ownerId === currentUser.id
            ? { ...prev, items: prev.items.filter((entry) => entry.account_property_id !== saved.account_property_id) }
            : prev);
          aliases.add(saved.account_property_id);
        } catch {
          addToast("Couldn't remove this account save. Try again.");
          return;
        }
      }
      setSavedIds(prev => prev.filter(id => !aliases.has(id)));
      addToast("Removed from Your Board", <Bookmark strokeWidth={1.5} size="1em" />);
      
      // Sync Local Storage
      try {
        const raw = localStorage.getItem("scoutit_reactions");
        if (raw) {
          let parsed = JSON.parse(raw);
          parsed = parsed.filter(p => !aliases.has(p.property_id));
          localStorage.setItem("scoutit_reactions", JSON.stringify(parsed));
        }
      } catch(e) {}
    } else {
      setSavedIds(prev => [...prev, item.id]);
      addToast("Saved to Your Board", <Bookmark strokeWidth={1.5} size="1em" />);
      trackEvent(GA_EVENTS.BOARD_SAVE, { property_id: item.id, signed_in: Boolean(currentUser?.id) });
      
      // A-206: Emit property_save telemetry event for Monthly Scout Wrap & save telemetry
      try {
        fetch("/api/analytics", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            eventType: "property_save",
            propertyId: item.id,
            propertySlug: item.slug || item.property_slug || null,
          }),
          keepalive: true,
        }).catch(() => {});
      } catch {}

      // Sync Local Storage
      try {
        const raw = localStorage.getItem("scoutit_reactions") || "[]";
        let parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) parsed = [];
        parsed.push({
          property_id: item.id,
          property_title: item.title,
          reaction_type: "Save",
          timestamp: Date.now()
        });
        localStorage.setItem("scoutit_reactions", JSON.stringify(parsed));
      } catch(e) {}

      if (currentUser?.id) {
        try {
          const { data: { session } } = await getSession();
          if (session?.user?.id !== currentUser.id || !session?.access_token) return;
          const res = await fetch("/api/wishlist/merge", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
            body: JSON.stringify({ propertyIds: [propertySlug || item.id] }),
          });
          if (!res.ok) throw new Error("Account sync failed");
          const { confirmedProperties } = await res.json();
          const property = confirmedProperties?.[0];
          if (property) {
            setAccountSaves((prev) => {
              const items = prev?.ownerId === currentUser.id ? prev.items : [];
              if (items.some((entry) => entry.account_property_id === property.propertyId)) return prev;
              return { ownerId: currentUser.id, items: [...items, {
                account_property_id: property.propertyId,
                property_id: property.slug || property.propertyId,
              }] };
            });
          }
        } catch {
          addToast("Saved on this device. Account sync is unavailable.");
        }
      }
    }
  }, [savedIds, accountSaves, addToast, currentUser]);

  // ── QuestIT (Raise a Quest) ──
  // GAP-30: Server-authenticated route /api/questit/bounty using supabaseAdmin
  // avoids 42501 RLS denial, and requires real authentication before claiming success.
  const raiseQuest = useCallback(async (propertyId, questScope) => {
    if (!currentUser?.id) {
      addToast("Please sign in to raise a Data Quest.", "⚠️");
      return false;
    }

    try {
      const res = await authedFetch("/api/questit/bounty", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ propertyId, questScope }),
      });

      if (res.ok) {
        addToast(`Data Quest raised for ${questScope} — Free to post`, "✨");
        return true;
      }
      if (res.status !== 404) {
        addToast("Couldn't raise that Data Quest — check your connection.", "❌");
        return false;
      }
    } catch {
      // Fall through to client write fallback if server route is unavailable
    }

    // Direct write fallback (A-092 honest error checking)
    const { error } = await supabase.from('bounty_claims').insert([{
      target_field: questScope,
      property_id: propertyId,
      initiator_id: currentUser.id,
      status: 'open',
      payout_connects: 0,
    }]);

    if (error) {
      addToast("Couldn't raise that Data Quest — check your connection.", "❌");
      return false;
    }

    addToast(`Data Quest raised for ${questScope} — Free to post`, "✨");
    return true;
  }, [currentUser, addToast, authedFetch]);

  // ── Owner listing management (Supabase) ──
  // Returns true if the change was persisted to the server, false otherwise.
  // Pass { silent: true } when the caller renders its own save feedback
  // (e.g. the Inventory page's Save button) to avoid duplicate toasts.
  const updateListing = useCallback(async (listingId, data, options = {}) => {
    if (options.coalesce && editCoalescerRef.current) {
      return editCoalescerRef.current.schedule(listingId, data, options);
    }
    const { silent = false, returnReceipt = false } = options;
    const expectedUpdatedAt =
      options.expectedUpdatedAt !== undefined
        ? options.expectedUpdatedAt
        : latestUpdatedAtRef.current.get(listingId) ?? null;

    // Server-side dual-database update (Supabase + Airtable if approved)
    try {
      const res = await authedFetch("/api/dashboard/update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          submissionId: listingId,
          data,
          ...(expectedUpdatedAt ? { expectedUpdatedAt } : {}),
        })
      });

      const result = await res.json().catch(() => ({}));
      if (!res.ok || result.success !== true) {
        if (result.currentUpdatedAt) {
          latestUpdatedAtRef.current.set(listingId, result.currentUpdatedAt);
        }
        if (result.reservationPending || result.code === "PUBLICATION_RECONCILIATION_REQUIRED") {
          refreshPublicationHold();
        }
        const error = new Error(ownerEditFailureMessage(result));
        error.code = result.code || "OWNER_EDIT_REFUSED";
        error.reservationPending = result.reservationPending === true;
        error.conflict = result.conflict === true || result.code === "OWNER_EDIT_CONFLICT";
        throw error;
      }
      if (result.updatedAt) {
        latestUpdatedAtRef.current.set(listingId, result.updatedAt);
      }
      const { title, type, location, space_category, price, description, media_link, quietly_open_to_offers, details } = result.changes || {};
      setPrivateListings((previous) => previous.map((listing) => listing.id !== listingId ? listing : {
        ...listing,
        ...(result.updatedAt ? { updatedAt: result.updatedAt } : {}),
        ...(title !== undefined ? { title } : {}),
        ...(type !== undefined ? { type } : {}),
        ...(location !== undefined ? { location, loc: location } : {}),
        ...(space_category !== undefined ? { spaceCategory: space_category } : {}),
        ...(price !== undefined ? { price } : {}),
        ...(description !== undefined ? { description, desc: description } : {}),
        ...(media_link !== undefined ? { mediaLink: media_link, hasMedia: Boolean(media_link) } : {}),
        ...(quietly_open_to_offers !== undefined ? { quietlyOpenToOffers: quietly_open_to_offers === true } : {}),
        ...(details !== undefined ? { details } : {}),
        ...(typeof details?.completenessScore === "number" ? {
          completenessScore: details.completenessScore,
          signals: { ...listing.signals, completeness: `${details.completenessScore}%` },
        } : {}),
      }));
      if (result.warning || result.publicCachePending || result.reservationPending) {
        if (result.reservationPending) refreshPublicationHold();
        addToast(result.warning || "Changes saved. ScoutIt must review the publication hold before another edit.", "⚠️");
      } else if (!silent) {
        addToast("Dossier updated", "✏️");
      }
      return returnReceipt ? {ok: true, publicUpdated: result.publicUpdated === true,
        updatedAt: result.updatedAt ?? null,
        reservationPending: result.reservationPending === true, publicCachePending: result.publicCachePending === true} : true;
    } catch (err) {
      if (err?.conflict || err?.reservationPending) {
        console.warn("Listing update stopped:", err.message);
      } else {
        console.error("Failed to sync listing update", err);
      }
      if (!silent) addToast(err.code ? ownerEditFailureMessage(err) : sanitizeError(err, "Could not confirm the update. Reopen the listing before trying again."), "❌");
      return returnReceipt ? {ok: false, error: err} : false;
    }
  }, [authedFetch, addToast, refreshPublicationHold]);

  useEffect(() => {
    commitListingUpdateRef.current = (listingId, patch, meta) =>
      updateListing(listingId, patch, { ...meta, coalesce: false, returnReceipt: true });
  }, [updateListing]);

  // Withdraw is a recoverable off-market transition. Keep the legacy function
  // name as an internal compatibility alias for Mission Control callers.
  const closeListing = useCallback(async (listingId) => {
    if (!listingId || closingIdsRef.current.has(listingId)) return false;
    closingIdsRef.current.add(listingId);
    try {
      const res = await authedFetch("/api/dashboard/archive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ submissionId: listingId }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.withdrawnIds?.includes(listingId)) {
        setPrivateListings(prev => prev.map((listing) => listing.id === listingId
          ? { ...listing, pipelineStatus: "off_market", lifecycleState: "off_market",
            quietlyOpenToOffers: listing.pipelineStatus === "off_market" && listing.quietlyOpenToOffers }
          : listing));
      }
      if (!res.ok) throw new Error(data.error || "Withdrawal failed on server");
      if (data.reservationPending) {
        refreshPublicationHold();
      }
      addToast(data.reservationPending
        ? "Off-market saved; ScoutIt must review the account before another publication."
        : data.publicCachePending
          ? "Off-market saved; public removal unconfirmed. Check the listing page."
          : "Property moved off-market", data.publicCachePending || data.reservationPending ? "⚠️" : "◌");
      return true;
    } catch (err) {
      console.error("Failed to withdraw property", err);
      addToast(sanitizeError(err, "Error withdrawing property"), "❌");
      return false;
    } finally {
      closingIdsRef.current.delete(listingId);
    }
  }, [authedFetch, addToast, refreshPublicationHold]);

  const permanentlyRemoveListing = useCallback(async (listingId, confirmationTitle, password, captchaToken) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.user?.email || !password) {
        throw new Error("Your account password is required for permanent removal");
      }
      if (!captchaToken) throw new Error("Complete the security check before permanent removal");
      const { data: reauthenticated, error: reauthError } = await signInWithPassword(
        session.user.email,
        password,
        captchaToken,
      );
      if (reauthError || !reauthenticated?.session?.access_token) {
        addToast("Password check failed. Re-enter your password and complete a new security check.", "⚠️");
        return false;
      }
      const token = reauthenticated.session.access_token;
      const res = await fetch("/api/dashboard/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
        body: JSON.stringify({
          submissionId: listingId,
          confirmationTitle,
          confirmPermanentRemoval: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok && data.retained !== true) {
        const knownMessages = {
          PUBLICATION_IN_PROGRESS: "Another listing change is in progress. Wait for it to finish, then try again.",
          PUBLICATION_RECONCILIATION_REQUIRED: "Removal is unconfirmed. Contact ScoutIt for account review before another attempt.",
          publication_binding_required: "ScoutIt must verify this listing before it can be removed.",
        };
        const blockers = [
          ["open_deal", "open deals"], ["active_appointment", "active viewings"],
          ["active_delegation", "delegated units"], ["unresolved_dispute", "unresolved disputes"],
        ].filter(([code]) => Array.isArray(data.blockers) && data.blockers.includes(code)).map(([, label]) => label);
        const message = data.reservationPending || data.reconciliationRequired
          ? knownMessages.PUBLICATION_RECONCILIATION_REQUIRED
          : knownMessages[data.code] || (blockers.length ? `Removal blocked by ${blockers.join(", ")}. Resolve these first.` : null);
        if (message) { addToast(message, "⚠️"); return false; }
        throw new Error(data.error || "Permanent removal failed");
      }
      setPrivateListings(prev => prev.filter((listing) => listing.id !== listingId));
      const savedMessage = data.reservationPending
        ? "Removal saved; ScoutIt must review the account before another publication."
        : data.publicCachePending
          ? "Removal saved; public refresh unconfirmed. Check the listing page."
          : "Listing removed from the market; history retained";
      if (!res.ok) {
        if (data.reservationPending) {
        refreshPublicationHold();
      }
      addToast(data.reservationPending || data.publicCachePending ? savedMessage
          : sanitizeError(data.error, "Listing removed. The audit needs staff review."), "⚠️");
        return true;
      }
      addToast(savedMessage, data.publicCachePending || data.reservationPending ? "⚠️" : "◌");
      return true;
    } catch (err) {
      console.error("Failed to permanently remove property", err);
      addToast(sanitizeError(err, "Removal could not be completed"), "❌");
      return false;
    }
  }, [addToast, refreshPublicationHold]);
  // ── LISTER DECLARATION GATE (§50 · W2) ────────────────────────────────
  // The gate lives HERE rather than in OwnerMode, because publishListing is
  // the single door to /api/dashboard/publish and §51's lesson was that a
  // feature reachable from only one of several call sites is a feature that
  // will be missed. Any future caller inherits the gate for free.
  //
  // The prompt is a promise: publishListing awaits the user's answer and then
  // retries itself with the declaration attached, so callers keep their
  // existing `await publishListing(id)` contract and their return value still
  // means "is it live".
  const askForDeclaration = useCallback((listingId) => {
    const listing = listings.find((l) => l.id === listingId);
    return new Promise((resolve) => {
      setDeclarationPrompt({
        listingId,
        listingTitle: listing?.title || null,
        busy: false,
        error: null,
        resolve,
      });
    });
  }, [listings]);

  const publishListing = useCallback(async function runPublishListing(listingId, declaration = null, swapWithPropertyId = null, _isRetry = false) {
    if (!currentUser?.id || !listingId) return false;
    if (!_isRetry) {
      if (publishingIdsRef.current.has(listingId)) return false;
      publishingIdsRef.current.add(listingId);
    }
    // Truthful either way: the first attempt may come back asking for the
    // declaration, and "Syncing to live network" would be a claim of progress
    // that hasn't happened.
    addToast(declaration ? "Syncing to live network..." : "Preparing publication...", "⏳");
    try {
      const body = { submissionId: listingId, userId: currentUser.id };
      if (declaration) {
        body.listerRelationship = declaration.relationship;
        // `=== true`, never truthy — the route validates identically, and a
        // negative/loose gate is exactly how the age gate failed open (§47.2).
        body.ownerSovereigntyAgreed = declaration.agreed === true;
      }
      if (swapWithPropertyId) {
        body.swapWithPropertyId = swapWithPropertyId;
      }

      const res = await authedFetch("/api/dashboard/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));

      if (res.status === 422 && data.requiresDeclaration === true) {
        // If the server rejected a declaration we just sent, that is a real
        // error. Re-opening the modal would loop and hide the reason.
        if (declaration) {
          throw new Error(data.error || "That declaration could not be accepted");
        }
        const answer = await askForDeclaration(listingId);
        // Cancelled: the listing stays a draft, which the modal said it would.
        // No error toast — this was a choice, not a failure.
        if (!answer) return false;
        return await runPublishListing(listingId, answer, swapWithPropertyId, true);
      }

      if (res.status === 409 && data.error === "listing_cap_reached") {
        const listing = listings.find((l) => l.id === listingId);
        const swapTargetId = await new Promise((resolve) => {
          setQuotaSwapPrompt({
            listingId,
            listingTitle: listing?.title || null,
            tier: data.tier || "starry",
            limit: data.limit || 1,
            currentActiveCount: data.currentActiveCount || 1,
            liveProperties: Array.isArray(data.liveProperties) ? data.liveProperties : [],
            busy: false,
            error: null,
            resolve,
          });
        });

        if (!swapTargetId) return false;
        return await runPublishListing(listingId, declaration, swapTargetId, true);
      }

      if (!res.ok) {
        if (
          data?.code === "PUBLICATION_RECONCILIATION_REQUIRED" ||
          data?.reconciliationRequired === true
        ) {
          refreshPublicationHold();
        }
        throw new Error(data.error || data.warning || "Failed to publish");
      }
      setPrivateListings(prev => prev.map(l => {
        if (l.id === listingId) {
          return {
            ...l,
            pipelineStatus: 'approved',
            lifecycleState: 'live',
            ...(data.slug ? { slug: data.slug } : {}),
            ...(data.canonicalSlug ? { canonicalSlug: data.canonicalSlug } : {}),
          };
        }
        if (data.swappedPropertyId && l.id === data.swappedPropertyId) {
          return { ...l, pipelineStatus: 'off_market', lifecycleState: 'off_market', quietlyOpenToOffers: false };
        }
        return l;
      }));
      setDeclarationPrompt(null);
      setQuotaSwapPrompt(null);
      if (data.reservationPending) {
        refreshPublicationHold();
      }
      addToast(data.reservationPending
        ? "Published; ScoutIt must review this publication before you publish again."
        : data.publicCachePending
        ? "Published; public refresh unconfirmed. Check before sharing."
        : data.swappedPropertyId
          ? "Swapped & Published: former listing moved Off-Market, new property is LIVE"
          : "Property is now LIVE", data.publicCachePending || data.reservationPending ? "⚠️" : "🌍");
      trackEvent(GA_EVENTS.PROPERTY_PUBLISHED, { property_id: listingId, with_declaration: Boolean(declaration), swapped: Boolean(data.swappedPropertyId) });
      return true;
    } catch (err) {
      console.error(err);
      const safeErrorMsg = sanitizeError(err, "Failed to publish");
      addToast(safeErrorMsg, "❌");
      // If the declaration modal is open behind this, it must come out of its
      // busy state and say what went wrong. A modal stuck on "Publishing…"
      // after a failed request is the error state nobody builds.
      setDeclarationPrompt(prev =>
        prev ? { ...prev, busy: false, error: safeErrorMsg } : prev
      );
      setQuotaSwapPrompt(prev =>
        prev ? { ...prev, busy: false, error: safeErrorMsg } : prev
      );
      return false;
    } finally {
      if (!_isRetry) {
        publishingIdsRef.current.delete(listingId);
      }
    }
  }, [currentUser, addToast, authedFetch, askForDeclaration, listings, refreshPublicationHold]);

  const addListing = useCallback(async (listing) => {
    addToast("Geocoding Location...", "⏳");
    
    // 1. Mapbox Geocoding
    let lat = null;
    let lng = null;
    // Through our own server, not Mapbox directly. The public token is
    // URL-restricted and its allow-list never covered the production domain, so
    // this call returned 403 on the live site — which is why listings published
    // by owners arrived with no coordinates and then rendered a map of the
    // wrong place. No longer gated on a client-side token either.
    let geo = null;
    if (Number.isFinite(Number(listing.lat)) && Number.isFinite(Number(listing.lng))) {
      lat = Number(listing.lat);
      lng = Number(listing.lng);
      geo = { lat, lng, uncertain: false };
    } else if (listing.location) {
      try {
        const res = await fetch(`/api/mapbox?op=geocode&q=${encodeURIComponent(listing.location)}`);
        const json = await res.json();
        geo = assessGeocode(json?.data?.features?.[0], listing.location);
        if (geo.lat != null && geo.lng != null) {
          lat = geo.lat;
          lng = geo.lng;
        }
      } catch (err) {
        console.error("Geocoding failed", err);
        geo = assessGeocode(null, listing.location);
      }
    }

    // The owner is told when the position is only approximate, so they can
    // sharpen the address now rather than discover a wrong map later.
    if (geo?.uncertain && geo.lat != null) {
      addToast("Location is approximate — staff will verify", "📍");
    }

    addToast("Initializing Dossier...", "⏳");
    
    // 2. Insert into Supabase (owned by the current user; category data carried in details)
    const slug = (listing.title || `${listing.type} in ${listing.location}`)
      .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
    const coordinates = (lat != null && lng != null) ? `POINT(${lng} ${lat})` : null;
    const { data, error } = await supabase.from('properties').insert([{
      owner_id: currentUser?.id || null,
      // A-120: owner free text is stripped of tag-shaped content before it is
      // stored, so the database holds plain text rather than markup.
      //
      // BE PRECISE ABOUT WHAT THIS BUYS. This runs in the browser, and a gate
      // the client evaluates is a suggestion (Standing Rule 5) — a crafted
      // PostgREST call bypasses it entirely. It is hygiene on the honest path,
      // not a security boundary.
      //
      // The security boundary is that NO renderer builds markup from this text.
      // React escapes by default, and the one place that did not — a map popup
      // using `setHTML` — was closed in U-028 and is now swept by
      // `mapPopupInjection.test.js`. That is what makes the data safe.
      //
      // The unbypassable version of THIS layer is a BEFORE INSERT/UPDATE trigger
      // in Postgres, which is a migration and therefore owner-gated under O-004.
      // Recorded in A-120 rather than implied by this line.
      title: stripAllTags(listing.title) || `${listing.type} in ${listing.location}`,
      type: listing.type,
      space_category: listing.category || listing.type,
      slug,
      location: stripAllTags(listing.location),
      price: listing.price ? parseFloat(listing.price) : null,
      description: stripAllTags(listing.description),
      media_link: listing.mediaLink,
      completeness_score: listing.completenessScore,
      // `verified` is deliberately NOT sent (U-015, 2026-09-04). It defaults to
      // false in the database, and the wizard only ever sent false — so this
      // removes a claim the browser was making rather than a value it was
      // choosing. The column is now server-only by grant: naming it here would
      // make every listing creation fail with a permission error.
      pipeline_status: 'pending',
      // A-076: how this draft came into being. AGENTS.md §2.4 requires a
      // ScoutIt-built PDF draft to be checked against its source document
      // before publication, and /api/dashboard/publish enforces that with a
      // 422 keyed on exactly this column. Until 2026-09-05 nothing set it, so
      // every PDF-assisted listing looked hand-typed and walked straight past
      // the gate. `pdf_verified` is NOT sent — it is server-only by grant, and
      // only staff may assert it, through /api/admin/pdf-verify.
      creation_source: listing.creationSource || 'manual',
      // Persist the uploaded photo URLs (Supabase Storage) inside details so
      // the publish route — which re-reads the row from Supabase — can mirror
      // them into Airtable's Photos/Image columns for the public page.
      details: {
        ...(listing.details || {}),
        ...(Array.isArray(listing.photos) && listing.photos.filter(Boolean).length
          ? { photos: listing.photos.filter(Boolean) }
          : {}),
        // How the position was arrived at and how much to trust it. Kept in
        // details rather than a new column so this needs no migration, and read
        // by Mission Control to queue anything approximate for a human check.
        ...(geo ? { geo } : {}),
      },
      coordinates
    }]).select();

    if (error || !data) {
      addToast("Error initializing dossier.", "❌");
      return;
    }

    const newDbListing = data[0];

    // Map through the same DB-row -> UI-model function every other listing
    // uses (mapSupabaseProperties) rather than spreading the wizard's raw
    // field names (listing.description/listing.category) over the result —
    // those don't match the UI model's desc/spaceCategory keys and dropped
    // `coordinates` entirely, so a freshly-published listing's Listing
    // Health / Listing Strength checks always reported description, map
    // location, and category as missing until the next full refetch
    // silently replaced this object with a correctly-shaped one.
    const newListing = {
      ...mapSupabaseProperties([newDbListing])[0],
      tag: 'NEW',
      tagClass: 'bg-gold-accent/20 text-gold-accent',
      time: 'Just now',
      signals: {
        // A-081: owner tenure is not recorded anywhere yet, so it is absent
        // rather than the invented "New". `ownerAge`/`ownerAgeClass` had no
        // consumer and `signals.completeness` is read by nothing — BrokerMode
        // and OwnerMode both derive completeness from computeListingStrength
        // and say so in their own comments.
        accountAge: null,
      }
    };

    setPrivateListings(prev => [newListing, ...prev]);
    addToast("Dossier draft saved to your workspace", "✅");
    addNotification({
      title: "Listing Draft Saved",
      desc: `Draft saved at ${listing.location}. Publish from Owner Studio when ready to go live.`,
      icon: "✅",
      propertyId: newListing.id,
      notificationType: "property_draft_saved"
    });
    
    return newListing;
  }, [addToast, currentUser, addNotification]);

  const bulkAddListings = useCallback(async (propertiesArray) => {
    let submitted = false;
    try {
      const { data: { session } } = await getSession();
      if (!session?.access_token || session.user?.id !== currentUser?.id) {
        return { error: "Sign in again to import property drafts." };
      }
      const payload = JSON.stringify(propertiesArray);
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
      const fingerprint = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      const key = `scoutit_csv_import:${session.user.id}:${fingerprint}`;
      let importId = sessionStorage.getItem(key);
      if (!importId) {
        importId = crypto.randomUUID();
        sessionStorage.setItem(key, importId);
      }

      submitted = true;
      const res = await fetch('/api/dashboard/bulk-insert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ properties: propertiesArray, importId }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success || !Array.isArray(data.inserted)
        || data.count !== propertiesArray.length || data.inserted.length !== propertiesArray.length
        || new Set(data.inserted.map(row => row?.id).filter(Boolean)).size !== propertiesArray.length) {
        return {
          error: typeof data?.error === "string" && data.error.trim() ? data.error : "Couldn't confirm all drafts for this import.",
          unconfirmed: res.ok || res.status === 409 || res.status >= 500,
        };
      }
      const mapped = mapSupabaseProperties(data.inserted);
      sessionStorage.removeItem(key);
      setPrivateListings((prev) => {
        const ids = new Set(mapped.map(({ id }) => id));
        return [...mapped, ...prev.filter(({ id }) => !ids.has(id))];
      });
      addToast(`${data.count} ${data.count === 1 ? "draft" : "drafts"} saved. Review them in your inventory.`, "✅");
      return { success: true };
    } catch (err) {
      console.error(err);
      return {
        error: submitted ? "Couldn't confirm the import." : "Couldn’t start the import. Check your session and try again.",
        unconfirmed: submitted,
      };
    }
  }, [addToast, currentUser?.id]);

  const addConciergeListing = useCallback(async (fileName) => {
    // A-141: this is a request to the ScoutIt team (OwnerMode "join the queue"),
    // not an upload and not an AI run — nothing is uploaded or parsed here, so
    // nothing below may say so. It returns whether the request was recorded.
    

    const title = `Drafting from PDF: ${fileName}`;
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

    const { data, error } = await supabase.from('properties').insert([{
      owner_id: currentUser?.id || null,
      title: title,
      type: 'Unknown',
      space_category: 'Unknown',
      slug,
      location: 'Pending',
      pipeline_status: 'ai_drafting',
      creation_source: 'pdf_assisted',
      details: { source_pdf: fileName }
    }]).select();

    if (error || !data) {
      addToast("Could not send your request to the ScoutIt team. Please try again.", "❌");
      return false;
    }

    const newDbListing = data[0];

    const newListing = {
      id: newDbListing.id,
      type: 'Unknown',
      title: title,
      desc: '',
      loc: 'Pending',
      location: 'Pending',
      hasMedia: false,
      mediaLink: null,
      price: null,
      tag: 'DRAFTING',
      tagClass: 'bg-gold-accent/20 text-gold-accent',
      time: 'Just now',
      ownerId: currentUser?.id || null,
      spaceCategory: 'Unknown',
      details: { source_pdf: fileName },
      pipelineStatus: 'ai_drafting',
      completenessScore: 0,
      verified: false,
      signals: {
        // A-081: see the note on the publish path above.
        accountAge: null,
      }
    };
    
    setPrivateListings(prev => [newListing, ...prev]);
    addNotification({
      title: "Request received",
      desc: `'${fileName}' is in the ScoutIt team's queue. The team will reach out about the next step.`,
      icon: "🤖",
      propertyId: newListing.id,
      notificationType: "property_drafting"
    });
    return true;
  }, [currentUser, addToast, addNotification]);

  const sendPitch = useCallback(async (listingId, message, publicListing = null) => {
    const heldRoles = Array.isArray(currentUser?.active_roles)
      ? currentUser.active_roles.map((r) => String(r).toLowerCase())
      : [String(currentUser?.role || "").toLowerCase()].filter(Boolean);
    const canPitchAsBroker =
      heldRoles.includes("broker") ||
      heldRoles.includes("salesperson") ||
      heldRoles.includes("admin") ||
      heldRoles.includes("staff");
    if (!canPitchAsBroker) {
      addToast("Activate your Broker or Salesperson workspace role before sending pitches.", "🔒");
      return false;
    }

    const role = "broker";
    const tier = (currentUser?.subscription_tier || currentUser?.tier || "starry").toLowerCase();
    // Server-side route (supabaseAdmin + spend_connects), NOT a direct client
    // insert — `deals` has an explicit RLS policy blocking all direct client
    // inserts ("Users cannot insert deals directly", with_check: false).
    // The old code inserted straight from the client here, which always
    // failed silently: this local wallet spend still happened, the caller
    // (BrokerMode's handleSendPitch) never awaited this function so it always
    // treated the pitch as successful, and no deal was ever actually created.
    try {
      const res = await authedFetch('/api/deals/pitch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ listingId, message }),
      });
      const data = await res.json();
      if (!res.ok) {
        addToast(data.error || "Failed to send pitch.", "❌");
        return false;
      }

      // Server confirmed — now mirror the spend locally. Prefer the server's
      // authoritative newBalance (real sessions) over the local sim total.
      const reusedPitch = data.deduped === true;
      if (!reusedPitch) {
        const localSpend = spendConnects(role, tier, 1);
        applyConnectsSpendBalance(
          typeof data.newBalance === "number" ? data.newBalance : localSpend.remaining,
          role,
          tier
        );
        trackEvent(GA_EVENTS.CONNECT_SPENT, { spend_reason: 'pitch', property_id: listingId, role, tier, amount: 1 });
      }

      const targetListing = publicListing || listings.find(l => l.id === listingId);
      const newPitch = {
        id: data.dealId,
        listingId,
        propertySlug: targetListing?.canonicalSlug || targetListing?.slug || null,
        title: targetListing ? targetListing.title : (data.propertyTitle || 'New Property'),
        loc: targetListing ? targetListing.loc : 'Location Masked',
        type: targetListing ? targetListing.type : 'Sourced',
        brokerName: currentUser?.name || 'ScoutIt Broker',
        brokerFirm: 'ScoutIt Pro Member',
        message,
        status: 'pending',
        timeRemaining: 'Just now',
        statusText: 'Sent Just now',
        badgeText: 'Waiting',
        myRole: "broker",
        otherPartyRole: "Owner",
        isCurrentUserBroker: true,
        isCurrentUserOwner: false,
      };

      setPitches(prev => prev.some(({ id }) => id === newPitch.id) ? prev : [newPitch, ...prev]);
      addToast(reusedPitch ? "A pitch for this property is already pending." : "Deal Initiated - 1 Connect spent", "⚡");
      return true;
    } catch (err) {
      console.error("Failed to send pitch", err);
      addToast("Failed to send pitch. Check your connection.", "❌");
      return false;
    }
  }, [currentUser, addToast, authedFetch, applyConnectsSpendBalance, listings]);

  const inviteBroker = useCallback(async (listingId, brokerName) => {
    if (!brokerName) return false;
    const heldRoles = Array.isArray(currentUser?.active_roles)
      ? currentUser.active_roles.map((r) => String(r).toLowerCase())
      : [String(currentUser?.role || "").toLowerCase()].filter(Boolean);
    const canInviteAsOwner =
      heldRoles.includes("owner") ||
      heldRoles.includes("admin") ||
      heldRoles.includes("staff");
    if (!canInviteAsOwner) {
      addToast("Activate your Property Owner workspace role to invite brokers.", "🔒");
      return false;
    }

    const role = "owner";
    const tier = (currentUser?.subscription_tier || currentUser?.tier || "starry").toLowerCase();
    // Pre-check only — local sim wallet is deducted after the server confirms
    // (same no-double-jeopardy ordering as sendPitch).
    if (getBalance(role, tier) < 1) {
      addToast("Not enough Connects to send the handshake", "◈");
      return false;
    }

    // Call the edge function for server-side Connect deduction and ledger record
    try {
      const res = await authedFetch("/api/dashboard/invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ listingId, brokerName, userId: currentUser?.id, role })
      });
      
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to process handshake");
      }

      // Server confirmed — mirror the spend locally, prefer server truth.
      const localSpend = spendConnects(role, tier, 1);
      applyConnectsSpendBalance(
        typeof data.newBalance === "number" ? data.newBalance : localSpend.remaining,
        role,
        tier
      );
      trackEvent(GA_EVENTS.CONNECT_SPENT, { spend_reason: 'handshake', property_id: listingId, role, tier, amount: 1 });

      const targetListing = listings.find(l => l.id === listingId);
      setPitches(prev => [{
        id: data.dealId,
        listingId,
        title: targetListing ? targetListing.title : 'Property',
        type: 'Advisor',
        brokerName,
        brokerFirm: 'Invited advisor',
        message: `Owner invited ${brokerName}.`,
        status: 'invited',
        statusText: 'Invited - awaiting broker',
        badgeText: 'Waiting',
        isCurrentUserBroker: false,
        isCurrentUserOwner: true
      }, ...prev]);
      addToast(`Handshake sent to ${brokerName} - 1 Connect spent`, "🤝");
      return true;
    } catch (err) {
      console.error(err);
      addToast(sanitizeError(err, "Failed to send handshake"), "❌");
      return false;
    }
  }, [currentUser, addToast, authedFetch, applyConnectsSpendBalance, listings]);

  const updatePitchStatus = useCallback(async (pitchId, newStatus) => {
    // Supabase update via Edge Function
    try {
      const res = await authedFetch("/api/dashboard/deals/update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dealId: pitchId, newStatus, userId: currentUser?.id })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update deal status");

      const statusLabelMap = {
        accepted: "Meeting Set",
        declined: "Owner Declined",
        closed: "Deal Closed",
        withdrawn: "Withdrawn",
        revoked: "Revoked",
      };

      // Optimistic UI
      setPitches(prev => prev.map(p => {
        if (p.id === pitchId) {
          return { 
            ...p, 
            status: newStatus,
            statusText: statusLabelMap[newStatus] || String(newStatus || "Updated"),
            badgeText: newStatus === 'accepted' ? 'check_circle' : ''
          };
        }
        return p;
      }));

      addToast(`Deal status updated to ${newStatus}`, "🤝");
      return true;
    } catch (err) {
      console.error(err);
      addToast(sanitizeError(err, "Failed to update deal status"), "❌");
      return false;
    }
  }, [authedFetch, currentUser, addToast]);

  const searchByRadius = useCallback((radiusKm, centerLng = DEFAULT_MAP_CENTER[0], centerLat = DEFAULT_MAP_CENTER[1]) => {
    setRadarRadius(radiusKm === "any" ? null : { radiusKm: Number(radiusKm), centerLng, centerLat });
  }, []);


  // Provider export: getCurrentTier: useCallback(
  const getCurrentTier = useCallback(() => {
    const profileTier = (currentUser?.subscription_tier || currentUser?.tier || "").toLowerCase();
    if (profileTier) return profileTier;
    return getEntitlementTier();
  }, [currentUser]);

  const userValue = useMemo(() => ({
    currentUser,
    identityResolved,
    savedIds,
    toggleSave,
    authedFetch,
  }), [currentUser, identityResolved, savedIds, toggleSave, authedFetch]);

  const walletValue = useMemo(() => ({
    connects,
    walletBreakdown,
    getCurrentTier,
    raiseQuest,
  }), [connects, walletBreakdown, getCurrentTier, raiseQuest]);

  const listingsValue = useMemo(() => ({
    listings,
    catalogue,
    intel,
    isLoading,
    isInventoryLoading,
    inventoryError,
    inventoryStats,
    publicationHold,
    isRecoveringHold,
    publicationRecoveryMessage,
    refetchInventory,
    refreshPublicationHold,
    recoverPublicationHold,
    clearPublicationRecoveryMessage,
    searchByRadius,
    updateListing,
    closeListing,
    permanentlyRemoveListing,
    publishListing,
    addListing,
    bulkAddListings,
    addConciergeListing,
    DEFAULT_MAP_CENTER,
  }), [
    listings,
    catalogue,
    intel,
    isLoading,
    isInventoryLoading,
    inventoryError,
    inventoryStats,
    publicationHold,
    isRecoveringHold,
    publicationRecoveryMessage,
    refetchInventory,
    refreshPublicationHold,
    recoverPublicationHold,
    clearPublicationRecoveryMessage,
    searchByRadius,
    updateListing,
    closeListing,
    permanentlyRemoveListing,
    publishListing,
    addListing,
    bulkAddListings,
    addConciergeListing,
  ]);

  const dealsValue = useMemo(() => ({
    pitches,
    sendPitch,
    inviteBroker,
    updatePitchStatus,
  }), [pitches, sendPitch, inviteBroker, updatePitchStatus]);

  return (
    <UserContext.Provider value={userValue}>
      <WalletContext.Provider value={walletValue}>
        <ListingsContext.Provider value={listingsValue}>
          <DealsContext.Provider value={dealsValue}>
            <NotificationsProvider
              authedFetch={authedFetch}
              currentUser={currentUser}
              apiRef={notificationsApiRef}
            >
              <DashboardCompositeBridge
                userValue={userValue}
                walletValue={walletValue}
                listingsValue={listingsValue}
                dealsValue={dealsValue}
                declarationPrompt={declarationPrompt}
                quotaSwapPrompt={quotaSwapPrompt}
                onDeclarationSubmit={(declaration) => {
                  const prompt = declarationPrompt;
                  if (!prompt) return;
                  setDeclarationPrompt(prev => prev ? { ...prev, busy: true, error: null, resolve: null } : prev);
                  if (prompt.resolve) {
                    prompt.resolve(declaration);
                  } else {
                    // Retry after a failed attempt. The original promise is already
                    // settled, so resolving it again would silently do nothing and
                    // leave the modal spinning — publish directly instead.
                    publishListing(prompt.listingId, declaration);
                  }
                }}
                onDeclarationCancel={() => {
                  const resolve = declarationPrompt?.resolve;
                  setDeclarationPrompt(null);
                  resolve?.(null);
                }}
                onQuotaSwapSubmit={(swapWithPropertyId) => {
                  const prompt = quotaSwapPrompt;
                  if (!prompt) return;
                  setQuotaSwapPrompt(prev => prev ? { ...prev, busy: true, error: null, resolve: null } : prev);
                  if (prompt.resolve) {
                    prompt.resolve(swapWithPropertyId);
                  } else {
                    publishListing(prompt.listingId, null, swapWithPropertyId);
                  }
                }}
                onQuotaSwapCancel={() => {
                  const resolve = quotaSwapPrompt?.resolve;
                  setQuotaSwapPrompt(null);
                  resolve?.(null);
                }}
              >
                {children}
              </DashboardCompositeBridge>
            </NotificationsProvider>
          </DealsContext.Provider>
        </ListingsContext.Provider>
      </WalletContext.Provider>
    </UserContext.Provider>
  );
}
