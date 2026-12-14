import { formatCharterSeatLabel } from "@/lib/BadgeEngine";

const DAY_MS = 24 * 60 * 60 * 1000;

export const PROFESSIONAL_CATEGORIES = Object.freeze({
  broker: {
    key: "broker",
    source: "airtable",
    eyebrow: "Layer 04.1 · Property advisory",
    title: "Property Advisors",
    description: "Credential details appear when available.",
    emptyTitle: "No public advisors yet",
    emptyCopy: "Approved advisor profiles will appear here when their public evidence is ready.",
    actionLabel: "View advisor",
  },
  photographer: {
    key: "photographer",
    source: "supabase",
    eyebrow: "Layer 04.2 · Space photography",
    title: "Space Photographers",
    description: "Portfolios of people who document spaces.",
    emptyTitle: "The founding lens roster is being assembled",
    emptyCopy: "Public photographer profiles will appear here when their owners make them available.",
    actionLabel: "View profile",
  },
  researcher: {
    key: "researcher",
    source: "supabase",
    eyebrow: "Layer 04.3 · Spatial research",
    title: "Space Researchers",
    description: "Profiles of people who turn place evidence into decisions.",
    emptyTitle: "The founding research roster is being assembled",
    emptyCopy: "Public researcher profiles will appear here when their owners make them available.",
    actionLabel: "View profile",
  },
  event_planner: {
    key: "event_planner",
    source: "supabase",
    eyebrow: "Layer 04.4 · Space & Concept Design",
    title: "Space & Concept Designers",
    description: "Profiles of people who plan, stage, and design space concepts.",
    emptyTitle: "The founding concept design roster is being assembled",
    emptyCopy: "Public space and concept designer profiles will appear here when their owners make them available.",
    actionLabel: "View profile",
  },
  designer: {
    key: "designer",
    source: "supabase",
    eyebrow: "Layer 04.4 · Space & Concept Design",
    title: "Space & Concept Designers",
    description: "Profiles of people who plan, stage, and design space concepts.",
    emptyTitle: "The founding concept design roster is being assembled",
    emptyCopy: "Public space and concept designer profiles will appear here when their owners make them available.",
    actionLabel: "View profile",
  },
});

export const PUBLIC_BADGE_LABELS = Object.freeze({
  pioneer: "The Pioneer",
  PIONEER_BROKER: "Pioneer Advisor",
  PIONEER_OWNER: "Pioneer Landlord",
  PIONEER_CREATOR: "Pioneer Creator",
  FOUNDING_SEEKER: "Founding Seeker",
  ALPHA_CARTOGRAPHER: "Alpha Cartographer",
  master_scout: "Master Scout",
  guildmaster: "The Guildmaster",
  spatial_analyst: "Spatial Analyst",
  dealmaker: "Dealmaker",
});

const compact = (values) => values.filter((value) => typeof value === "string" && value.trim()).map((value) => value.trim());
const list = (value) => Array.isArray(value) ? compact(value) : compact([value]);

export function activitySignal({ label, observedAt, source, maxAgeDays = 30 }, now = new Date()) {
  if (!label || !source || !observedAt) return null;
  const observed = new Date(observedAt);
  if (Number.isNaN(observed.getTime())) return null;
  const ageDays = Math.floor((now.getTime() - observed.getTime()) / DAY_MS);
  if (ageDays < 0 || ageDays > maxAgeDays) return null;
  return { label, observedAt: observed.toISOString(), source, maxAgeDays };
}

export function normalizeAirtableBroker(broker) {
  const id = String(broker?.id || "").trim();
  const name = String(broker?.name || "").trim();
  if (!id || !name) return null;
  const isExample = broker.isExample === true;
  const credentials = !isExample && broker.licenseVerified === true
    ? [{ label: "PRC check on file", detail: "See the profile for current status", source: "ScoutIt directory record" }]
    : [];
  return {
    key: `airtable:broker:${id}`,
    source: "airtable",
    category: "broker",
    name,
    canonicalPath: `/brokers/${encodeURIComponent(id)}`,
    headline: String(broker.title || "").trim(),
    summary: String(broker.bio || "").trim(),
    location: String(broker.location || "").trim(),
    image: String(broker.image || "").trim(),
    specialties: compact([broker.specialty, ...list(broker.niche)]),
    credentials,
    badges: [],
    accomplishments: [],
    experience: [],
    availability: null,
    activity: null,
    isExample,
    isPilot: false,
  };
}

export function advisorDirectoryDescription(records) {
  const examples = records.filter((record) => record.isExample).length;
  if (examples === 0) return PROFESSIONAL_CATEGORIES.broker.description;
  if (examples === records.length) return "This directory contains example profiles for testing.";
  return "Example profiles are labeled. Credential details appear when available.";
}

export function normalizeSupabaseProfessional(profile, category) {
  const config = PROFESSIONAL_CATEGORIES[category];
  const id = String(profile?.id || "").trim();
  const name = String(profile?.display_name || "").trim();
  if (!config || config.source !== "supabase" || !id || !name) return null;
  const credentials = category === "broker" && profile.prc_verified === true
    ? [{ label: "PRC verified", detail: profile.prc_license || "Credential checked by ScoutIt", source: "Supabase · prc_verified" }]
    : [];
  return {
    key: `supabase:${category}:${id}`,
    source: "supabase",
    category,
    name,
    canonicalPath: `/profile/${encodeURIComponent(id)}`,
    headline: String(profile.headline || "").trim(),
    summary: String(profile.bio || "").trim(),
    location: String(profile.location || "").trim(),
    image: String(profile.avatar_url || "").trim(),
    specialties: list(profile.service),
    credentials,
    badges: (Array.isArray(profile.badges) ? profile.badges : [])
      .map((badge) => typeof badge === "string" ? { id: badge } : badge)
      .filter((badge) => badge?.id && PUBLIC_BADGE_LABELS[badge.id])
      .map((badge) => {
        const baseLabel = PUBLIC_BADGE_LABELS[badge.id];
        const seatLabel = badge.seat_number ? formatCharterSeatLabel(badge.seat_number) : null;
        return {
          ...badge,
          label: seatLabel ? `${baseLabel} · ${seatLabel}` : baseLabel,
          source: "ScoutIt badge grant",
        };
      }),
    accomplishments: [],
    experience: [],
    availability: typeof profile.provider_availability === "boolean"
      ? { available: profile.provider_availability, source: "Owner-declared availability" }
      : null,
    activity: null,
    isExample: profile.is_example_account === true,
    isPilot: profile.is_pilot_participant === true,
  };
}

export function directoryFacets(records) {
  return {
    specialties: [...new Set(records.flatMap((record) => record.specialties || []))].sort(),
    locations: [...new Set(records.map((record) => record.location).filter(Boolean))].sort(),
  };
}

export function filterAndSortProfessionals(records, { query = "", specialty = "", location = "", sort = "name" } = {}) {
  const needle = query.trim().toLocaleLowerCase();
  const filtered = records.filter((record) => {
    const haystack = [record.name, record.headline, record.summary, record.location, ...(record.specialties || [])].join(" ").toLocaleLowerCase();
    return (!needle || haystack.includes(needle))
      && (!specialty || record.specialties?.includes(specialty))
      && (!location || record.location === location);
  });
  return [...filtered].sort((a, b) => {
    if (sort === "credential") {
      const evidenceDelta = (b.credentials?.length || 0) - (a.credentials?.length || 0);
      if (evidenceDelta) return evidenceDelta;
    }
    if (sort === "availability") {
      const availableDelta = Number(b.availability?.available === true) - Number(a.availability?.available === true);
      if (availableDelta) return availableDelta;
    }
    return a.name.localeCompare(b.name);
  });
}
