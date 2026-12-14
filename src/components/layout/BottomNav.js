"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { getStoredLiteMode, setLiteMode, LITE_MODE_EVENT } from "@/lib/liteMode";
import { getStoredSimpleMode, setSimpleMode, SIMPLE_MODE_EVENT } from "@/lib/simpleMode";
import { notifyLightModeChanged, LIGHT_MODE_EVENT } from "@/lib/lightMode";
import { trackEvent, GA_EVENTS } from "@/lib/analytics";
import { readDevelopmentMockUser } from "@/lib/developmentMock";
import RoleActivationModal from "@/components/profile/RoleActivationModal";
import { X, ShieldCheck } from "lucide-react";
import { registerMobileBackAction } from "@/lib/mobileBackStack";
import { BOTTOM_NAV_ITEMS } from "@/lib/navigationManifest";
import { canAccessDashboardWorkspace } from "@/lib/dashboardModes";
import { PROPERTY_REACTIONS_EVENT, readLocalPropertyReactions, writeLocalPropertyReactions } from "@/lib/localPropertyReactions";

// Common Icons Collection to avoid repeating SVGs
const ICONS = {
  home: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
      <polyline points="9 22 9 12 15 12 15 22"/>
    </svg>
  ),
  spaces: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="7" height="7"/>
      <rect x="14" y="3" width="7" height="7"/>
      <rect x="3" y="14" width="7" height="7"/>
      <rect x="14" y="14" width="7" height="7"/>
    </svg>
  ),
  discover: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="11" cy="11" r="8"/>
      <line x1="21" y1="21" x2="16.65" y2="16.65"/>
    </svg>
  ),
  board: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>
    </svg>
  ),
  intel: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/>
      <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>
    </svg>
  ),
  dashboard: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="18" height="18" rx="2"/>
      <line x1="3" y1="9" x2="21" y2="9"/>
      <line x1="9" y1="21" x2="9" y2="9"/>
    </svg>
  ),
  role: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
      <circle cx="12" cy="7" r="4"/>
    </svg>
  ),
  theme: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  ),
  back: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <line x1="19" y1="12" x2="5" y2="12" />
      <polyline points="12 19 5 12 12 5" />
    </svg>
  ),
  save: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
    </svg>
  ),
  inquire: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8z" />
    </svg>
  ),
  share: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="18" cy="5" r="3" />
      <circle cx="6" cy="12" r="3" />
      <circle cx="18" cy="19" r="3" />
      <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
      <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
    </svg>
  ),
  signals: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="2" />
      <path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14" />
    </svg>
  )
};

const ROLE_ICONS = {
  all: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="7" height="7"/>
      <rect x="14" y="3" width="7" height="7"/>
      <rect x="3" y="14" width="7" height="7"/>
      <rect x="14" y="14" width="7" height="7"/>
    </svg>
  ),
  buyer: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="11" cy="11" r="8"/>
      <line x1="21" y1="21" x2="16.65" y2="16.65"/>
    </svg>
  ),
  owner: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>
      <rect x="8" y="2" width="8" height="4" rx="1" ry="1"/>
    </svg>
  ),
  broker: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="7" width="20" height="14" rx="2" ry="2"/>
      <path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>
    </svg>
  ),
  provider: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="12 2 2 7 12 12 22 7 12 2"/>
      <polyline points="2 17 12 22 22 17"/>
      <polyline points="2 12 12 17 22 12"/>
    </svg>
  ),
  operator: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3"/>
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>
    </svg>
  ),
  photographer: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/>
      <circle cx="12" cy="13" r="4"/>
    </svg>
  ),
  designer: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10"/>
      <polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>
    </svg>
  ),
  researcher: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
      <polyline points="14 2 14 8 20 8"/>
      <line x1="16" y1="13" x2="8" y2="13"/>
      <line x1="16" y1="17" x2="8" y2="17"/>
      <polyline points="10 9 9 9 8 9"/>
    </svg>
  ),
  mc_enterprise: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4.93 19.07A10 10 0 0 1 2 12C2 6.48 6.48 2 12 2s10 4.48 10 10c0 2.76-1.12 5.26-2.93 7.07"/>
      <circle cx="12" cy="12" r="4"/>
      <line x1="12" y1="16" x2="12" y2="22"/>
    </svg>
  ),
  salesperson: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/>
      <circle cx="9" cy="7" r="4"/>
      <path d="M22 21v-2a4 4 0 0 0-3-3.87"/>
      <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
    </svg>
  )
};

// The 7 platform roles enumerated by ScoutIt:
// 1. Buyer / Seeker
// 2. Property Owner & Developer
// 3. Accredited Broker (PRC Licensed)
// 4. Real Estate Salesperson (Accredited under PRC Broker per R.A. 9646)
// 5. Co-Operator & Facilities
// 6. Spatial Photographer
// 7. Event & Concept Designer
const CORE_ROLES = [
  {
    id: "all",
    aliases: ["all", "unified"],
    label: "All Workspaces (Unified)",
    desc: "CRM & cross-role command pulse",
    targetRole: "all",
  },
  {
    id: "buyer",
    aliases: ["buyer", "seeker", "exploring"],
    label: "Buyer / Seeker",
    desc: "Search spaces, viewings & private board",
    targetRole: "buyer",
  },
  {
    id: "owner",
    aliases: ["owner"],
    label: "Property Owner & Developer",
    desc: "List properties, review leads & inventory",
    targetRole: "owner",
  },
  {
    id: "broker",
    aliases: ["broker"],
    label: "Accredited Broker",
    desc: "Client representation & deal pipeline (PRC)",
    targetRole: "broker",
  },
  {
    id: "salesperson",
    aliases: ["salesperson", "sales_person", "real_estate_salesperson", "agent"],
    label: "Real Estate Salesperson",
    desc: "Property sales & viewings under broker supervision",
    targetRole: "broker",
  },
  {
    id: "operator",
    aliases: ["operator", "co-operator", "operations"],
    label: "Co-Operator & Facilities",
    desc: "Space management & operations log",
    targetRole: "operator",
  },
  {
    id: "photographer",
    aliases: ["photographer"],
    label: "Spatial Photographer",
    desc: "Space photography, staging & QuestIT bounties",
    targetRole: "photographer",
  },
  {
    id: "designer",
    aliases: ["designer", "event-planner", "event designer", "concept_designer"],
    label: "Event & Concept Designer",
    desc: "Bespoke spatial concepts & event staging",
    targetRole: "designer",
  },
  {
    id: "researcher",
    aliases: ["researcher", "data-auditor", "field-researcher"],
    label: "Zoning & Land Researcher",
    desc: "Field verification, due diligence & land audits",
    targetRole: "researcher",
  },
];

const findManifestItem = (id, fallback) => {
  const match = BOTTOM_NAV_ITEMS.find((item) => item.id === id);
  return match || fallback;
};

// Reusable Action / Link Item Definitions anchored to navigationManifest
const ITEMS = {
  home:      { ...findManifestItem("home", { id: "home", href: "/", label: "Home" }), icon: ICONS.home },
  spaces:    { ...findManifestItem("spaces", { id: "spaces", href: "/property", label: "Spaces" }), icon: ICONS.spaces },
  discover:  { ...findManifestItem("discover", { id: "discover", href: "/property", label: "Discover" }), icon: ICONS.discover },
  board:     { ...findManifestItem("board", { id: "board", href: "/wishlist", label: "Board" }), icon: ICONS.board },
  intel:     { ...findManifestItem("intel", { id: "intel", href: "/stratosphere", label: "Signals" }), icon: ICONS.signals },
  dashboard: { ...findManifestItem("dashboard", { id: "dashboard", href: "/dashboard", label: "Dash" }), icon: ICONS.dashboard },
  role:      { id: "role", action: "open-role-sheet", label: "Roles", icon: ICONS.role },
  theme:     { id: "theme", action: "open-theme-sheet", label: "Theme", icon: ICONS.theme }
};

// Contextual Layout Configurations.
// 6-item quick access mobile bottom nav:
//   • Stable, predictable thumb muscle memory across all primary views.
//   • Home (Ground floor), Spaces (Directory), Intel (Briefings), Board (Saved), Dash (Workspace), Roles (Role & Workspace Switcher).
const CONTEXTS = {
  default:   [ITEMS.home, ITEMS.spaces, ITEMS.intel, ITEMS.board, ITEMS.dashboard, ITEMS.role],
  dashboard: [ITEMS.home, ITEMS.spaces, ITEMS.intel, ITEMS.board, ITEMS.dashboard, ITEMS.role],
  board:     [ITEMS.home, ITEMS.spaces, ITEMS.intel, ITEMS.board, ITEMS.dashboard, ITEMS.role],
  discover:  [ITEMS.home, ITEMS.spaces, ITEMS.intel, ITEMS.board, ITEMS.dashboard, ITEMS.role],
  spaces:    [ITEMS.home, ITEMS.spaces, ITEMS.intel, ITEMS.board, ITEMS.dashboard, ITEMS.role],
  intel:     [ITEMS.home, ITEMS.spaces, ITEMS.intel, ITEMS.board, ITEMS.dashboard, ITEMS.role]
};


export default function BottomNav() {
  const pathname = usePathname();
  const router = useRouter();
  const [themeSheetOpen, setThemeSheetOpen] = useState(false);
  const [roleSheetOpen, setRoleSheetOpen] = useState(false);
  const [currentMode, setCurrentMode] = useState("dark");
  const [lite, setLite] = useState(false);
  const [simple, setSimple] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [shareToast, setShareToast] = useState("");
  const [activeUserRoles, setActiveUserRoles] = useState(["buyer"]);
  const [activatingRole, setActivatingRole] = useState(null);

  const isDashboard = Boolean(pathname?.startsWith("/dashboard"));
  const [isNavExpanded, setIsNavExpanded] = useState(true);
  const [openedByUser, setOpenedByUser] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const navTouchStartY = useRef(0);
  const isNavDragging = useRef(false);

  useEffect(() => {
    const handleUnread = (e) => {
      if (typeof e?.detail?.count === "number") {
        setUnreadCount(e.detail.count);
      }
    };
    window.addEventListener("scoutit:unread-inbox-count", handleUnread);
    return () => window.removeEventListener("scoutit:unread-inbox-count", handleUnread);
  }, []);

  // First-minute onboarding logic: The navigation starts expanded so users learn it exists.
  // After 60 seconds (1 minute), it automatically tucks down into the glowing pulsating gold line.
  useEffect(() => {
    setOpenedByUser(false);
    setIsNavExpanded(true);
    const autoTuckTimer = setTimeout(() => {
      setIsNavExpanded(false);
    }, 60000); // 1 minute auto-tuck
    return () => clearTimeout(autoTuckTimer);
  }, [pathname]);

  // Broadcast state to sync FAB positioning in page.js
  useEffect(() => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("scoutit:bottom-nav-state", {
          detail: { expanded: isNavExpanded },
        })
      );
    }
  }, [isNavExpanded]);

  // Auto-fade / tuck bottom nav on downward scroll to prevent dashboard clutter
  useEffect(() => {
    let lastScrollY = window.scrollY;
    const handleScroll = () => {
      const currentScrollY = window.scrollY;
      if (currentScrollY > lastScrollY && currentScrollY > 40) {
        setIsNavExpanded(false);
      }
      lastScrollY = currentScrollY;
    };
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  // The automatic first-minute preview must leave browser history alone.
  useEffect(() => {
    if (openedByUser && isNavExpanded && isDashboard) {
      return registerMobileBackAction(() => {
        setIsNavExpanded(false);
      }, { action: "bottom_nav_tuck" });
    }
  }, [openedByUser, isNavExpanded, isDashboard]);

  const expandNavigation = useCallback(() => {
    setOpenedByUser(true);
    setIsNavExpanded(true);
  }, []);

  const handleNavTouchStart = useCallback((e) => {
    if (e.touches && e.touches.length === 1) {
      navTouchStartY.current = e.touches[0].clientY;
      isNavDragging.current = true;
    }
  }, []);

  const handleNavTouchMove = useCallback((e) => {
    if (!isNavDragging.current) return;
    if (e.cancelable) {
      e.preventDefault();
    }
  }, []);

  const handleNavTouchEnd = useCallback((e) => {
    if (!isNavDragging.current) return;
    isNavDragging.current = false;
    if (e.changedTouches && e.changedTouches.length === 1) {
      const deltaY = e.changedTouches[0].clientY - navTouchStartY.current;
      // Dragging UP (deltaY < -15) opens bottom nav
      if (deltaY < -15 && !isNavExpanded) {
        expandNavigation();
      }
      // Dragging DOWN (deltaY > 15) collapses bottom nav
      else if (deltaY > 15 && isNavExpanded) {
        setIsNavExpanded(false);
      }
    }
  }, [isNavExpanded, expandNavigation]);

  // Back button integration: close sheets if open instead of kicking user home
  useEffect(() => {
    if (roleSheetOpen) {
      return registerMobileBackAction(() => {
        setRoleSheetOpen(false);
      }, { action: "role_sheet" });
    }
  }, [roleSheetOpen]);

  useEffect(() => {
    if (themeSheetOpen) {
      return registerMobileBackAction(() => {
        setThemeSheetOpen(false);
      }, { action: "theme_sheet" });
    }
  }, [themeSheetOpen]);

  useEffect(() => {
    let active = true;

    async function resolveUserRoles() {
      try {
        // 1. Authoritative check: Supabase Auth session & user_profiles
        const { supabase } = await import("@/lib/supabaseClient");
        if (supabase?.auth?.getSession) {
          const { data } = await supabase.auth.getSession();
          const sbUser = data?.session?.user;
          if (sbUser) {
            const { data: profile } = await supabase
              .from("user_profiles")
              .select("active_roles, role, primary_mode")
              .eq("id", sbUser.id)
              .maybeSingle();

            if (active && profile) {
              const roles = [];
              if (Array.isArray(profile.active_roles)) {
                roles.push(...profile.active_roles);
              }
              if (profile.role && !roles.includes(profile.role)) {
                roles.push(profile.role);
              }
              if (profile.primary_mode && !roles.includes(profile.primary_mode)) {
                roles.push(profile.primary_mode);
              }
              if (roles.length > 0) {
                setActiveUserRoles(roles);
                return;
              }
            }
          }
        }

        // 2. Client fallback / cached user
        const raw = localStorage.getItem("scoutit_user");
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed?.tags) && parsed.tags.length > 0) {
            if (active) setActiveUserRoles(parsed.tags);
            return;
          }
          if (Array.isArray(parsed?.active_roles) && parsed.active_roles.length > 0) {
            if (active) setActiveUserRoles(parsed.active_roles);
            return;
          }
          if (parsed?.role) {
            if (active) setActiveUserRoles([parsed.role]);
            return;
          }
        }

        // 3. Localhost development mock
        const devUser = readDevelopmentMockUser(localStorage, {
          nodeEnv: process.env.NODE_ENV,
          hostname: typeof window !== "undefined" ? window.location.hostname : "",
        });
        if (devUser?.tags && Array.isArray(devUser.tags)) {
          if (active) setActiveUserRoles(devUser.tags);
          return;
        }
      } catch {}

      if (active) setActiveUserRoles(["buyer"]);
    }

    resolveUserRoles();

    window.addEventListener("scoutit:profile-updated", resolveUserRoles);
    window.addEventListener("storage", resolveUserRoles);
    window.addEventListener("focus", resolveUserRoles);

    let authSub = null;
    import("@/lib/supabaseClient").then(({ supabase }) => {
      if (supabase?.auth?.onAuthStateChange) {
        const { data: { subscription } } = supabase.auth.onAuthStateChange(() => {
          resolveUserRoles();
        });
        authSub = subscription;
      }
    });

    return () => {
      active = false;
      window.removeEventListener("scoutit:profile-updated", resolveUserRoles);
      window.removeEventListener("storage", resolveUserRoles);
      window.removeEventListener("focus", resolveUserRoles);
      if (authSub?.unsubscribe) authSub.unsubscribe();
    };
  }, []);

  const isAdmin = activeUserRoles.some((r) =>
    ["admin", "staff"].includes(String(r).toLowerCase().trim())
  );

  const isRoleActive = (roleDef) => {
    // Platform administrators hold and have access to all workspaces & roles
    if (isAdmin) return true;
    if (roleDef.id === "all") {
      return canAccessDashboardWorkspace("all", activeUserRoles);
    }

    return activeUserRoles.some((r) => {
      const lower = String(r).toLowerCase().trim();
      if (["admin", "staff"].includes(lower)) return true;
      if (roleDef.aliases.includes(lower) || roleDef.id === lower) return true;
      if (lower === "provider" && (roleDef.id === "photographer" || roleDef.id === "designer" || roleDef.id === "researcher" || roleDef.targetRole === "provider")) {
        return true;
      }
      return false;
    });
  };

  const [currentWorkspaceRole, setCurrentWorkspaceRole] = useState("buyer");

  useEffect(() => {
    const resolveCurrentRole = () => {
      try {
        if (typeof window !== "undefined") {
          const params = new URLSearchParams(window.location.search);
          const qRole = params.get("role") || params.get("mode");
          if (qRole) {
            setCurrentWorkspaceRole(qRole.toLowerCase().trim());
            return;
          }
          const persistedRole = localStorage.getItem("scoutit_active_workspace_role");
          if (persistedRole) {
            setCurrentWorkspaceRole(String(persistedRole).toLowerCase().trim());
            return;
          }
          const saved = JSON.parse(localStorage.getItem("scoutit_user") || "{}");
          if (saved.primaryMode) {
            setCurrentWorkspaceRole(String(saved.primaryMode).toLowerCase().trim());
          }
        }
      } catch {}
    };
    resolveCurrentRole();

    const onSwitch = (e) => {
      if (e?.detail?.role) {
        setCurrentWorkspaceRole(String(e.detail.role).toLowerCase().trim());
      }
    };
    window.addEventListener("scoutit:switch-workspace", onSwitch);
    window.addEventListener("scoutit:workspace-changed", onSwitch);
    window.addEventListener("popstate", resolveCurrentRole);
    return () => {
      window.removeEventListener("scoutit:switch-workspace", onSwitch);
      window.removeEventListener("scoutit:workspace-changed", onSwitch);
      window.removeEventListener("popstate", resolveCurrentRole);
    };
  }, [pathname]);

  const isCurrentWorkspace = (roleDef) => {
    const activeTarget = String(currentWorkspaceRole).toLowerCase().trim();
    if (roleDef.id === activeTarget) return true;
    if (activeTarget === "provider") {
      return roleDef.id === "photographer";
    }
    if (roleDef.targetRole === activeTarget && !["provider", "broker"].includes(activeTarget)) return true;
    if (Array.isArray(roleDef.aliases) && roleDef.aliases.includes(activeTarget)) return true;
    return false;
  };

  const activeRoles = CORE_ROLES.filter((r) => isRoleActive(r));
  const availableRoles = CORE_ROLES.filter((r) => !isRoleActive(r));

  const handleRoleSelect = (roleKey) => {
    setRoleSheetOpen(false);
    setCurrentWorkspaceRole(roleKey);
    try {
      localStorage.setItem("scoutit_active_workspace_role", roleKey);
    } catch {}
    if (pathname === "/dashboard") {
      window.dispatchEvent(new CustomEvent("scoutit:switch-workspace", { detail: { role: roleKey } }));
      try {
        const url = new URL(window.location.href);
        url.searchParams.set("role", roleKey);
        window.history.replaceState(null, "", url.toString());
      } catch {}
    } else {
      router.push(`/dashboard?role=${encodeURIComponent(roleKey)}`);
    }
  };

  useEffect(() => {
    const handleOpenTheme = () => setThemeSheetOpen(true);
    window.addEventListener("scoutit:open-theme-sheet", handleOpenTheme);
    return () => window.removeEventListener("scoutit:open-theme-sheet", handleOpenTheme);
  }, []);

  useEffect(() => {
    const handleOpenRoleSheet = () => setRoleSheetOpen(true);
    window.addEventListener("scoutit:open-role-sheet", handleOpenRoleSheet);
    return () => window.removeEventListener("scoutit:open-role-sheet", handleOpenRoleSheet);
  }, []);

  // On a single property page (/property/<slug>) the bar becomes an ACTION bar
  // — the page's real jobs (save, inquire, share) under the thumb, not nav links.
  const propertyMatch = pathname.match(/^\/property\/([^/]+)\/?$/);
  const propSlug = propertyMatch ? propertyMatch[1] : null;

  useEffect(() => {
    const syncDisplayPrefs = () => {
      const legacy = localStorage.getItem("scoutit_accessibility_mode") === "high-contrast" ? "high-contrast" : null;
      const requestedMode = localStorage.getItem("scoutit_display_mode") || legacy || "dark";
      setCurrentMode(requestedMode);
      setLite(getStoredLiteMode());
      setSimple(getStoredSimpleMode());
    };
    syncDisplayPrefs();
    setMounted(true);
    window.addEventListener(SIMPLE_MODE_EVENT, syncDisplayPrefs);
    window.addEventListener(LITE_MODE_EVENT, syncDisplayPrefs);
    window.addEventListener(LIGHT_MODE_EVENT, syncDisplayPrefs);
    window.addEventListener("storage", syncDisplayPrefs);
    return () => {
      window.removeEventListener(SIMPLE_MODE_EVENT, syncDisplayPrefs);
      window.removeEventListener(LITE_MODE_EVENT, syncDisplayPrefs);
      window.removeEventListener(LIGHT_MODE_EVENT, syncDisplayPrefs);
      window.removeEventListener("storage", syncDisplayPrefs);
    };
  }, []);

  // Reflect whether this property is already saved to the Ledger. Saves are stored
  // in `scoutit_reactions` as a reaction of type "Save" — same format ReactionButtons
  // uses, so the bar and the on-page save buttons stay in sync via shared storage.
  useEffect(() => {
    if (!propSlug) return;
    const refresh = () => {
      try {
        const match = readLocalPropertyReactions().find((i) => i?.property_id === propSlug);
        setIsSaved(match?.reaction_type === "Save");
      } catch {
        setIsSaved(false);
      }
    };
    refresh();
    window.addEventListener(PROPERTY_REACTIONS_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(PROPERTY_REACTIONS_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, [propSlug]);

  const toggleSave = () => {
    if (!propSlug) return;
    try {
      let arr = JSON.parse(localStorage.getItem("scoutit_reactions") || "[]");
      if (!Array.isArray(arr)) arr = [];
      const idx = arr.findIndex((i) => i.property_id === propSlug);
      const alreadySaved = idx > -1 && arr[idx].reaction_type === "Save";
      if (alreadySaved) {
        arr.splice(idx, 1);
      } else {
        const heading = document.querySelector("h1");
        const title = heading ? [...heading.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join("").trim() : "";
        const previous = idx > -1 ? arr[idx] : null;
        const item = { ...previous, property_id: propSlug, property_title: previous?.property_title || title || propSlug, category: previous?.category || "", city: previous?.city || "", reaction_type: "Save", is_broker: false, timestamp: Date.now() };
        if (idx > -1) arr[idx] = item; else arr.push(item);
      }
      writeLocalPropertyReactions(arr);
      if (!alreadySaved) {
        // A-146: same tap funnel as ReactionButtons — local save confirmed.
        trackEvent(GA_EVENTS.REACTION_TAPPED, { property_id: propSlug });
        fetch("/api/reactions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ property_id: propSlug, reaction_type: "Save" }) }).catch(() => {});
      }
    } catch {
      /* localStorage unavailable — leave state unchanged */
    }
  };

  // Copy text with the modern API, falling back to a legacy textarea+execCommand
  // for browsers/contexts where the Clipboard API is blocked. Returns success.
  const copyLink = async (text) => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      /* fall through to legacy path */
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  };

  // ── Share (fixed 2026-08-13) ──────────────────────────────────────────────
  // This button used to be the ONLY Share reachable on a phone — the curated
  // one in "Your Move" is `hidden md:block`, measured invisible at 375×812 —
  // and it bypassed the entire curated engine: it never imported
  // shareBriefing.js, and it scraped `document.querySelector("h1")` for a title
  // instead of using the property data it was sharing. Most Philippine traffic
  // is mobile, so in practice almost nobody ever saw the briefing copy.
  //
  // BottomNav is a global layout component and holds no property data, so it
  // asks rather than guesses. It dispatches the same kind of global event
  // already used for Inquire; the property flow (CommercialFlow /
  // ResidentialFlow / UnitMasterPage) owns the property object, runs the
  // curated path, and flips `detail.handled`.
  //
  // Two properties of that handshake matter:
  //   • CustomEvent listeners run synchronously, so `handled` is readable on
  //     the next line.
  //   • The flows register the listener ONLY for non-sample listings, which is
  //     how the `{!d.is_sample && ...}` rule survives the move. A sample
  //     listing leaves `handled` false and falls through to the bare link
  //     below — exactly the old behaviour, which is what samples should get.
  const handleShare = async () => {
    const url = typeof window !== "undefined" ? window.location.href : "";

    const detail = { handled: false };
    window.dispatchEvent(new CustomEvent("scoutit:property-share", { detail }));
    if (detail.handled) return;

    // No curated handler (sample listing, or a property page shape that does
    // not own share copy): degrade to the link, and say what happened.
    const ok = await copyLink(url);
    setShareToast(ok ? "Link copied" : "Couldn't copy: long-press the address bar");
    setTimeout(() => setShareToast(""), 2400);
  };

  const openInquiry = () => {
    window.dispatchEvent(new CustomEvent("scoutit:property-inquire"));
  };

  const toggleLite = () => {
    const next = !lite;
    setLite(next);
    setLiteMode(next);
    // A-146: mode-switch measurement (Simple vs Pro experiment needs it).
    trackEvent(GA_EVENTS.DISPLAY_MODE_SWITCHED, { axis: "performance", mode: next ? "lite-on" : "lite-off" });
  };

  // A-146: the sheet promised Guide / Dark / High Contrast / Lite / Simple
  // (Header's accessible name) but offered no Simple toggle. Same reading
  // level as the desktop panel — fewer words, nothing removed.
  const toggleSimple = () => {
    const next = !simple;
    setSimple(next);
    setSimpleMode(next);
    trackEvent(GA_EVENTS.DISPLAY_MODE_SWITCHED, { axis: "density", mode: next ? "simple-on" : "simple-off" });
  };

  const changeMode = (m) => {
    setCurrentMode(m);
    document.body.classList.remove("high-contrast", "light-mode");
    if (m === "high-contrast") document.body.classList.add("high-contrast");
    if (m === "light") document.body.classList.add("light-mode");
    // Tell canvas-based visuals to tear down / rebuild immediately.
    // A WebGL shader cannot read a CSS variable, so the hero has to be
    // told in JS rather than restyled (§62).
    notifyLightModeChanged();
    localStorage.setItem("scoutit_display_mode", m);
    setTimeout(() => setThemeSheetOpen(false), 300);
  };

  // Determine active item — exact match for home, prefix match for others
  const isActive = (href) => {
    if (href === "/") return pathname === "/";
    if (href === "/stratosphere") return pathname.startsWith("/stratosphere") || pathname.startsWith("/intel");
    return pathname.startsWith(href);
  };

  // Determine which configuration to use based on the current path
  let itemsToRender = CONTEXTS.default;
  if (pathname.startsWith("/dashboard")) itemsToRender = CONTEXTS.dashboard;
  else if (pathname.startsWith("/wishlist")) itemsToRender = CONTEXTS.board;
  else if (pathname.startsWith("/discover")) itemsToRender = CONTEXTS.discover;
  else if (pathname.startsWith("/property")) itemsToRender = CONTEXTS.spaces;
  else if (pathname.startsWith("/intel") || pathname.startsWith("/stratosphere")) itemsToRender = CONTEXTS.intel;

  if (!mounted) return null;

  // ── Property action bar (single property page) ──
  if (propSlug) {
    return (
      <>
        <nav className="bottom-nav property-actions" aria-label="Property actions">
          <Link href="/property" className="bottom-nav-item" aria-label="Back to all spaces">
            <span className="bottom-nav-icon">{ICONS.back}</span>
            <span className="bottom-nav-label">Spaces</span>
          </Link>
          <button
            className={`bottom-nav-item${isSaved ? " active" : ""}`}
            onClick={toggleSave}
            aria-pressed={isSaved}
            aria-label={isSaved ? "Saved to your board" : "Save to your board"}
          >
            <span className="bottom-nav-icon">{ICONS.save}</span>
            <span className="bottom-nav-label">{isSaved ? "Saved" : "Save"}</span>
          </button>
          <button className="bottom-nav-item primary" onClick={openInquiry} aria-label="Inquire about this space">
            <span className="bottom-nav-icon">{ICONS.inquire}</span>
            <span className="bottom-nav-label">Inquire</span>
          </button>
          <button className="bottom-nav-item" onClick={handleShare} aria-label="Share this space">
            <span className="bottom-nav-icon">{ICONS.share}</span>
            <span className="bottom-nav-label">Share</span>
          </button>
          <Link href="/" className="bottom-nav-item" aria-label="Home">
            <span className="bottom-nav-icon">{ICONS.home}</span>
            <span className="bottom-nav-label">Home</span>
          </Link>
        </nav>
        {shareToast && <div className="bottom-nav-toast" role="status" aria-live="polite">{shareToast}</div>}
      </>
    );
  }

  return (
    <>
      {/* ── DRAGGABLE UP / AUTO-FADE MOBILE BOTTOM QUICK ACCESS ── */}
      <div
        className={`bottom-nav-mobile-container fixed inset-x-0 bottom-0 z-[900] transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] select-none md:hidden ${
          isNavExpanded ? "translate-y-0" : "translate-y-[calc(100%-18px)]"
        }`}
        style={{ overscrollBehaviorY: "contain" }}
        role="region"
        aria-label="Bottom Navigation Drawer"
      >
        {/* Glowing Pulsating Golden Line Handle (1-Tap & Drag Up) */}
        <button
          type="button"
          onClick={() => isNavExpanded ? setIsNavExpanded(false) : expandNavigation()}
          onTouchStart={handleNavTouchStart}
          onTouchMove={handleNavTouchMove}
          onTouchEnd={handleNavTouchEnd}
          aria-expanded={isNavExpanded}
          aria-label={isNavExpanded ? "Collapse navigation bar" : "Expand navigation bar"}
          className="w-full min-h-[44px] flex items-center justify-center py-2 bg-surface/95 border-t border-surface-variant/40 backdrop-blur-2xl cursor-pointer select-none active:scale-[0.99] touch-none shadow-[0_-8px_20px_rgba(0,0,0,0.5)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-gold-accent group"
        >
          <div className="relative flex items-center justify-center">
            <div className="w-14 h-1.5 rounded-full bg-gold-accent transition-all duration-300 group-hover:w-20 shadow-[0_0_12px_rgba(var(--accent-rgb),0.75)] animate-pulse" />
            {unreadCount > 0 && !isNavExpanded && (
              <span
                className="absolute -right-6 px-1.5 py-0.5 min-w-[18px] h-4 rounded-full bg-gold-accent text-background font-mono text-[12px] font-bold leading-none flex items-center justify-center shadow-[0_0_8px_rgba(var(--accent-rgb),0.6)]"
                aria-label={`${unreadCount} unread items`}
              >
                {unreadCount > 99 ? "99+" : unreadCount}
              </span>
            )}
          </div>
        </button>

        {/* Universal 6-Item Bottom Navigation Bar */}
        <nav
          className={`bottom-nav !static !flex !border-t-0 !pt-0.5 transition-opacity duration-300 ${
            isNavExpanded ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
          }`}
          aria-label="Main navigation"
        >
          {itemsToRender.map((item) => {
            const active = item.href ? isActive(item.href) : false;

            const content = (
              <>
                <span className="bottom-nav-icon">{item.icon}</span>
                <span className="bottom-nav-label">{item.label}</span>
                {active && <span className="bottom-nav-dot" aria-hidden="true" />}
              </>
            );

            if (item.href) {
              return (
                <Link
                  key={item.id || item.href}
                  href={item.href}
                  className={`bottom-nav-item${active ? " active" : ""}`}
                  aria-current={active ? "page" : undefined}
                  aria-label={`Bottom Nav: ${item.label}`}
                >
                  {content}
                </Link>
              );
            }

            return (
              <button
                key={item.id}
                className="bottom-nav-item"
                aria-label={`Bottom Nav: ${item.label}`}
                onClick={() => {
                  if (item.action === "open-role-sheet") {
                    setRoleSheetOpen(true);
                  } else if (item.action === "scoutit:open-mobile-menu") {
                    const detail = { handled: false };
                    window.dispatchEvent(new CustomEvent("scoutit:open-mobile-menu", { detail }));
                    if (!detail.handled) {
                      setRoleSheetOpen(true);
                    }
                  } else if (item.action === "open-theme-sheet") {
                    setThemeSheetOpen(true);
                  }
                }}
              >
                {content}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Theme Action Sheet */}
      {themeSheetOpen && (
        <div className="theme-sheet-overlay" onClick={() => setThemeSheetOpen(false)}>
          <div className="theme-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="theme-sheet-header">
              <span className="theme-sheet-title">Help & Display</span>
              <button className="theme-sheet-close" onClick={() => setThemeSheetOpen(false)} aria-label="Close">✕</button>
            </div>

            <div className="theme-sheet-options">
              {[
                { key: "dark", label: "Dark Mode", dotClass: "bg-surface border-on-surface/20" },
                { key: "light", label: "Light / White Lens", dotClass: "bg-surface-bright border-on-surface/20" },
                { key: "high-contrast", label: "High Contrast", dotClass: "bg-gold-accent border-gold-accent/40" },
              ].map(({ key, label, dotClass }) => (
                <button
                  key={key}
                  className={`theme-option ${currentMode === key ? "active" : ""}`}
                  onClick={() => changeMode(key)}
                  aria-pressed={currentMode === key}
                >
                  <div className={`w-5 h-5 rounded-full border-[1.5px] ${dotClass}`} />
                  <div className="theme-text">
                    <div className="theme-label">{label}</div>
                  </div>
                  {currentMode === key && <span className="theme-check">✓</span>}
                </button>
              ))}
            </div>

            {/* Lite Mode — stops all animations so low-end phones don't lag */}
            <button
              className={`w-full flex items-center gap-3 text-left mt-2 p-3 rounded-lg border cursor-pointer transition-colors ${lite ? "bg-gold-accent/10 border-gold-accent/30" : "bg-on-surface/[0.025] border-on-surface/10"}`}
              onClick={toggleLite}
              aria-pressed={lite}
            >
              <div className="flex-1">
                <div className="theme-label">Lite Mode <span className="text-text-secondary font-normal">· Turns off animations</span></div>
              </div>
              <span className={`shrink-0 w-10 h-[22px] rounded-full border relative transition-colors ${lite ? "bg-gold-accent border-gold-accent" : "bg-on-surface/10 border-on-surface/20"}`} aria-hidden="true">
                <span className={`absolute top-[2px] left-[2px] w-4 h-4 rounded-full bg-background transition-transform duration-200 ease-out ${lite ? "translate-x-[18px]" : ""}`} />
              </span>
            </button>

            {/* Simple Mode — fewer words, nothing removed (A-083) */}
            <button
              className={`w-full flex items-center gap-3 text-left mt-2 p-3 rounded-lg border cursor-pointer transition-colors ${simple ? "bg-gold-accent/10 border-gold-accent/30" : "bg-on-surface/[0.025] border-on-surface/10"}`}
              onClick={toggleSimple}
              aria-pressed={simple}
            >
              <div className="flex-1">
                <div className="theme-label">Simple Mode <span className="text-text-secondary font-normal">· Shorter copy</span></div>
              </div>
              <span className={`shrink-0 w-10 h-[22px] rounded-full border relative transition-colors ${simple ? "bg-gold-accent border-gold-accent" : "bg-on-surface/10 border-on-surface/20"}`} aria-hidden="true">
                <span className={`absolute top-[2px] left-[2px] w-4 h-4 rounded-full bg-background transition-transform duration-200 ease-out ${simple ? "translate-x-[18px]" : ""}`} />
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Role / Workspace Action Sheet */}
      {roleSheetOpen && (
        <div className="theme-sheet-overlay" onClick={() => setRoleSheetOpen(false)}>
          <div className="theme-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="theme-sheet-header">
              <div>
                <span className="theme-sheet-title">Workspaces &amp; Roles</span>
                <span className="block font-mono text-xs uppercase tracking-widest text-text-muted mt-0.5">
                  Switch or add your active view
                </span>
              </div>
              <button
                className="theme-sheet-close flex items-center justify-center"
                onClick={() => setRoleSheetOpen(false)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            {/* Active Workspace Status Banner */}
            <div className="mx-3 mb-3 p-3 rounded-xl bg-gold-accent/10 border border-gold-accent/30 flex items-center justify-between">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-2.5 h-2.5 rounded-full bg-gold-accent animate-pulse shrink-0" />
                <div className="min-w-0">
                  <span className="font-mono text-xs uppercase tracking-wider text-text-muted block">Current Workspace</span>
                  <span className="font-working-title text-sm font-bold text-gold-bright truncate block">
                    {CORE_ROLES.find((r) => isCurrentWorkspace(r))?.label || (String(currentWorkspaceRole).toLowerCase().trim() === "mc_enterprise" ? "Enterprise Console" : "Workspace")}
                  </span>
                </div>
              </div>
              <span className="shrink-0 whitespace-nowrap font-mono text-xs font-bold uppercase tracking-wider text-background bg-gold-accent px-2 py-0.5 rounded shadow-[0_0_8px_rgba(var(--accent-rgb),0.4)]">
                ACTIVE
              </span>
            </div>

            {isAdmin && (
              <div className="mx-3 mb-3 px-3 py-2 rounded-lg bg-surface-alt/70 border border-surface-variant flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ShieldCheck size={14} className="text-gold-accent shrink-0" />
                  <span className="font-mono text-xs uppercase tracking-wider text-gold-accent font-semibold">
                    Staff Privileges · All Workspaces Unlocked
                  </span>
                </div>
                <span className="font-mono text-xs uppercase text-text-muted">Master Admin</span>
              </div>
            )}

            {/* Section 1: Active Roles (User already has) */}
            <div className="px-3 pb-2 pt-1 flex items-center justify-between">
              <span className="font-mono text-xs uppercase tracking-widest text-gold-accent font-semibold flex items-center gap-1.5">
                Switch Active Role ({activeRoles.length})
              </span>
              <span className="font-mono text-xs uppercase tracking-wider text-text-muted">
                Tap to open
              </span>
            </div>

            <div className="flex flex-col gap-2 px-1">
              {activeRoles.map((role) => {
                const isCurrent = isCurrentWorkspace(role);
                return (
                  <button
                    key={role.id}
                    type="button"
                    onClick={() => {
                      if (isCurrent) {
                        setRoleSheetOpen(false);
                      } else {
                        handleRoleSelect(role.id);
                      }
                    }}
                    className={`w-full flex items-center gap-3 p-3 rounded-xl border text-left transition-all duration-200 active:scale-[0.99] touch-manipulation min-h-[58px] ${
                      isCurrent
                        ? "border-gold-accent bg-gold-accent/15 shadow-[0_0_15px_rgba(var(--accent-rgb),0.15)] ring-1 ring-gold-accent/40"
                        : "border-surface-variant/80 bg-surface/50 hover:border-gold-accent/40 hover:bg-gold-accent/5"
                    }`}
                  >
                    <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                      isCurrent
                        ? "bg-gold-accent text-background"
                        : "bg-surface-alt border border-surface-variant text-gold-accent"
                    }`}>
                      {ROLE_ICONS[role.id]}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className={`text-sm font-semibold truncate ${isCurrent ? "text-gold-bright font-bold" : "text-text-primary"}`}>
                          {role.label}
                        </span>
                        {isCurrent ? (
                          <span className="shrink-0 whitespace-nowrap font-mono text-xs font-bold uppercase tracking-wider text-background bg-gold-accent px-2 py-0.5 rounded shadow-[0_0_8px_rgba(var(--accent-rgb),0.4)]">
                            CURRENT
                          </span>
                        ) : (
                          <span className="shrink-0 whitespace-nowrap font-mono text-xs font-semibold uppercase tracking-wider text-gold-accent px-2 py-0.5 rounded border border-gold-accent/30 bg-gold-accent/10 hover:bg-gold-accent hover:text-black transition">
                            OPEN
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-text-secondary leading-snug line-clamp-1 mt-0.5">
                        {role.desc}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Section 2: Available Roles (To Add or Increase) */}
            {availableRoles.length > 0 && (
              <div className="mt-4 pt-3 border-t border-surface-variant">
                <div className="px-3 pb-2 flex items-center justify-between">
                  <span className="font-mono text-xs uppercase tracking-wider text-text-secondary font-semibold">
                    Available Roles to Add ({availableRoles.length})
                  </span>
                  <Link
                    href="/settings#account"
                    scroll={false}
                    onClick={(e) => {
                      setRoleSheetOpen(false);
                      if (pathname === "/settings") {
                        e.preventDefault();
                        const el = document.getElementById("account");
                        if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
                        window.history.replaceState(null, "", "#account");
                      }
                    }}
                    className="font-mono text-xs uppercase tracking-wider text-gold-accent hover:underline"
                  >
                    Manage in Settings →
                  </Link>
                </div>
                <div className="flex flex-col gap-2 px-1">
                  {availableRoles.map((role) => (
                    <button
                      key={role.id}
                      type="button"
                      onClick={() => {
                        setRoleSheetOpen(false);
                        setActivatingRole(role.id);
                      }}
                      className="w-full flex items-center gap-3 p-3 rounded-xl border border-surface-variant/60 bg-surface/30 hover:border-gold-accent/30 hover:bg-gold-accent/5 text-left transition-all duration-200 active:scale-[0.99] touch-manipulation min-h-[58px]"
                    >
                      <div className="w-9 h-9 rounded-lg bg-surface-alt border border-surface-variant flex items-center justify-center text-text-muted shrink-0">
                        {ROLE_ICONS[role.id]}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-medium text-text-secondary truncate">
                            {role.label}
                          </span>
                          <span className="shrink-0 whitespace-nowrap font-mono text-xs uppercase tracking-wider text-gold-accent px-2 py-0.5 rounded bg-gold-accent/10 border border-gold-accent/30 hover:bg-gold-accent hover:text-black transition">
                            + Add Role
                          </span>
                        </div>
                        <p className="text-xs text-text-muted leading-snug line-clamp-1 mt-0.5">
                          {role.desc}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Quick Actions & Settings Bridge */}
            <div className="flex flex-col gap-2 pt-4 mt-4 border-t border-surface-variant">
              <Link
                href="/settings#account"
                scroll={false}
                className="flex items-center justify-center min-h-[44px] px-3 py-2 rounded-lg bg-gold-accent/10 border border-gold-accent/40 text-xs font-mono uppercase tracking-wider text-gold-accent hover:bg-gold-accent hover:text-black transition-all font-semibold active:scale-[0.98]"
                onClick={(e) => {
                  setRoleSheetOpen(false);
                  if (pathname === "/settings") {
                    e.preventDefault();
                    const el = document.getElementById("account");
                    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
                    window.history.replaceState(null, "", "#account");
                  }
                }}
              >
                Manage roles in Settings →
              </Link>
              <div className="px-3 pt-2 pb-0.5">
                <span className="font-mono text-xs uppercase tracking-wider text-text-muted">Quick Workspace Tools</span>
              </div>
              <div className="grid grid-cols-2 gap-2 px-1">
                <Link
                  href="/dashboard/crm"
                  className="flex items-center justify-center min-h-[44px] px-3 py-2 rounded-lg bg-surface-alt/50 border border-surface-variant text-xs font-mono uppercase tracking-wider text-text-secondary hover:text-gold-accent hover:border-gold-accent transition text-center"
                  onClick={() => setRoleSheetOpen(false)}
                >
                  Pipeline (CRM) →
                </Link>
                <Link
                  href="/dashboard/inbox"
                  className="flex items-center justify-center min-h-[44px] px-3 py-2 rounded-lg bg-surface-alt/50 border border-surface-variant text-xs font-mono uppercase tracking-wider text-text-secondary hover:text-gold-accent hover:border-gold-accent transition text-center"
                  onClick={() => setRoleSheetOpen(false)}
                >
                  Deal Rooms →
                </Link>
              </div>
              {activeUserRoles.some((r) =>
                ["mc_enterprise", "admin", "staff"].includes(String(r).toLowerCase().trim())
              ) && (
                <Link
                  href="/dashboard?role=mc_enterprise"
                  className="flex items-center justify-center min-h-[44px] px-3 py-2 rounded-lg bg-surface-alt/30 border border-surface-variant/80 text-xs font-mono uppercase tracking-wider text-text-muted hover:text-gold-accent transition text-center mt-1"
                  onClick={() => {
                    setRoleSheetOpen(false);
                    handleRoleSelect("mc_enterprise");
                  }}
                >
                  Enterprise Console (Preview)
                </Link>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Role Activation Modal */}
      <RoleActivationModal
        role={activatingRole}
        isOpen={!!activatingRole}
        onClose={() => setActivatingRole(null)}
        onSuccess={(newRole) => {
          handleRoleSelect(newRole);
        }}
      />
    </>
  );
}
