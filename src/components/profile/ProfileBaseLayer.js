"use client";

import { useState } from "react";
import Link from "next/link";
import ProfileContactModal from "./ProfileContactModal";
import ProfileProvenanceBadge from "./ProfileProvenanceBadge";
import { MapPin, Calendar, Edit2, MessageSquare } from "lucide-react";

const TIER_CONFIG = {
  universe: { label: "Universe", color: "var(--accent)", border: "var(--accent-muted)" },
  cluster:  { label: "Cluster",  color: "var(--tier-silver)", border: "var(--tier-silver)" },
  solar:    { label: "Solar",    color: "var(--tier-bronze)", border: "var(--tier-bronze)" },
  starry:   { label: "Starry",   color: "var(--text-secondary)", border: "var(--border-subtle)" },
};

const ROLE_LABELS = {
  buyer:         "Seeker",
  seeker:        "Seeker",
  owner:         "Owner",
  operator:      "Operator",
  broker:        "Broker",
  salesperson:   "Salesperson",
  provider:      "Provider",
  photographer:  "Photographer",
  designer:      "Designer",
  researcher:    "Researcher",
  event_planner: "Event Planner",
  exploring:     "Explorer",
};

function formatRoleLabel(role) {
  const key = String(role || "").trim().toLowerCase();
  if (ROLE_LABELS[key]) return ROLE_LABELS[key];
  return key ? key.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "";
}

export default function ProfileBaseLayer({
  profile,
  isOwnView = false,
  publicRoles = [],
}) {
  const [isContactModalOpen, setIsContactModalOpen] = useState(false);
  const [avatarError, setAvatarError] = useState(false);

  if (!profile) return null;

  const tier = TIER_CONFIG[profile.subscription_tier] ?? TIER_CONFIG.starry;
  const displayRoles = isOwnView
    ? (profile.active_roles ?? [])
    : (profile.active_roles ?? []).filter((r) => publicRoles.includes(r));

  const memberYear = profile.member_since
    ? new Date(profile.member_since).getFullYear()
    : null;

  const initials = profile.display_name
    ? profile.display_name.slice(0, 2).toUpperCase()
    : "?";

  return (
    <>
      <section style={baseSection} className="flex flex-col sm:flex-row items-start gap-6 sm:gap-8 pb-8 border-b border-border-subtle w-full">
      {/* Avatar */}
      <div style={avatarWrap}>
        {profile.avatar_url && !avatarError ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={profile.avatar_url}
            alt={profile.display_name ? `Portrait of ${profile.display_name}` : "Member portrait"}
            width={96}
            height={96}
            loading="lazy"
            decoding="async"
            onError={() => setAvatarError(true)}
            style={{ width: "100%", height: "100%", objectFit: "cover" }}
          />
        ) : (
          <span style={avatarInitials}>{initials}</span>
        )}
        {/* Tier ring */}
        <div
          style={{
            position: "absolute",
            inset: -3,
            borderRadius: "50%",
            border: `2px solid ${tier.color}`,
            opacity: 0.6,
            pointerEvents: "none",
          }}
        />
      </div>

      {/* Identity */}
      <div style={identityBlock}>
        <h1 style={nameStyle}>{profile.display_name || "Anonymous"}</h1>

        {/* Tier badge + Example flag — the example badge carries the same
            visual weight as the tier/verification pill, never a tooltip */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 12, marginTop: 6 }}>
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              border: `1px solid ${tier.border}`,
              borderRadius: 20,
              padding: "3px 10px",
            }}
          >
            <span
              style={{
                width: 6,
                height: 6,
                borderRadius: "50%",
                background: tier.color,
                display: "inline-block",
              }}
            />
            <span
              style={{
                fontFamily: "var(--font-body)",
                fontSize: 12,
                letterSpacing: "0.1em",
                textTransform: "uppercase",
                color: tier.color,
              }}
            >
              {tier.label}
            </span>
          </div>

          {profile.is_example_account && (
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                border: "1px dashed var(--accent-muted)",
                borderRadius: 20,
                padding: "3px 10px",
                background: "var(--accent-dim)",
              }}
              title="This is a seeded demonstration profile, not a real person"
            >
              <span
                style={{
                  fontFamily: "var(--font-mono)",
                  fontSize: 12,
                  fontWeight: 500,
                  letterSpacing: "0.12em",
                  textTransform: "uppercase",
                  color: "var(--text-secondary)",
                }}
              >
                Example Profile
              </span>
            </div>
          )}
          <ProfileProvenanceBadge isPilotParticipant={profile.is_pilot_participant === true} />
        </div>

        {/* Meta row */}
        <div style={metaRow}>
          {profile.location && (
            <span style={metaItem}>
              <MapPin size={11} strokeWidth={1.5} color="var(--text-secondary)" />
              {profile.location}
            </span>
          )}
          {memberYear && (
            <span style={metaItem}>
              <Calendar size={11} strokeWidth={1.5} color="var(--text-secondary)" />
              Since {memberYear}
            </span>
          )}
        </div>

        {/* Role tags */}
        {displayRoles.length > 0 && (
          <div style={rolesRow}>
            {displayRoles.map((r) => (
              <span key={r} style={roleTag}>
                {formatRoleLabel(r)}
              </span>
            ))}
          </div>
        )}

        {/* Headline */}
        {profile.headline && (
          <p style={headline}>{profile.headline}</p>
        )}

        {/* Bio */}
        {profile.bio && (
          <p style={bio}>{profile.bio}</p>
        )}

        {/* Firm / Service */}
        {profile.firm && (
          <p style={firmText}>{profile.firm}</p>
        )}

        {/* A-138: no Connects number here. It read a leftover profile
            column, not the wallet that paid actions spend
            from; Settings → Plan & Connects is the one place for it. */}
        {/* Actions */}
        <div style={actionsRow}>
          {isOwnView ? (
            <Link href="/settings" style={editBtn}>
              <Edit2 size={12} strokeWidth={1.5} />
              Edit in Settings
            </Link>
          ) : (
            <button
              style={contactBtn}
              onClick={() => setIsContactModalOpen(true)}
            >
              <MessageSquare size={12} strokeWidth={1.5} />
              Contact
            </button>
          )}
        </div>
      </div>
    </section>

      <ProfileContactModal
        isOpen={isContactModalOpen}
        onClose={() => setIsContactModalOpen(false)}
        profile={profile}
      />
    </>
  );
}

const baseSection = {
  paddingBottom: 32,
  borderBottom: "1px solid var(--border-subtle)",
};

const avatarWrap = {
  position: "relative",
  width: 96,
  height: 96,
  borderRadius: "50%",
  background: "var(--surface)",
  border: "1px solid var(--border-subtle)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
  flexShrink: 0,
};

const avatarInitials = {
  fontFamily: "var(--font-display)",
  fontSize: 32,
  color: "var(--accent)",
  lineHeight: 1,
};

const identityBlock = {
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  flex: 1,
  width: "100%",
};

const nameStyle = {
  fontFamily: "var(--font-display)",
  fontSize: 36,
  color: "var(--on-surface)",
  lineHeight: 1.1,
  letterSpacing: "-0.01em",
};

const metaRow = {
  display: "flex",
  flexWrap: "wrap",
  gap: 14,
  marginBottom: 12,
};

const metaItem = {
  display: "flex",
  alignItems: "center",
  gap: 5,
  fontFamily: "var(--font-body)",
  fontSize: 12,
  color: "var(--text-secondary)",
};

const rolesRow = {
  display: "flex",
  flexWrap: "wrap",
  gap: 6,
  marginBottom: 14,
};

const roleTag = {
  fontFamily: "var(--font-body)",
  fontSize: 12,
  fontWeight: 700,
  letterSpacing: "0.12em",
  textTransform: "uppercase",
  color: "var(--accent)",
  border: "1px solid var(--accent-muted)",
  borderRadius: 20,
  padding: "3px 10px",
};

const headline = {
  fontFamily: "var(--font-body)",
  fontSize: 15,
  color: "var(--on-surface)",
  marginBottom: 8,
  lineHeight: 1.5,
};

const bio = {
  fontFamily: "var(--font-body)",
  fontSize: 14,
  color: "var(--text-secondary)",
  fontStyle: "italic",
  lineHeight: 1.7,
  marginBottom: 10,
  maxWidth: 560,
};

const firmText = {
  fontFamily: "var(--font-body)",
  fontSize: 12,
  color: "var(--text-secondary)",
  letterSpacing: "0.08em",
  textTransform: "uppercase",
  marginBottom: 14,
};

const actionsRow = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  marginTop: 8,
};

const editBtn = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  minHeight: 44,
  fontFamily: "var(--font-body)",
  fontSize: 12,
  color: "var(--accent)",
  border: "1px solid var(--accent-muted)",
  borderRadius: 20,
  padding: "8px 16px",
  cursor: "pointer",
  textDecoration: "none",
  transition: "background 0.2s",
};

const contactBtn = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  minHeight: 44,
  fontFamily: "var(--font-body)",
  fontSize: 12,
  color: "var(--on-accent)",
  background: "var(--accent)",
  border: "none",
  borderRadius: 20,
  padding: "8px 18px",
  cursor: "pointer",
  fontWeight: 600,
};

