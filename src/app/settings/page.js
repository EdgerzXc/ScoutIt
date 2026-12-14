"use client";

import { useState, useEffect, useRef } from "react";
import { getUser, signOut } from "@/lib/authClient";
import { useRouter } from "next/navigation";
import Link from "next/link";
import styles from "./page.module.css";
import AtmosphereBackground from "@/components/ui/AtmosphereBackground";
import InfoTip from "@/components/ui/InfoTip";
import {
  Camera,
  Search,
  Lock,
  ArrowLeft,
  ArrowRight,
  ShieldCheck,
  CheckCircle2,
  Building2,
  Handshake,
  Briefcase,
  KeyRound,
  Palette,
  FileSearch,
  Moon,
  Sun,
  Eye,
} from "lucide-react";
import RoleActivationModal from "@/components/profile/RoleActivationModal";
import { supabase } from "@/lib/supabaseClient";
import PrivacyShieldPanel from "@/components/profile/PrivacyShieldPanel";
import NotificationPreferencesPanel from "@/components/profile/NotificationPreferencesPanel";
import DeleteAccountPanel from "@/components/profile/DeleteAccountPanel";
import PlanPanel from "@/components/profile/PlanPanel";
import { getCurrentTier } from "@/lib/entitlements";
import { SETTINGS_SECTIONS } from "@/lib/settingsNavigation";
import { canAddRole } from "@/lib/workspaceUnlock";
import { normalizeDashboardModes, pickPrimaryRole } from "@/lib/dashboardModes";
import { getStoredLiteMode, setLiteMode, LITE_MODE_EVENT } from "@/lib/liteMode";
import { getStoredSimpleMode, setSimpleMode, SIMPLE_MODE_EVENT } from "@/lib/simpleMode";
import { notifyLightModeChanged, LIGHT_MODE_EVENT } from "@/lib/lightMode";
import { readDevelopmentMockUser } from "@/lib/developmentMock";
import { isSafeSvgMarkup, extractSafeSvgMarkup } from "@/lib/sanitize";

const SELF_SERVICE_TAGS = [
  { id: 'buyer', label: 'Looking to Buy / Rent', icon: <Search strokeWidth={1.5} size="1.1em" aria-hidden="true" /> },
  { id: 'owner', label: 'Property Owner / Landlord', icon: <Building2 strokeWidth={1.5} size="1.1em" aria-hidden="true" /> },
];

// A-137: broker / provider are earned lenses, not one-click tags. Broker
// needs a PRC licence claim (public verification stays a separate staff
// review); provider needs its Services Offered line filled in.
const GATED_TAGS = [
  { id: 'broker', label: 'Licensed Real Estate Broker', icon: <Handshake strokeWidth={1.5} size="1.1em" aria-hidden="true" />, requirement: 'PRC licence number required. Enter your license number below; our team verifies it.' },
  { id: 'provider', label: 'Real Estate Service Provider', icon: <Camera strokeWidth={1.5} size="1.1em" aria-hidden="true" />, requirement: 'Please describe the services you offer below (e.g. photography, appraisal, staging).' },
];

export const ALL_PLATFORM_ROLES = [
  { id: 'buyer', label: 'Buyer / Seeker', icon: <Search size={18} strokeWidth={1.75} aria-hidden="true" />, badge: 'Default', desc: 'Search spaces, viewings & private board (Default role on all accounts)', alwaysActive: true },
  { id: 'owner', label: 'Property Owner & Developer', icon: <Building2 size={18} strokeWidth={1.75} aria-hidden="true" />, badge: 'Asset Mgmt', desc: 'List spaces, manage tenant inquiries & Next of Kin asset continuity' },
  { id: 'broker', label: 'Accredited Broker', icon: <Handshake size={18} strokeWidth={1.75} aria-hidden="true" />, badge: 'PRC Licensed', desc: 'Client representation & deal pipeline (PRC Licensed)' },
  { id: 'salesperson', label: 'Real Estate Salesperson', icon: <Briefcase size={18} strokeWidth={1.75} aria-hidden="true" />, badge: 'R.A. 9646', desc: 'Property sales & viewings under broker supervision' },
  { id: 'operator', label: 'Co-Operator & Facilities', icon: <KeyRound size={18} strokeWidth={1.75} aria-hidden="true" />, badge: 'Operations Desk', desc: 'Space management, facilities desk & guest access operations' },
  { id: 'photographer', label: 'Spatial Photographer', icon: <Camera size={18} strokeWidth={1.75} aria-hidden="true" />, badge: 'Creative Network', desc: 'Space photography, Matterport staging & QuestIT photo bounties' },
  { id: 'designer', label: 'Event & Concept Designer', icon: <Palette size={18} strokeWidth={1.75} aria-hidden="true" />, badge: 'Spatial Staging', desc: 'Spatial staging, pop-up commercial concepts & design lookbooks' },
  { id: 'researcher', label: 'Zoning & Land Researcher', icon: <FileSearch size={18} strokeWidth={1.75} aria-hidden="true" />, badge: 'Site Audits', desc: 'Field verification, due diligence & land audits' },
];

const INTENT_TAGS = [...SELF_SERVICE_TAGS, ...GATED_TAGS];

export default function SettingsPage() {
  const router = useRouter();

  // Real sign-out. Previously this button only cleared the app's profile
  // cache and left the Supabase session (and its refresh token) live — see
  // the header of signOut() in lib/authClient.js. Redirects regardless of
  // the result: local state is torn down either way.
  const handleSignOut = async () => {
    await signOut();
    router.push("/onboarding");
  };

  const [name, setName] = useState("");
  const [tags, setTags] = useState([]);
  const [rawActiveRoles, setRawActiveRoles] = useState(["buyer"]);
  const [primaryMode, setPrimaryMode] = useState("");
  // A-137: the roles the account held when this screen loaded. Only *adding*
  // a gated lens is verified; removing one is always allowed.
  const [initialTags, setInitialTags] = useState([]);
  // A-137: PRC claim typed here when adding the broker lens. The browser can
  // never read or write prc_license directly (U-022 server-only grant), so a
  // returning broker is never asked to re-prove — this field only gates the
  // moment broker is *added*, and is then stated through
  // POST /api/broker/credential after the profile save.
  const [brokerClaim, setBrokerClaim] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [dobInput, setDobInput] = useState("");
  const [adultEligibilityStatus, setAdultEligibilityStatus] = useState("unknown");
  const [dobSaving, setDobSaving] = useState(false);
  const [dobMessage, setDobMessage] = useState({ type: "", text: "" });
  const [activatingRole, setActivatingRole] = useState(null);
  const [showAvailableRoles, setShowAvailableRoles] = useState(false);
  // Read in an effect, not during render: getCurrentTier() touches
  // localStorage, which does not exist on the server and would break SSR.
  // Only used to say whether the shield is already on by default — never to
  // decide whether the control is shown (Standing Rule 10).
  const [shieldTier, setShieldTier] = useState(null);
  useEffect(() => { setShieldTier(getCurrentTier()); }, []);

  const [publicProfile, setPublicProfile] = useState({
    headline: "",
    bio: "",
    location: "",
    firm: "",
    service: "",
  });

  // Active section tracking for smooth navigation & mobile pill scroll
  const [activeSection, setActiveSection] = useState("account");
  const navContainerRef = useRef(null);
  const navItemRefs = useRef({});

  // Feedback states
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [profileMessage, setProfileMessage] = useState({ type: '', text: '' });

  // Security State
  const [newPassword, setNewPassword] = useState("");
  const [passwordFormReady, setPasswordFormReady] = useState(false);
  useEffect(() => { setPasswordFormReady(true); }, []);
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);
  const [securityMessage, setSecurityMessage] = useState({ type: '', text: '' });

  // 2FA State
  const [factors, setFactors] = useState([]);
  const [qrCode, setQrCode] = useState("");
  const [factorId, setFactorId] = useState("");
  const [verifyCode, setVerifyCode] = useState("");
  const [isEnrolling2FA, setIsEnrolling2FA] = useState(false);
  const [mfaMessage, setMfaMessage] = useState({ type: '', text: '' });

  // Appearance & Theme State
  const [currentMode, setCurrentMode] = useState("dark");
  const [lite, setLite] = useState(false);
  const [simple, setSimple] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncDisplayPrefs = () => {
      const legacy = localStorage.getItem("scoutit_accessibility_mode") === "high-contrast" ? "high-contrast" : null;
      const requestedMode = localStorage.getItem("scoutit_display_mode") || legacy || "dark";
      setCurrentMode(requestedMode);
      setLite(getStoredLiteMode());
      setSimple(getStoredSimpleMode());
    };
    syncDisplayPrefs();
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

  const handleThemeChange = (m) => {
    localStorage.setItem("scoutit_display_mode", m);
    if (m === "high-contrast") {
      localStorage.setItem("scoutit_accessibility_mode", "high-contrast");
    } else {
      localStorage.removeItem("scoutit_accessibility_mode");
    }
    setCurrentMode(m);
    document.body.classList.remove("high-contrast", "light-mode");
    if (m === "high-contrast") document.body.classList.add("high-contrast");
    if (m === "light") document.body.classList.add("light-mode");
    notifyLightModeChanged();
  };

  const handleToggleLite = () => {
    const next = !lite;
    setLite(next);
    setLiteMode(next);
  };

  const handleToggleSimple = () => {
    const next = !simple;
    setSimple(next);
    setSimpleMode(next);
  };

  const handleOpenHelpDisplayDrawer = () => {
    window.dispatchEvent(new CustomEvent("scoutit:open-display-settings"));
  };

  useEffect(() => {
    async function loadSettings() {
      const [factorsResult, userResult] = await Promise.all([
        supabase.auth.mfa.listFactors(),
        getUser(),
      ]);
      if (factorsResult.data?.totp) setFactors(factorsResult.data.totp);

      let user = userResult.data?.user;
      if (!user) {
        const devUser = readDevelopmentMockUser(typeof window !== "undefined" ? localStorage : null, {
          e2eFlag: "1",
          nodeEnv: process.env.NODE_ENV,
          hostname: typeof window !== "undefined" ? window.location.hostname : "",
        });
        if (devUser) {
          user = devUser;
          setName(devUser.name || devUser.display_name || "ScoutIt Member");
          const rawDevRoles = Array.isArray(devUser.active_roles || devUser.tags)
            ? (devUser.active_roles || devUser.tags).map((r) => String(r || "").toLowerCase().trim()).filter(Boolean)
            : [];
          setRawActiveRoles(rawDevRoles.length > 0 ? rawDevRoles : ["buyer"]);
          const devTags = normalizeDashboardModes(devUser.tags || devUser.active_roles, devUser.primaryMode || devUser.role).filter(
            (t) => !(t === "broker" && !rawDevRoles.includes("broker") && rawDevRoles.includes("salesperson"))
          );
          setTags(devTags);
          setInitialTags(devTags);
          setPrimaryMode(pickPrimaryRole(devTags, devUser.primaryMode || devUser.role));
          return;
        }
        // A-146: keep the deep link across the auth bounce.
        router.replace("/onboarding?next=%2Fsettings");
        return;
      }
      const { data: profile } = await supabase
        .from("user_profiles")
        .select("display_name,active_roles,primary_mode,role,headline,bio,location,firm,service,date_of_birth,adult_eligibility_status")
        .eq("id", user.id)
        .maybeSingle();
      if (!profile) return;

      setName(profile.display_name || "");
      setDateOfBirth(profile.date_of_birth || "");
      setDobInput(profile.date_of_birth || "");
      setAdultEligibilityStatus(profile.adult_eligibility_status || "unknown");
      const rawRoles = Array.isArray(profile.active_roles)
        ? profile.active_roles.map((r) => String(r || "").toLowerCase().trim()).filter(Boolean)
        : [];
      setRawActiveRoles(rawRoles.length > 0 ? rawRoles : ["buyer"]);
      // A-146: normalize on load — a legacy "seeker" tag otherwise matches no
      // workspace card and the primary falls back by insertion order.
      // Do not escalate a salesperson-only account into holding the "broker" lens tag.
      const nextTags = normalizeDashboardModes(profile.active_roles, profile.primary_mode || profile.role).filter(
        (t) => !(t === "broker" && !rawRoles.includes("broker") && rawRoles.includes("salesperson"))
      );
      setTags(nextTags);
      setInitialTags(nextTags);
      setPrimaryMode(pickPrimaryRole(nextTags, profile.primary_mode || profile.role));
      setPublicProfile((current) => ({
        ...current,
        headline: profile.headline || "",
        bio: profile.bio || "",
        location: profile.location || "",
        firm: profile.firm || "",
        service: profile.service || "",
      }));
    };
    loadSettings();

    const handleProfileUpdated = () => {
      loadSettings();
    };
    window.addEventListener("scoutit:profile-updated", handleProfileUpdated);
    return () => {
      window.removeEventListener("scoutit:profile-updated", handleProfileUpdated);
    };
  }, [router]);

  // Scrollspy observer for active section detection & mobile centering
  useEffect(() => {
    const sectionIds = SETTINGS_SECTIONS.map((s) => s.id);
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);

        if (visible.length > 0) {
          const currentId = visible[0].target.id;
          setActiveSection(currentId);
          const navEl = navItemRefs.current[currentId];
          const container = navContainerRef.current;
          if (navEl && container?.clientWidth) {
            const targetLeft = navEl.offsetLeft - (container.clientWidth - navEl.clientWidth) / 2;
            container.scrollTo({
              left: Math.max(0, targetLeft),
              behavior: "smooth",
            });
          }
        }
      },
      {
        rootMargin: "-100px 0px -55% 0px",
        threshold: [0, 0.2, 0.5],
      }
    );

    sectionIds.forEach((id) => {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    });

    return () => observer.disconnect();
  }, []);

  // Hash deep linking: smoothly scroll to target section without jumping to top
  useEffect(() => {
    if (typeof window === "undefined") return;
    const scrollToHash = () => {
      const hash = window.location.hash.replace("#", "");
      if (hash) {
        const el = document.getElementById(hash);
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "start" });
          setActiveSection(hash);
        }
      }
    };
    const timer = setTimeout(scrollToHash, 250);
    window.addEventListener("hashchange", scrollToHash);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("hashchange", scrollToHash);
    };
  }, []);

  const handleNavClick = (e, id) => {
    e.preventDefault();
    const target = document.getElementById(id);
    if (target) {
      e.currentTarget.closest("details")?.removeAttribute("open");
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth" });
      setActiveSection(id);
      if (typeof window !== "undefined") {
        window.history.replaceState(null, "", `#${id}`);
      }
    }
  };

  const sectionLinks = (trackDesktop) => SETTINGS_SECTIONS.map((section) => (
    <a
      key={section.id}
      href={section.href}
      ref={trackDesktop ? (el) => { navItemRefs.current[section.id] = el; } : undefined}
      aria-current={activeSection === section.id ? "location" : undefined}
      className={activeSection === section.id ? styles.navLinkActive : ""}
      onClick={(e) => handleNavClick(e, section.id)}
    >
      {section.label}
    </a>
  ));

  const setField = (field, value) => setPublicProfile(p => ({ ...p, [field]: value }));

  const handleSaveDateOfBirth = async (dobValue) => {
    setDobMessage({ type: "", text: "" });
    setDobSaving(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("Please sign in to update your date of birth.");
      const res = await fetch("/api/user/date-of-birth", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ dateOfBirth: dobValue }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to update date of birth.");
      setDateOfBirth(data.dateOfBirth);
      setAdultEligibilityStatus(data.adultEligibilityStatus);
      setDobMessage({ type: "success", text: "Date of birth and 18+ adult eligibility verified." });
    } catch (err) {
      setDobMessage({ type: "error", text: err.message || "Failed to save date of birth." });
    } finally {
      setDobSaving(false);
    }
  };

  const handleSave = async () => {
    setProfileMessage({ type: "", text: "" });
    setSaveSuccess(false);
    setIsSaving(true);

    // A-137: gated lenses are earned, not toggled. Only newly ADDED lenses
    // are checked — removing one is always allowed, and buyer / owner pass
    // with no evidence. The refusal names the task, not a wall.
    const addedRoles = tags.filter((t) => !initialTags.includes(t));
    for (const role of addedRoles) {
      const evidence = role === "broker"
        ? { prcLicense: brokerClaim }
        : { services: publicProfile.service };
      const gate = canAddRole(role, evidence);
      if (!gate.ok) {
        setIsSaving(false);
        const suffix = role === "broker"
          ? " This records your claim; public verification stays a separate staff review."
          : "";
        setProfileMessage({ type: "error", text: `${gate.reason}${suffix}` });
        return;
      }
    }
    const { data: { user }, error: userError } = await getUser();
    if (userError || !user) {
      setIsSaving(false);
      // A-146: keep the deep link across the auth bounce.
      router.replace("/onboarding?next=%2Fsettings");
      return;
    }

    // A-146: the lens must never be held without its credential. State the
    // PRC claim FIRST through POST /api/broker/credential (which forces
    // prc_verified = false server-side); only a recorded claim earns the
    // lens in the profile save below. Previously the save ran first, so a
    // failed claim left the broker lens held with nothing behind it.
    if (tags.includes("broker") && !initialTags.includes("broker")) {
      if (!brokerClaim.trim()) {
        setIsSaving(false);
        setProfileMessage({ type: "error", text: "Enter your PRC licence number to add the broker workspace. This records your claim; public verification stays a separate staff review." });
        return;
      }
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const res = await fetch("/api/broker/credential", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
          },
          body: JSON.stringify({ prcLicense: brokerClaim.trim() }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setIsSaving(false);
          setProfileMessage({ type: "error", text: data.error || "The PRC claim could not be recorded. The broker workspace was not added." });
          return;
        }
      } catch {
        setIsSaving(false);
        setProfileMessage({ type: "error", text: "The PRC claim could not be recorded. Check your connection; the broker workspace was not added." });
        return;
      }
    }
    
    // Fetch currently held roles from the database to ensure we don't accidentally wipe
    // non-lens specialized roles (e.g. salesperson, operator, photographer, designer, admin)
    const { data: existingProfile } = await supabase
      .from("user_profiles")
      .select("active_roles")
      .eq("id", user.id)
      .maybeSingle();

    const existingNonLens = (existingProfile?.active_roles || []).filter(
      (r) => !INTENT_TAGS.some((t) => t.id === r)
    );
    const consolidatedActiveRoles = [...new Set([...tags, ...existingNonLens, "buyer"])];

    const nextPrimaryMode = pickPrimaryRole(tags, primaryMode);
    const { error } = await supabase
      .from("user_profiles")
      .update({
        display_name: name.trim(),
        active_roles: consolidatedActiveRoles,
        primary_mode: nextPrimaryMode,
        headline: publicProfile.headline.trim() || null,
        bio: publicProfile.bio.trim() || null,
        location: publicProfile.location.trim() || null,
        firm: publicProfile.firm.trim() || null,
        service: publicProfile.service.trim() || null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", user.id);

    setIsSaving(false);

    if (error) {
      setProfileMessage({ type: "error", text: "Profile update failed. Please try again." });
      return;
    }

    // A-146: the PRC claim is stated BEFORE the profile save above, so a
    // failed claim never leaves the broker lens held with nothing behind it.
    
    // Update initialTags so subsequent edits understand what is already held
    setInitialTags(tags);
    setSaveSuccess(true);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("scoutit:profile-updated"));
    }
    // Supabase is the only persistent profile store.
  };

  const handlePasswordUpdate = async () => {
    setSecurityMessage({ type: '', text: '' });
    
    if (newPassword.length < 8) {
      setSecurityMessage({ type: 'error', text: 'Password must be at least 8 characters.' });
      return;
    }
    
    if (newPassword !== confirmPassword) {
      setSecurityMessage({ type: 'error', text: 'Passwords do not match.' });
      return;
    }
    
    setIsUpdatingPassword(true);
    
    const { error } = await supabase.auth.updateUser({
      password: newPassword
    });
    
    setIsUpdatingPassword(false);
    
    if (error) {
      setSecurityMessage({ type: 'error', text: error.message || 'Failed to update password. Please try again or log out and back in.' });
      console.error("Auth update error:", error);
    } else {
      setSecurityMessage({ type: 'success', text: 'Password successfully updated.' });
      setNewPassword("");
      setConfirmPassword("");
    }
  };

  const start2FAEnrollment = async () => {
    setMfaMessage({ type: '', text: '' });
    setIsEnrolling2FA(true);
    
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp' });
    
    if (error) {
      setMfaMessage({ type: 'error', text: 'Failed to start 2FA enrollment.' });
      setIsEnrolling2FA(false);
      return;
    }
    
    setFactorId(data.id);
    const safeSvg = extractSafeSvgMarkup(data?.totp?.qr_code);
    if (safeSvg) {
      setQrCode(safeSvg); // Sanitized raw SVG markup
    } else {
      setMfaMessage({ type: 'error', text: 'Invalid QR code format received from authentication service.' });
      setIsEnrolling2FA(false);
    }
  };

  const verify2FA = async () => {
    setMfaMessage({ type: '', text: '' });
    
    const challenge = await supabase.auth.mfa.challenge({ factorId });
    if (challenge.error) {
      setMfaMessage({ type: 'error', text: 'Failed to initiate verification.' });
      return;
    }
    
    const challengeId = challenge.data.id;
    
    const verify = await supabase.auth.mfa.verify({
      factorId,
      challengeId,
      code: verifyCode
    });
    
    if (verify.error) {
      setMfaMessage({ type: 'error', text: 'Invalid verification code.' });
    } else {
      setMfaMessage({ type: 'success', text: '2FA successfully enabled!' });
      setIsEnrolling2FA(false);
      setQrCode("");
      setVerifyCode("");
      
      const { data } = await supabase.auth.mfa.listFactors();
      if (data && data.totp) setFactors(data.totp);
    }
  };

  const disable2FA = async (id) => {
    const { error } = await supabase.auth.mfa.unenroll({ factorId: id });
    if (error) {
      setMfaMessage({ type: 'error', text: 'Failed to disable 2FA.' });
    } else {
      setMfaMessage({ type: 'success', text: '2FA has been disabled.' });
      const { data } = await supabase.auth.mfa.listFactors();
      if (data) {
        setFactors(data.totp || []);
      }
    }
  };

  return (
    <div className={styles.settingsContainer}>
      <AtmosphereBackground variant="default" />
      <header className={styles.topNav}>
        <Link href="/dashboard" className={styles.backBtn}>
          <ArrowLeft size={15} />
          Back to Dashboard
        </Link>
      </header>

      <main className={styles.content}>
        <div className={styles.intro}>
          <h1 className={styles.title}>Settings</h1>
        </div>

        <nav className={styles.navWrapper} aria-label="Settings sections">
          <div ref={navContainerRef} className={styles.settingsNav}>
            {sectionLinks(true)}
          </div>
          <details className={styles.jumpNav}>
            <summary>Jump to section</summary>
            <div className={styles.jumpLinks}>{sectionLinks(false)}</div>
          </details>
        </nav>

        {/* ── Section 1: Account ── */}
        <section id="account" className={styles.settingsSection} tabIndex="-1">
          <div className={styles.sectionHeader}>
            <span>Account</span>
            <h2>Your Details & Roles</h2>
            <p>Account details, active roles, and display preferences.</p>
          </div>

          {/* ── Branch Frame 1: Personal Identity & Capacity ── */}
          <div className={styles.branchFrame}>
            <div className={styles.branchFrameHeader}>
              <span className={styles.branchFrameTitle}>
                01 · Personal Identity &amp; Capacity
                <InfoTip tipId="settingsDisplayName" label="About identity and display name" />
              </span>
              <span className={styles.branchFrameBadge}>Profile</span>
            </div>

            <div className={styles.formGroup}>
              <label className={styles.label} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                Display Name
              </label>
              <input 
                type="text" 
                className={styles.input} 
                aria-label="Display name"
                placeholder="Your full name or display name"
                value={name} 
                onChange={(e) => setName(e.target.value)} 
              />
            </div>

            {/* Date of Birth & 18+ Legal Verification */}
            <div className={styles.formGroup} style={{ marginTop: 18 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                <label className={styles.label} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, margin: 0 }}>
                  Date of Birth &amp; Legal Capacity
                  <InfoTip tipId="settingsDateOfBirth" label="About date of birth & 18+ legal capacity check" />
                </label>
              </div>
              {dateOfBirth ? (
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '14px 18px',
                  borderRadius: 8,
                  background: 'var(--accent-dim)',
                  border: '1px solid var(--accent-border)',
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <ShieldCheck size={20} style={{ color: 'var(--accent)' }} />
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)' }}>
                        {dateOfBirth}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                        18+ Adult Eligibility Confirmed ({adultEligibilityStatus})
                      </div>
                    </div>
                  </div>
                  <span style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: 12,
                    textTransform: 'uppercase',
                    letterSpacing: '0.08em',
                    padding: '4px 10px',
                    borderRadius: 4,
                    background: 'var(--green-dim)',
                    color: 'var(--green)',
                    border: '1px solid color-mix(in srgb, var(--green) 40%, transparent)',
                    fontWeight: 600,
                  }}>
                    Verified ✓
                  </span>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                    <input
                      id="settings-dob-input"
                      aria-label="Date of birth"
                      type="date"
                      max={new Date().toISOString().slice(0, 10)}
                      className={styles.input}
                      style={{ maxWidth: 240 }}
                      value={dobInput}
                      onChange={(e) => setDobInput(e.target.value)}
                    />
                    <button
                      type="button"
                      disabled={!dobInput || dobSaving}
                      onClick={() => handleSaveDateOfBirth(dobInput)}
                      style={{
                        minHeight: 44,
                        padding: '0 20px',
                        borderRadius: 6,
                        background: 'var(--accent)',
                        color: 'var(--on-accent)',
                        fontWeight: 700,
                        fontFamily: 'var(--font-mono)',
                        fontSize: 12,
                        textTransform: 'uppercase',
                        letterSpacing: '0.06em',
                        cursor: (!dobInput || dobSaving) ? 'not-allowed' : 'pointer',
                        opacity: (!dobInput || dobSaving) ? 0.5 : 1,
                        transition: 'background 160ms ease',
                      }}
                    >
                      {dobSaving ? "Verifying…" : "Confirm Date of Birth →"}
                    </button>
                  </div>
                  {dobMessage.text && (
                    <div style={{
                      fontSize: 12,
                      color: dobMessage.type === 'error' ? 'var(--red)' : 'var(--green)',
                    }}>
                      {dobMessage.text}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* ── Branch Frame 2: Active Platform Lenses ── */}
          <div className={styles.branchFrame}>
            <div className={styles.branchFrameHeader}>
              <span className={styles.branchFrameTitle}>
                02 · Your Roles
                <InfoTip tipId="settingsWorkspaces" label="About your platform roles and workspace activation" />
              </span>
              <span className={styles.branchFrameBadge}>
                {ALL_PLATFORM_ROLES.filter((role) =>
                  role.alwaysActive ||
                  role.id === "buyer" ||
                  rawActiveRoles.includes(role.id) ||
                  (role.id === "designer" && rawActiveRoles.includes("event-planner")) ||
                  tags.includes(role.id)
                ).length} Active
              </span>
            </div>

            <div className={styles.branchGrid}>
              {ALL_PLATFORM_ROLES.filter((role) =>
                role.alwaysActive ||
                role.id === "buyer" ||
                rawActiveRoles.includes(role.id) ||
                (role.id === "designer" && rawActiveRoles.includes("event-planner")) ||
                tags.includes(role.id)
              ).map((role) => {
                const tipId =
                  role.id === "buyer"
                    ? "settingsBuyerRole"
                    : role.id === "owner"
                    ? "settingsOwnerRole"
                    : role.id === "broker"
                    ? "settingsPrcLicense"
                    : role.id === "salesperson"
                    ? "settingsSalespersonRole"
                    : role.id === "photographer" || role.id === "designer"
                    ? "settingsCreativePartnerRole"
                    : null;
                return (
                  <div key={role.id} className={`${styles.roleCard} ${styles.roleCardActive}`}>
                    <div className={styles.roleCardHeader}>
                      <div className={styles.roleCardIdentity}>
                        <span className={styles.roleCardIcon} aria-hidden="true">{role.icon}</span>
                        <div className={styles.roleCardInfo}>
                          <div className={styles.roleTitleRow}>
                            <span className={styles.roleTitle}>
                              {role.label}
                            </span>
                            <span className={styles.roleBadge}>
                              {role.badge}
                            </span>
                            {role.id === "broker" && <InfoTip tipId="settingsPrcLicense" label="About PRC licence requirement" />}
                            {(role.id === "photographer" || role.id === "designer") && <InfoTip tipId="settingsServicesOffered" label="About creative services offered" />}
                            {role.id === "buyer" && <InfoTip tipId="settingsBuyerRole" label="About Buyer / Seeker role" />}
                            {role.id === "owner" && <InfoTip tipId="settingsOwnerRole" label="About Property Owner role" />}
                            {role.id === "salesperson" && <InfoTip tipId="settingsSalespersonRole" label="About Salesperson role" />}
                          </div>
                          <p className={styles.roleDesc}>
                            {role.desc}
                          </p>
                        </div>
                      </div>

                      <div className={`${styles.roleCardActions} ${role.alwaysActive ? styles.singleAction : ""}`}>
                        <span className={styles.roleStatusBadge}>
                          Active ✓
                        </span>
                        {!role.alwaysActive && (
                          <button
                            type="button"
                            onClick={() => setActivatingRole(role.id)}
                            className={styles.roleActionButton}
                          >
                            Edit details
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* ── Branch Frame 3: Extending Branch: Need Another Lens? ── */}
          <div className={styles.branchFrame}>
            <div className={styles.branchFrameHeader}>
              <span className={styles.branchFrameTitle}>
                03 · Need another lens?
                <InfoTip tipId="settingsWorkspaces" label="About adding additional roles" />
              </span>
              <button
                type="button"
                className={styles.branchFrameToggle}
                onClick={() => setShowAvailableRoles((v) => !v)}
                aria-expanded={showAvailableRoles}
              >
                {showAvailableRoles ? "Hide roles ▲" : "Show more roles ▼"}
              </button>
            </div>

            <div className={styles.fadingGoldLine} style={{ marginBottom: 16 }} aria-hidden="true" />

            {showAvailableRoles && (
              <div className={styles.branchGrid}>
                {ALL_PLATFORM_ROLES.filter((role) =>
                  !(
                    role.alwaysActive ||
                    role.id === "buyer" ||
                    rawActiveRoles.includes(role.id) ||
                    (role.id === "designer" && rawActiveRoles.includes("event-planner")) ||
                    tags.includes(role.id)
                  )
                ).map((role) => {
                  const tipId =
                    role.id === "buyer"
                      ? "settingsBuyerRole"
                      : role.id === "owner"
                      ? "settingsOwnerRole"
                      : role.id === "broker"
                      ? "settingsPrcLicense"
                      : role.id === "salesperson"
                      ? "settingsSalespersonRole"
                      : role.id === "photographer" || role.id === "designer"
                      ? "settingsCreativePartnerRole"
                      : null;
                  return (
                    <div key={role.id} className={styles.roleCard}>
                      <div className={styles.roleCardHeader}>
                        <div className={styles.roleCardIdentity}>
                          <span className={styles.roleCardIcon} aria-hidden="true">{role.icon}</span>
                          <div className={styles.roleCardInfo}>
                            <div className={styles.roleTitleRow}>
                              <span className={styles.roleTitle}>
                                {role.label}
                              </span>
                              <span className={styles.roleBadgeSecondary}>
                                {role.badge}
                              </span>
                              {role.id === "broker" && <InfoTip tipId="settingsPrcLicense" label="About PRC licence requirement" />}
                              {(role.id === "photographer" || role.id === "designer") && <InfoTip tipId="settingsServicesOffered" label="About creative services offered" />}
                              {role.id === "buyer" && <InfoTip tipId="settingsBuyerRole" label="About Buyer / Seeker role" />}
                              {role.id === "owner" && <InfoTip tipId="settingsOwnerRole" label="About Property Owner role" />}
                              {role.id === "salesperson" && <InfoTip tipId="settingsSalespersonRole" label="About Salesperson role" />}
                            </div>
                            <p className={styles.roleDesc}>
                              {role.desc}
                            </p>
                          </div>
                        </div>

                        <div className={`${styles.roleCardActions} ${styles.singleAction}`}>
                          <button
                            type="button"
                            onClick={() => setActivatingRole(role.id)}
                            className={styles.roleActivateButton}
                          >
                            + Activate Role →
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* ── Branch Frame 4: Appearance & Display Settings ── */}
          <div className={styles.branchFrame}>
            <div className={styles.branchFrameHeader}>
              <span className={styles.branchFrameTitle}>
                04 · Appearance &amp; Display
                <InfoTip tipId="settingsAppearance" label="About appearance and display options" />
              </span>
              <span className={styles.branchFrameBadge}>Display</span>
            </div>

            {/* Display Mode Cards */}
            <div className={styles.tagGrid} role="radiogroup" aria-label="Display mode" style={{ marginBottom: 16 }}>
              {[
                { key: "dark", label: "Dark Mode", desc: "Cosmic obsidian default", icon: <Moon size={18} strokeWidth={1.75} aria-hidden="true" /> },
                { key: "light", label: "Light / White Lens", desc: "Clean corporate preview", icon: <Sun size={18} strokeWidth={1.75} aria-hidden="true" /> },
                { key: "high-contrast", label: "High Contrast", desc: "Maximum legibility", icon: <Eye size={18} strokeWidth={1.75} aria-hidden="true" /> },
              ].map(({ key, label, desc, icon }) => (
                <div
                  key={key}
                  className={`${styles.tagCard} ${currentMode === key ? styles.selected : ''}`}
                  onClick={() => handleThemeChange(key)}
                  role="radio"
                  aria-checked={currentMode === key}
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.nativeEvent?.isComposing || e.isComposing) return;
                    if (e.key === ' ' || e.key === 'Enter') {
                      e.preventDefault();
                      handleThemeChange(key);
                    }
                  }}
                >
                  <span className={styles.tagIcon} style={{ display: "inline-flex", alignItems: "center" }}>{icon}</span>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 500, color: "var(--text-primary)" }}>{label}</div>
                    <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>{desc}</div>
                  </div>
                </div>
              ))}
            </div>

            {/* Lite Mode & Simple Mode toggles */}
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <button
                type="button"
                className={`${styles.tagCard} ${lite ? styles.selected : ''}`}
                onClick={handleToggleLite}
                aria-pressed={lite}
                style={{ width: "100%", justifyContent: "space-between", textAlign: "left" }}
              >
                <div>
                  <div style={{ fontSize: 14, fontWeight: 500, color: "var(--text-primary)" }}>
                    Lite Mode {lite ? "· Active" : "· Inactive"}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>
                    Disable canvas animations for faster performance on mobile or battery saver.
                  </div>
                </div>
                <span style={{ fontSize: 13, fontFamily: "var(--font-mono)", color: lite ? "var(--accent)" : "var(--text-muted)" }}>
                  {lite ? "ON" : "OFF"}
                </span>
              </button>

              <button
                type="button"
                className={`${styles.tagCard} ${simple ? styles.selected : ''}`}
                onClick={handleToggleSimple}
                aria-pressed={simple}
                style={{ width: "100%", justifyContent: "space-between", textAlign: "left" }}
              >
                <div>
                  <div style={{ fontSize: 14, fontWeight: 500, color: "var(--text-primary)" }}>
                    Simple Mode {simple ? "· Active" : "· Inactive"}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>
                    Calm, plain-language layout. Keeps key facts and actions up front and folds advanced panels away.
                  </div>
                </div>
                <span style={{ fontSize: 13, fontFamily: "var(--font-mono)", color: simple ? "var(--accent)" : "var(--text-muted)" }}>
                  {simple ? "ON" : "OFF"}
                </span>
              </button>

              <button
                type="button"
                onClick={handleOpenHelpDisplayDrawer}
                className={styles.backBtn}
                style={{ marginTop: 8, alignSelf: "flex-start", border: "1px solid var(--border-solid)" }}
              >
                <span>⚙️</span> Open Floating Display &amp; Help Panel →
              </button>
            </div>
          </div>
        </section>

        {/* ── Section 2: Public Profile ── */}
        <section id="public-profile" className={styles.settingsSection} tabIndex="-1">
          <div className={styles.sectionHeader}>
            <span>Public Profile</span>
            <h2>Public Profile Card</h2>
            <p>The details other members see when they view your profile or listings.</p>
          </div>

          <div className={styles.formGroup}>
            <label className={styles.label} style={{marginTop: 12}}>Your Public Card</label>
            <p style={{color: 'var(--text-secondary)', fontSize: 13, marginBottom: 16}}>
              A complete profile helps you connect with buyers, owners, and brokers faster.
            </p>

            <label htmlFor="public-profile-headline" className={styles.label} style={{fontSize: 12}}>Headline</label>
            <input
              id="public-profile-headline"
              type="text"
              className={styles.input}
              placeholder={tags.includes('broker') ? "e.g. Commercial Leasing Specialist in BGC & Makati" : "A short line describing what you do"}
              maxLength={80}
              value={publicProfile.headline}
              onChange={(e) => setField('headline', e.target.value)}
            />

            <label htmlFor="public-profile-bio" className={styles.label} style={{fontSize: 12, marginTop: 14}}>About You</label>
            <textarea
              id="public-profile-bio"
              className={styles.input}
              style={{minHeight: 96, resize: 'vertical', fontFamily: 'inherit'}}
              placeholder="Brief summary. What should owners, brokers, or clients know about you?"
              maxLength={300}
              value={publicProfile.bio}
              onChange={(e) => setField('bio', e.target.value)}
            />

            <label htmlFor="public-profile-location" className={styles.label} style={{fontSize: 12, marginTop: 14}}>Location</label>
            <input
              id="public-profile-location"
              type="text"
              className={styles.input}
              placeholder="e.g. Metro Manila, Cebu, or Bonifacio Global City"
              value={publicProfile.location}
              onChange={(e) => setField('location', e.target.value)}
            />

            {tags.includes('broker') && (
              <>
                <label className={styles.label} style={{fontSize: 12, marginTop: 14}}>Company or Agency</label>
                <input
                  type="text"
                  className={styles.input}
                  placeholder="e.g. Santos Realty Group, or Independent"
                  aria-label="Firm or affiliation"
                  value={publicProfile.firm}
                  onChange={(e) => setField('firm', e.target.value)}
                />
              </>
            )}

            {tags.includes('provider') && (
              <>
                <label className={styles.label} style={{fontSize: 12, marginTop: 14, display: 'inline-flex', alignItems: 'center', gap: 6}}>
                  Services Offered <InfoTip tipId="settingsServicesOffered" label="About services offered" />
                </label>
                <input
                  type="text"
                  className={styles.input}
                  placeholder="e.g. Architectural photography, 3D tours, staging, appraisals"
                  aria-label="Services offered"
                  value={publicProfile.service}
                  onChange={(e) => setField('service', e.target.value)}
                />
              </>
            )}
          </div>

          {/* ── Live Preview ── */}
          <div className={styles.formGroup}>
            <label className={styles.label} style={{display: 'inline-flex', alignItems: 'center', gap: 6}}>
              Preview: How others see your card <InfoTip tipId="settingsPublicCard" label="About public card preview" />
            </label>
            <div style={{
              background: 'var(--surface2)',
              border: '1px solid var(--accent-muted)',
              borderRadius: 8,
              padding: 20,
              marginTop: 8,
              display: 'flex',
              gap: 16,
              alignItems: 'flex-start'
            }}>
              <div style={{
                width: 52,
                height: 52,
                borderRadius: '50%',
                background: 'var(--surface)',
                border: '2px solid var(--accent)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 700,
                fontSize: 18,
                color: 'var(--text-primary)',
                flexShrink: 0
              }}>
                {name ? name.substring(0,2).toUpperCase() : '?'}
              </div>
              <div style={{flex: 1, minWidth: 0}}>
                <div style={{fontFamily: 'var(--font-display)', fontSize: 18, color: 'var(--text-primary)', fontWeight: 600}}>
                  {name || "Your Name"}
                </div>
                <div style={{fontSize: 14, color: 'var(--accent-bright)', marginTop: 2}}>
                  {publicProfile.headline || "Your headline will appear here"}
                </div>
                <div style={{display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10}}>
                  {[...new Set([...rawActiveRoles, ...tags])].map(t => {
                    const roleMeta = ALL_PLATFORM_ROLES.find(x => x.id === t) || INTENT_TAGS.find(x => x.id === t);
                    return roleMeta ? (
                      <span key={t} style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: 12,
                        letterSpacing: '0.08em',
                        textTransform: 'uppercase',
                        color: 'var(--accent-bright)',
                        border: '1px solid rgba(var(--accent-rgb), 0.35)',
                        background: 'rgba(var(--accent-rgb), 0.08)',
                        padding: '2px 8px',
                        borderRadius: 9999
                      }}>
                        {roleMeta.label}
                      </span>
                    ) : null;
                  })}
                  {publicProfile.location && (
                    <span style={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: 12,
                      letterSpacing: '0.08em',
                      textTransform: 'uppercase',
                      color: 'var(--text-secondary)',
                      border: '1px solid var(--border-solid)',
                      padding: '2px 8px',
                      borderRadius: 9999
                    }}>
                      📍 {publicProfile.location}
                    </span>
                  )}
                </div>
                {publicProfile.bio && (
                  <p style={{fontSize: 13, color: 'var(--text-secondary)', marginTop: 8, fontStyle: 'italic', lineHeight: 1.5}}>
                    {publicProfile.bio}
                  </p>
                )}
                {tags.includes('broker') && publicProfile.firm && (
                  <p style={{fontSize: 12, color: 'var(--text-muted)', marginTop: 4}}>
                    🏢 {publicProfile.firm}
                  </p>
                )}
                {tags.includes('provider') && publicProfile.service && (
                  <p style={{fontSize: 12, color: 'var(--text-muted)', marginTop: 4}}>
                    🛠 {publicProfile.service}
                  </p>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* A-136 — saves the name, role tags and public card above it. It
            used to sit below Password/2FA, which it does not save. */}
        <button
          type="button"
          className={styles.buttonPrimary}
          onClick={handleSave}
          disabled={tags.length === 0 || isSaving}
        >
          {isSaving ? "Saving changes..." : "Save Profile Changes"}
        </button>

        {saveSuccess && (
          <div className={styles.saveSuccessBanner} role="status">
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span className={styles.saveSuccessIcon}>✓</span>
              <span>Your profile changes have been saved.</span>
            </div>
            <Link href="/dashboard" className={styles.saveSuccessLink}>
              Go to Dashboard →
            </Link>
          </div>
        )}

        {profileMessage.text && (
          <div role="alert" style={{
            marginTop: 12,
            padding: "12px 16px",
            borderRadius: 6,
            fontSize: 13,
            backgroundColor: profileMessage.type === 'error' ? 'var(--red-dim)' : 'var(--accent-dim)',
            border: profileMessage.type === 'error' ? '1px solid var(--red)' : '1px solid var(--accent)',
            color: profileMessage.type === 'error' ? 'var(--red)' : 'var(--accent-bright)'
          }}>
            {profileMessage.text}
          </div>
        )}

        {/* ── Section 3: Privacy & Visibility ── */}
        <section id="privacy" className={styles.settingsSection} tabIndex="-1">
          <div className={styles.sectionHeader}>
            <span>Privacy</span>
            <h2>Privacy & Visibility</h2>
            <p>Choose what information is visible to other members. All privacy features are free for all accounts.</p>
          </div>
          <PrivacyShieldPanel
            role={tags.includes('broker') ? 'broker' : (tags.includes('owner') ? 'owner' : 'seeker')}
            tier={shieldTier}
            activeRoles={tags}
          />
        </section>

        {/* ── Section 4: Notifications ── */}
        <section id="notifications" className={styles.settingsSection} tabIndex="-1">
          <div className={styles.sectionHeader}>
            <span>Notifications</span>
            <h2>Email & Alerts</h2>
            <p>Control what emails and alerts you receive from ScoutIt.</p>
          </div>
          <NotificationPreferencesPanel />
        </section>

        {/* ── Section 5: Plan & Connects ── */}
        <section id="plan" className={styles.settingsSection} tabIndex="-1">
          <div className={styles.sectionHeader}>
            <span>Plan & Connects</span>
            <h2>Your Plan & Connects</h2>
            <p>View your active membership plan and available Connects balance.</p>
          </div>
          <PlanPanel />

          {/* Subframe: Open Gate Inbound Access Controls */}
          <div id="open-gate" className="mt-8 pt-6 border-t border-surface-variant/80">
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="font-mono text-xs uppercase tracking-widest text-gold-accent">
                Inbound Permissions
              </span>
              <span className="px-2 py-0.5 rounded bg-gold-accent/15 border border-gold-accent/35 font-mono text-xs uppercase text-gold-accent">
                Privileged Access
              </span>
            </div>
            <div className="flex items-center gap-2">
              <h3 className="font-working-title text-xl text-on-surface font-semibold">
                Open Gate Access Controls
              </h3>
              <InfoTip tipId="settingsOpenGate" label="About Open Gate inbound permissions" />
            </div>
            <p className="text-sm text-text-secondary mt-1 max-w-2xl leading-relaxed">
              Open Gate allows verified seekers and buyers to initiate direct inquiries on your properties without spending Connects. Because this bypasses standard gatekeeping, listing permissions must be explicitly configured and audited here.
            </p>

            <div className="mt-4 rounded-xl border border-surface-variant bg-surface-alt/40 p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1 max-w-xl">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold uppercase tracking-wider text-on-surface">
                    Property-by-Property Intake Control
                  </span>
                  <span className="font-mono text-xs text-gold-accent bg-gold-accent/10 px-2 py-0.5 rounded border border-gold-accent/25">
                    CRM Synchronized
                  </span>
                </div>
                <p className="text-xs text-text-secondary leading-relaxed">
                  Inbound Open Gate chats are stamped with an <span className="font-mono text-gold-accent">OPEN GATE</span> badge and routed directly into your Deal Inbox and CRM pipeline.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                <Link
                  href="/dashboard/open-gate"
                  className="min-h-11 px-4 py-2.5 rounded-xl bg-gold-accent text-background font-mono text-xs font-bold uppercase tracking-wider inline-flex items-center justify-center gap-2 hover:bg-gold-bright transition shadow-[0_0_12px_rgba(var(--accent-rgb),0.25)] active:scale-[0.98]"
                >
                  <span>Configure Listings</span>
                  <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* ── Section 6: Security & Login ── */}
        <section id="security" className={styles.settingsSection} tabIndex="-1">
          <div className={styles.sectionHeader}>
            <span>Security</span>
            <h2>Password & Two-Step Verification</h2>
            <p>Keep your account safe by updating your password or enabling an authenticator app.</p>
          </div>

          <div className={styles.formGroup}>
            <label htmlFor="new-password" className={styles.label}>New Password</label>
            <input
              id="new-password"
              autoComplete="new-password"
              disabled={!passwordFormReady || isUpdatingPassword}
              type="password"
              className={styles.input}
              placeholder="At least 8 characters"
              aria-label="New password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />

            <label htmlFor="confirm-password" className={styles.label} style={{marginTop: 12}}>Confirm New Password</label>
            <input
              id="confirm-password"
              autoComplete="new-password"
              disabled={!passwordFormReady || isUpdatingPassword}
              type="password"
              className={styles.input}
              placeholder="Re-type new password"
              aria-label="Confirm new password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />

            <div style={{marginTop: 14}}>
              <button
                type="button"
                className="bg-on-surface text-background font-working-title text-sm px-5 py-3 rounded disabled:opacity-50"
                style={{minHeight: 44, cursor: 'pointer', borderRadius: 6}}
                onClick={handlePasswordUpdate}
                disabled={isUpdatingPassword || !newPassword || !confirmPassword}
              >
                {isUpdatingPassword ? "Updating password..." : "Update Password"}
              </button>
            </div>
            {securityMessage.text && (
              <div
                role={securityMessage.type === 'error' ? 'alert' : 'status'}
                style={{
                  marginTop: 12,
                  padding: "12px 16px",
                  borderRadius: 6,
                  fontSize: 13,
                  backgroundColor: securityMessage.type === 'error' ? 'var(--red-dim)' : 'var(--green-dim)',
                  border: securityMessage.type === 'error' ? '1px solid var(--red)' : '1px solid var(--green)',
                  color: securityMessage.type === 'error' ? 'var(--red)' : 'var(--green)'
                }}
              >
                {securityMessage.text}
              </div>
            )}
          </div>

          {/* 2FA Section */}
          <div style={{marginTop: 32, paddingTop: 24, borderTop: '1px solid var(--border-subtle, var(--border))'}}>
            <h3 style={{fontFamily: 'var(--font-display)', fontSize: 18, color: 'var(--text-primary)', marginBottom: 6, display: 'inline-flex', alignItems: 'center', gap: 6}}>
              Two-Factor Authentication (2FA) <InfoTip tipId="settingsTwoFactor" label="About two-factor authentication" />
            </h3>
            <p style={{color: 'var(--text-secondary)', fontSize: 13, lineHeight: 1.6, marginBottom: 16}}>
              Add an extra layer of protection to your account using an authenticator app (such as Google Authenticator, Microsoft Authenticator, or 1Password).
            </p>

            {mfaMessage.text && (
              <div style={{
                marginBottom: 16,
                padding: "12px 16px",
                borderRadius: 6,
                fontSize: 13,
                backgroundColor: mfaMessage.type === 'error' ? 'var(--red-dim)' : 'var(--accent-dim)',
                border: mfaMessage.type === 'error' ? '1px solid var(--red)' : '1px solid var(--accent)',
                color: mfaMessage.type === 'error' ? 'var(--red)' : 'var(--accent-bright)'
              }}>
                {mfaMessage.text}
              </div>
            )}

            {factors.length > 0 && factors.some(f => f.status === 'verified') ? (
              <div style={{display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'flex-start'}}>
                <span style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '4px 10px',
                  borderRadius: 4,
                  background: 'var(--green-dim)',
                  color: 'var(--green)',
                  border: '1px solid color-mix(in srgb, var(--green) 40%, transparent)',
                  fontSize: 12,
                  fontFamily: 'var(--font-mono)',
                  letterSpacing: '0.08em',
                  textTransform: 'uppercase'
                }}>
                  ✓ Protected by Two-Factor Authentication
                </span>
                <p style={{fontSize: 13, color: 'var(--text-secondary)'}}>
                  Your account is secured. An authenticator code is required when signing in.
                </p>
                <button
                  type="button"
                  style={{
                    minHeight: 44,
                    padding: '0 16px',
                    borderRadius: 6,
                    border: '1px solid color-mix(in srgb, var(--red) 40%, transparent)',
                    color: 'var(--red)',
                    background: 'transparent',
                    fontSize: 13,
                    fontFamily: 'var(--font-mono)',
                    cursor: 'pointer'
                  }}
                  onClick={() => disable2FA(factors.find(f => f.status === 'verified').id)}
                >
                  Disable 2FA
                </button>
              </div>
            ) : isEnrolling2FA && qrCode ? (
              <div style={{
                background: 'var(--surface2)',
                padding: 20,
                borderRadius: 8,
                border: '1px solid var(--border-solid)'
              }}>
                <p style={{fontSize: 14, color: 'var(--text-primary)', marginBottom: 12}}>
                  1. Scan this QR code with your Authenticator App:
                </p>
                {isSafeSvgMarkup(qrCode) && (
                  <div
                    style={{background: '#ffffff', padding: 12, borderRadius: 8, width: 200, height: 200, margin: '0 auto 16px', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden'}}
                    dangerouslySetInnerHTML={{ __html: qrCode }}
                  />
                )}
                <p style={{fontSize: 14, color: 'var(--text-primary)', marginBottom: 8}}>
                  2. Enter the 6-digit code shown in your app:
                </p>
                <div style={{display: 'flex', gap: 8, flexWrap: 'wrap'}}>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    className={styles.input}
                    style={{width: 140, textAlign: 'center', fontFamily: 'var(--font-mono)', letterSpacing: '0.12em', fontSize: 18}}
                    placeholder="000000"
                    maxLength={6}
                    aria-label="Authenticator verification code"
                    value={verifyCode}
                    onChange={(e) => setVerifyCode(e.target.value)}
                  />
                  <button
                    type="button"
                    className="bg-gold-accent text-background font-working-title text-sm px-6 rounded disabled:opacity-50"
                    style={{minHeight: 44, cursor: 'pointer', borderRadius: 6}}
                    onClick={verify2FA}
                    disabled={verifyCode.length < 6}
                  >
                    Verify & Activate
                  </button>
                </div>
                <button
                  type="button"
                  style={{
                    minHeight: 44,
                    background: 'none',
                    border: 'none',
                    color: 'var(--text-muted)',
                    fontSize: 12,
                    textDecoration: 'underline',
                    marginTop: 14,
                    cursor: 'pointer',
                    padding: '0 4px'
                  }}
                  onClick={() => {
                    setIsEnrolling2FA(false);
                    setQrCode("");
                  }}
                >
                  Cancel setup
                </button>
              </div>
            ) : (
              <div>
                <p style={{fontSize: 13, color: 'var(--text-secondary)', marginBottom: 14}}>
                  Add extra defense against unauthorized logins. You will use an authenticator app when signing in.
                </p>
                <button
                  type="button"
                  style={{
                    minHeight: 44,
                    padding: '0 18px',
                    borderRadius: 6,
                    border: '1px solid var(--accent)',
                    color: 'var(--accent-bright)',
                    background: 'var(--accent-dim)',
                    fontFamily: 'var(--font-mono)',
                    fontSize: 12,
                    fontWeight: 700,
                    letterSpacing: '0.08em',
                    textTransform: 'uppercase',
                    cursor: 'pointer'
                  }}
                  onClick={start2FAEnrollment}
                >
                  Enable Two-Factor Authentication
                </button>
              </div>
            )}
          </div>
        </section>

        {/* ── Section 7: Delete Account ── */}
        <section id="delete-account" className={styles.settingsSection} tabIndex="-1">
          <div className={styles.sectionHeader}>
            <span>Delete Account</span>
            <h2>Close Account & Delete Data</h2>
            <p>Permanently delete your personal profile and close your ScoutIt account under Philippine Data Privacy laws (RA 10173).</p>
          </div>
          <DeleteAccountPanel />
        </section>

        <button
          type="button"
          className={styles.signOutButton}
          onClick={handleSignOut}
        >
          Sign Out of ScoutIt
        </button>
      </main>

      <RoleActivationModal
        role={activatingRole}
        isOpen={!!activatingRole}
        onClose={() => setActivatingRole(null)}
        onSuccess={() => {
          // Re-trigger profile reload so all roles and workspaces update immediately
          window.dispatchEvent(new CustomEvent("scoutit:profile-updated"));
        }}
      />
    </div>
  );
}
