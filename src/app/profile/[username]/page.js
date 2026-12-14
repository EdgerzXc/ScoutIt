"use client";

// /profile/[username] — PUBLIC VIEW
// Readable by anyone. Enforces privacy at every layer:
//   - Only renders if is_profile_public = true
//   - connects_balance NEVER queried (excluded at SELECT level in profileClient)
//   - Seeker and Owner panels NEVER rendered
//   - Only roles in public_roles array are shown

import { useState, useEffect } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import Breadcrumb from "@/components/ui/Breadcrumb";
import AtmosphereBackground from "@/components/ui/AtmosphereBackground";
import ProfileBaseLayer from "@/components/profile/ProfileBaseLayer";
import BrokerPanel from "@/components/profile/panels/BrokerPanel";
import PhotographerPanel from "@/components/profile/panels/PhotographerPanel";
import ResearcherPanel from "@/components/profile/panels/ResearcherPanel";
import EventPlannerPanel from "@/components/profile/panels/EventPlannerPanel";
import {
  loadPublicProfile,
  loadPublicRoles,
  loadBrokerProfile,
  loadResearcherProfile,
  loadPhotographerProjects,
} from "@/lib/profileClient";

export default function PublicProfilePage() {
  const { username } = useParams();
  const displayName = username
    ? (() => {
        try {
          return decodeURIComponent(username);
        } catch {
          return null;
        }
      })()
    : null;

  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState(null);
  const [privacy, setPrivacy] = useState(null);
  const [brokerData, setBrokerData] = useState(null);
  const [researcherData, setResearcherData] = useState(null);
  const [photographerProjects, setPhotographerProjects] = useState([]);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    if (!displayName) {
      setNotFound(true);
      setLoading(false);
      return;
    }

    const init = async () => {
      // loadPublicProfile explicitly excludes connects_balance at query level
      const { data: pub, error } = await loadPublicProfile(displayName);

      if (error || !pub) {
        setNotFound(true);
        setLoading(false);
        return;
      }

      setProfile(pub);

      // Which roles the person chose to display publicly. Fetched via a
      // server route — privacy_settings is own-rows-only under RLS, so the
      // anon client can't (and shouldn't) read the raw row of someone else.
      const { publicRoles: fetchedRoles } = await loadPublicRoles(pub.id);
      setPrivacy({ public_roles: fetchedRoles });

      const publicRoles = fetchedRoles;
      const roles = pub.active_roles ?? [];
      const provType = pub.provider_type;

      // Only load panel data for roles that are public AND in public_roles
      const showBroker      = roles.includes("broker")   && publicRoles.includes("broker");
      const showProvider    = roles.includes("provider")  && publicRoles.includes("provider");
      const showPhotographer = showProvider && provType === "photographer";
      const showResearcher   = showProvider && provType === "researcher";

      const [brokerResult, researcherResult, photoResult] = await Promise.all([
        showBroker        ? loadBrokerProfile(pub.id, { createIfMissing: false }) : Promise.resolve({ data: null }),
        showResearcher    ? loadResearcherProfile(pub.id, { createIfMissing: false }) : Promise.resolve({ data: null }),
        showPhotographer  ? loadPhotographerProjects(pub.id)     : Promise.resolve({ data: [] }),
      ]);

      setBrokerData(brokerResult.data);
      setResearcherData(researcherResult.data);
      setPhotographerProjects(photoResult.data ?? []);
      setLoading(false);
    };

    init();
  }, [displayName]);

  if (loading) {
    return (
      <div role="main" style={pageWrap} className="keep-dark" aria-busy="true">
        <AtmosphereBackground variant="default" />
        <h1 className="sr-only">ScoutIt Profile</h1>
        <header style={navBar}>
          <Link href="/" style={backLink}>← ScoutIt</Link>
        </header>
        <div style={mainContent}>
          <div className="card-atmosphere p-6 sm:p-10 rounded-2xl border border-white/[0.06] backdrop-blur-md animate-pulse" aria-hidden="true">
            <div className="flex items-center gap-5 mb-6">
              <div className="w-16 h-16 rounded-full bg-surface-variant/60 border border-gold-accent/30 shrink-0" />
              <div className="flex-1 space-y-3">
                <div className="h-6 w-48 rounded bg-surface-variant/60" />
                <div className="h-4 w-64 rounded bg-gold-accent/20" />
              </div>
            </div>
            <div className="space-y-2.5">
              <div className="h-3.5 w-full rounded bg-surface-variant/40" />
              <div className="h-3.5 w-5/6 rounded bg-surface-variant/40" />
              <div className="h-3.5 w-2/3 rounded bg-surface-variant/40" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (notFound) {
    return (
        <div style={notFoundScreen} className="keep-dark">
        <header style={navBar}>
          <Link href="/" style={backLink}>← ScoutIt</Link>
        </header>
        <main style={notFoundContent}>
          <h1 style={notFoundTitle}>Profile Unavailable</h1>
          <p style={notFoundDesc}>
            This profile is private or does not exist.
          </p>
          <Link href="/property" style={notFoundCta}>Explore Properties</Link>
        </main>
      </div>
    );
  }

  const roles = profile.active_roles ?? [];
  const provType = profile.provider_type;
  const publicRoles = privacy?.public_roles ?? [];

  // Resolve which panels to show — enforce Seeker and Owner never shown
  const showBroker      = roles.includes("broker")  && publicRoles.includes("broker");
  const showProvider    = roles.includes("provider") && publicRoles.includes("provider");
  const showPhotographer = showProvider && provType === "photographer";
  const showResearcher   = showProvider && provType === "researcher";
  const showEventPlanner  = showProvider && (provType === "event_planner" || provType === "designer");
  // Seeker (buyer) — NEVER on public view, no condition needed
  // Owner — NEVER on public view, no condition needed

  const hasAnyPanel = showBroker || showPhotographer || showResearcher || showEventPlanner;

  const backTarget = (() => {
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      const forParam = sp.get("for");
      const titleParam = sp.get("title");
      if (forParam) {
        return { href: `/property/${encodeURIComponent(forParam)}`, label: `Return to ${titleParam || "Property"}` };
      }
      const fromParam = sp.get("from");
      if (fromParam === "photographers") return { href: "/photographers", label: "Photographers" };
      if (fromParam === "researchers") return { href: "/researchers", label: "Researchers" };
      if (fromParam === "event-planners") return { href: "/event-planners", label: "Space & Concept Designers" };
      if (fromParam === "brokers") return { href: "/brokers", label: "Advisors" };
    }
    if (showPhotographer) return { href: "/photographers", label: "Photographers" };
    if (showResearcher) return { href: "/researchers", label: "Researchers" };
    if (showEventPlanner) return { href: "/event-planners", label: "Space & Concept Designers" };
    if (showBroker) return { href: "/brokers", label: "Advisors" };
    return { href: "/layer/crust", label: "Layer 04 · Crust" };
  })();

  return (
    <div style={pageWrap} className="keep-dark">
      {/* Subtle luxury ambient depth */}
      <div className="absolute top-[60px] left-1/2 -translate-x-1/2 w-[700px] h-[350px] bg-gold-accent/[0.04] rounded-full blur-[140px] pointer-events-none" />

      {/* Nav with contextual return */}
      <header style={navBar}>
        <div style={navInner}>
          <Breadcrumb
            items={[
              { label: `← Back to ${backTarget.label}`, href: backTarget.href },
              { label: profile.display_name || "Profile", isCurrent: true }
            ]}
            ariaLabel="Profile Breadcrumb"
          />
        </div>
      </header>

      <main style={mainContent}>
        {/* Base Layer Card — framed in card-atmosphere */}
        <div className="card-atmosphere p-6 sm:p-10 rounded-2xl border border-white/[0.06] backdrop-blur-md">
          <ProfileBaseLayer
            profile={profile}
            isOwnView={false}
            publicRoles={publicRoles}
          />
        </div>

        {/* Role Panels — only public roles */}
        {hasAnyPanel && (
          <div style={panelsGrid}>
            {showBroker && (
              <BrokerPanel
                data={brokerData}
                isPublic
                prcVerified={!!profile?.prc_verified}
                prcLicense={profile?.prc_verified ? profile?.prc_license : ""}
              />
            )}
            {showPhotographer && (
              <PhotographerPanel
                projects={photographerProjects}
                userId={profile.id}
                isAvailable={profile.provider_availability}
                isOwnView={false}
              />
            )}
            {showResearcher && (
              <ResearcherPanel
                data={researcherData}
                isAnonymous={privacy?.anonymous_byline ?? false}
                isPublic
              />
            )}
            {showEventPlanner && (
              <EventPlannerPanel
                userId={profile.id}
                isAvailable={profile.provider_availability}
                isOwnView={false}
                specialties={profile.provider_specialties || []}
              />
            )}
          </div>
        )}

        {/* No panels to show */}
        {!hasAnyPanel && (
          <div style={emptyPanels}>
            <p style={{ fontFamily: "var(--font-body)", fontSize: 14, color: "var(--text-secondary)", fontStyle: "italic" }}>
              No public activity to display.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}

const pageWrap = {
  minHeight: "100dvh",
  background: "var(--bg)",
  color: "var(--text-primary)",
  paddingBottom: 80,
  position: "relative",
  overflowX: "hidden",
};

const navBar = {
  position: "sticky",
  top: 0,
  zIndex: 40,
  display: "flex",
  alignItems: "center",
  padding: "14px 24px",
  background: "rgba(var(--bg-rgb), 0.85)",
  backdropFilter: "blur(20px)",
  borderBottom: "1px solid var(--border-subtle)",
};

const backLink = {
  fontFamily: "var(--font-body)",
  fontSize: 12,
  color: "var(--text-secondary)",
  letterSpacing: "0.1em",
  textTransform: "uppercase",
  textDecoration: "none",
};

const navInner = {
  maxWidth: 1040,
  width: "100%",
  margin: "0 auto",
  display: "flex",
  alignItems: "center",
  gap: 10,
};

const breadcrumbSep = {
  color: "var(--text-tertiary)",
  fontSize: 12,
  userSelect: "none",
};

const breadcrumbCurrent = {
  fontFamily: "var(--font-mono)",
  fontSize: 12,
  color: "var(--accent)",
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const mainContent = {
  maxWidth: 1040,
  width: "100%",
  margin: "0 auto",
  padding: "40px 24px",
  display: "flex",
  flexDirection: "column",
  gap: 28,
  position: "relative",
  zIndex: 10,
};

const panelsGrid = {
  display: "flex",
  flexDirection: "column",
  gap: 16,
};

const emptyPanels = {
  padding: "24px 0",
};

const loadingScreen = {
  minHeight: "100dvh",
  background: "var(--bg)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
};

const notFoundScreen = {
  minHeight: "100dvh",
  background: "var(--bg)",
  color: "var(--text-primary)",
};

const notFoundContent = {
  maxWidth: 480,
  margin: "0 auto",
  padding: "80px 24px",
  textAlign: "center",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: 16,
};

const notFoundTitle = {
  fontFamily: "var(--font-display)",
  fontSize: 36,
  color: "var(--text-primary)",
};

const notFoundDesc = {
  fontFamily: "var(--font-body)",
  fontSize: 15,
  color: "var(--text-secondary)",
  fontStyle: "italic",
};

const notFoundCta = {
  fontFamily: "var(--font-body)",
  fontSize: 12,
  color: "var(--accent)",
  border: "1px solid rgba(var(--accent-rgb), 0.3)",
  borderRadius: 20,
  padding: "8px 20px",
  textDecoration: "none",
  marginTop: 8,
};
