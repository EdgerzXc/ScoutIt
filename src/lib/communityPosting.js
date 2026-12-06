import { SIGNAL_TYPES } from "./communitySignalsAdapter";

// ─────────────────────────────────────────────────────────────────────────
// COMMUNITY POSTING LOGIC (A-145 P1)
//
// Pure, testable rules for member-posted signals. No I/O here — the API
// routes own the database, this module owns the decisions so a test can call
// them rather than grep for them (STRUCTURE.md §3).
// ─────────────────────────────────────────────────────────────────────────

// Locked launch set (spec §5). SCOUTIT_INTELLIGENCE is system-only: the
// composer never offers it and the API refuses it from members.
export const POSTABLE_SIGNAL_TYPES = Object.freeze([
  SIGNAL_TYPES.LOOKING_FOR,
  SIGNAL_TYPES.REPRESENTING_CLIENT,
  SIGNAL_TYPES.UPCOMING_SUPPLY,
  SIGNAL_TYPES.BUSINESS_EXPANSION,
  SIGNAL_TYPES.OPPORTUNITY,
  SIGNAL_TYPES.MARKET_OBSERVATION,
  SIGNAL_TYPES.COMMERCIAL_PROMOTION,
]);

// Buyer / Seeker baseline options: any signed-in member can share what they
// need, business expansion, opportunity, or market observations. Supply and
// promotion types unlock only when the account holds the matching role.
export const SEEKER_BASE_SIGNAL_TYPES = Object.freeze([
  SIGNAL_TYPES.LOOKING_FOR,
  SIGNAL_TYPES.BUSINESS_EXPANSION,
  SIGNAL_TYPES.OPPORTUNITY,
  SIGNAL_TYPES.MARKET_OBSERVATION,
]);

export function allowedSignalTypesForProfile(profile) {
  const rawTokens = [
    ...(Array.isArray(profile?.active_roles) ? profile.active_roles : []),
    ...(Array.isArray(profile?.activeRoles) ? profile.activeRoles : []),
    profile?.role,
    profile?.primary_mode,
    profile?.primaryMode,
    profile?.provider_type,
    profile?.providerType,
  ];
  const roles = new Set(
    rawTokens
      .filter((r) => typeof r === "string" && r.trim().length > 0)
      .map((r) => r.trim().toLowerCase())
  );

  if (roles.has("admin") || roles.has("staff")) {
    return [...POSTABLE_SIGNAL_TYPES];
  }

  const allowed = new Set(SEEKER_BASE_SIGNAL_TYPES);

  if (roles.has("owner")) {
    allowed.add(SIGNAL_TYPES.UPCOMING_SUPPLY);
    allowed.add(SIGNAL_TYPES.COMMERCIAL_PROMOTION);
  }
  if (roles.has("broker") || roles.has("salesperson")) {
    allowed.add(SIGNAL_TYPES.REPRESENTING_CLIENT);
    allowed.add(SIGNAL_TYPES.UPCOMING_SUPPLY);
    allowed.add(SIGNAL_TYPES.COMMERCIAL_PROMOTION);
  }
  if (roles.has("operator") || roles.has("co-operator") || roles.has("business")) {
    allowed.add(SIGNAL_TYPES.UPCOMING_SUPPLY);
    allowed.add(SIGNAL_TYPES.COMMERCIAL_PROMOTION);
  }
  if (
    roles.has("provider") ||
    roles.has("photographer") ||
    roles.has("designer") ||
    roles.has("researcher")
  ) {
    allowed.add(SIGNAL_TYPES.COMMERCIAL_PROMOTION);
  }

  return POSTABLE_SIGNAL_TYPES.filter((type) => allowed.has(type));
}

export function isSignalTypeAllowedForProfile(signalType, profile) {
  return allowedSignalTypesForProfile(profile).includes(signalType);
}

export function roleRequirementMessageForSignalType(signalType) {
  if (signalType === SIGNAL_TYPES.COMMERCIAL_PROMOTION) {
    return "Commercial promotions require an Owner, Broker, Operator, or Service Provider role on your account.";
  }
  if (signalType === SIGNAL_TYPES.UPCOMING_SUPPLY) {
    return "Upcoming space signals require an Owner, Broker, or Operator role on your account.";
  }
  if (signalType === SIGNAL_TYPES.REPRESENTING_CLIENT) {
    return "Representing a Client signals require a Broker or Salesperson role on your account.";
  }
  return "Your current account role cannot post this signal type.";
}

export const IDENTITY_MODES = Object.freeze(["anonymous", "public", "organization"]);

// ── Transaction intent (A-238 · GAP-94) ───────────────────────────────────
// The composer collected a transaction type it never showed a control for,
// so every signal stored a blank one and the Rent / Buy / STR filters had
// nothing to filter on. The vocabulary and the rule live here, and the
// composer reads them from here, so the two cannot disagree.
export const TRANSACTION_TYPES = Object.freeze(["lease", "buy", "str"]);

/** Signal types that describe a space someone wants, represents or releases. */
export const TRANSACTION_REQUIRED_SIGNAL_TYPES = new Set([
  SIGNAL_TYPES.LOOKING_FOR,
  SIGNAL_TYPES.REPRESENTING_CLIENT,
  SIGNAL_TYPES.UPCOMING_SUPPLY,
  SIGNAL_TYPES.BUSINESS_EXPANSION,
  SIGNAL_TYPES.OPPORTUNITY,
]);

// ── Signal kinds (owner decision 2026-09-26) ────────────────────────────
// One surface, two logics: demand signals are answered by owners/brokers
// connecting to the seeker; promo signals run the reverse direction. Only
// this binary split is decided — the other five postable types all follow
// demand rules until the owner maps them (INBOX 2026-09-26 gap D).
export function kindForSignalType(signalType) {
  return signalType === SIGNAL_TYPES.COMMERCIAL_PROMOTION ? "promo" : "demand";
}

// Normalized comparison keys. Lowercase + strip everything but a-z0-9 so
// "One E-Com Center" and "one ecom center" match while "BGC" and "Makati"
// never do. Comparison only — never URL slugs (the 2026-07-11 drift lesson).
export function normalizeKeyPart(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

// Promo dedupe key: same post = same building (owner decision 2026-09-26).
export function promoDedupeKey(buildingName) {
  return normalizeKeyPart(buildingName);
}

// Demand dedupe key: same post = same person + same want. The account id is
// the identity underneath anonymity (one deterministic Scout ID per
// account), so anonymous reposts of the same want are caught.
export function demandDedupeKey({ authorAccountId, signalType, city, district }) {
  return [String(authorAccountId || ""), String(signalType || ""), normalizeKeyPart(district), normalizeKeyPart(city)]
    .join("|");
}

// Launch active-signal capacity by account class (spec §10). Closed/expired
// rows stop counting — capacity, never a lifetime quota.
export const SIGNAL_CAPACITY = Object.freeze({
  standard: 3,
  owner: 5,
  business: 5,
  broker: 10,
});

export function capacityFor(accountClass) {
  return SIGNAL_CAPACITY[accountClass] ?? SIGNAL_CAPACITY.standard;
}

export function accountClassFor(profile) {
  const rawList = [
    ...(Array.isArray(profile?.active_roles) ? profile.active_roles : []),
    ...(Array.isArray(profile?.activeRoles) ? profile.activeRoles : []),
    profile?.role,
  ];
  const held = new Set(
    rawList
      .filter((r) => typeof r === "string" && r.trim().length > 0)
      .map((r) => r.trim().toLowerCase())
  );
  if (held.has("broker")) return "broker";
  if (held.has("owner")) return "owner";
  if (held.has("operator") || held.has("co-operator")) return "business";
  return "standard";
}

// ── Persistent Scout ID ──────────────────────────────────────────────────
// One permanent pseudonym per account, derived deterministically so it needs
// no user-table column and no migration: the same account always resolves to
// the same SCOUT-####, and nothing about the account leaks from it. Anonymous
// mode changes display, never identity — every row still carries the real
// author_account_id underneath.
function hashAccountId(accountId) {
  let h = 2166136261;
  const s = String(accountId || "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function scoutIdFor(accountId) {
  if (!accountId || typeof accountId !== "string" || accountId.trim() === "") return null;
  return `SCOUT-${String(hashAccountId(accountId) % 10000).padStart(4, "0")}`;
}

// ── Hard rules (spec §9.1 — deterministic, before any AI) ────────────────
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
// Loose PH-mobile / landline shapes: 09xxxxxxxxx, +639xxxxxxxxx, (02)….
// Narrow on purpose — a price ("₱1,200/sqm") must never trip it.
const PHONE_RE = /(?:\+?63[\s-]?9\d{2}[\s-]?\d{3}[\s-]?\d{4}|\b09\d{2}[\s-]?\d{3}[\s-]?\d{4}\b|\(0\d{1,2}\)[\s-]?\d{3,4}[\s-]?\d{4})/;
const HANDLE_RE =
  // Long platform names match on a word boundary ("Telegram: foo"), but the
  // two-letter aliases (fb, ig) need an explicit @ — otherwise "Ortigas"
  // reads as an Instagram handle and an honest post gets refused (Rule 4:
  // showing nothing must never look like having nothing; same for refusing).
  /(?:telegram|viber|whatsapp|facebook|instagram|tiktok|wechat)\b\s*[:@]?\s*[\w.]{2,}|@[\w.]{3,}/i;
const URL_RE = /https?:\/\/[^\s)]+/gi;
// Listing-shaped: an exact address + a price + a transaction verb reads as a
// property ad, which belongs in Metropolis (Create Space), not here.
const PRICE_RE = /₱|php\s?[\d,]+|\d[\d,]*\s?\/?\s?(sqm|per sqm|mo\b)/i;
const TRANSACTION_RE = /\b(for sale|for lease|for rent|selling|leasing|renting out)\b/i;

const TITLE_MAX = 140;
const BODY_MAX = 2000;

function cleanStr(v, max) {
  if (typeof v !== "string") return "";
  return v.trim().slice(0, max);
}

/**
 * Validate a member's draft. Returns { ok, errors, normalized }.
 * Errors carry codes + human sentences (spec §9.3: explain, never raw scores).
 * LISTING_SHAPED is a redirect, not a rejection — the caller routes to
 * Create Space instead of showing a bare refusal.
 */
export function validateDraft(input = {}) {
  const errors = [];
  const fail = (code, message) => errors.push({ code, message });

  if (!input.authorAccountId || typeof input.authorAccountId !== "string") {
    fail("NO_ACCOUNT", "Posting needs a ScoutIt account. Sign in to share a signal.");
  }
  if (!POSTABLE_SIGNAL_TYPES.includes(input.signalType)) {
    fail(
      "BAD_TYPE",
      "Choose what kind of signal this is — demand, supply, opportunity, observation, expansion, or a labeled promotion."
    );
  } else if (input.authorProfile && !isSignalTypeAllowedForProfile(input.signalType, input.authorProfile)) {
    fail("ROLE_REQUIRED", roleRequirementMessageForSignalType(input.signalType));
  }

  const title = cleanStr(input.title, TITLE_MAX + 1);
  const body = cleanStr(input.body, BODY_MAX + 1);
  if (title.length < 1) fail("TITLE_EMPTY", "Give the signal a short headline so scanners know what it is in seconds.");
  if (title.length > TITLE_MAX) fail("TITLE_LONG", `Keep the headline under ${TITLE_MAX} characters.`);
  if (body.length < 1) fail("BODY_EMPTY", "Add a sentence on what you need, see, or offer — location, size, and timing help most.");
  if (body.length > BODY_MAX) fail("BODY_LONG", `Keep the details under ${BODY_MAX} characters.`);

  const combined = `${title}\n${body}`;
  if (EMAIL_RE.test(combined)) {
    fail(
      "CONTACT_DUMP",
      "Leave emails and phone numbers out of the post — interested people reach you through Connect, where both sides stay permissioned."
    );
  } else if (PHONE_RE.test(combined)) {
    fail(
      "CONTACT_DUMP",
      "Leave emails and phone numbers out of the post — interested people reach you through Connect, where both sides stay permissioned."
    );
  } else if (HANDLE_RE.test(combined)) {
    fail(
      "CONTACT_DUMP",
      "Leave chat handles out of the post — interested people reach you through Connect, where both sides stay permissioned."
    );
  }
  const urls = combined.match(URL_RE) || [];
  if (urls.length > 1) {
    fail("TOO_MANY_LINKS", "One link at most. Extra links read as promotion spam and are held back.");
  }

  const city = cleanStr(input.city, 121);
  const district = cleanStr(input.district, 121);
  const buildingName = cleanStr(input.buildingName, 161);
  if (!city && !district && !buildingName) {
    fail(
      "NO_LOCATION",
      "Anchor the signal somewhere — a building, district, or city is enough. Activity becomes intelligence only when it has a place."
    );
  }
  // Owner decision 2026-09-26 (R1): promotions may not run at city scale or
  // larger. Name the building, or at least the district — "Taguig" alone is
  // refused with this notice, "BGC" passes.
  if (kindForSignalType(input.signalType) === "promo" && !district && !buildingName) {
    fail(
      "PLACE_TOO_BROAD",
      "Promotions need a specific stage — name the building, or at least the district. A whole city is too broad: say BGC instead of Taguig, CBD instead of all of Makati."
    );
  }
  if (PRICE_RE.test(combined) && TRANSACTION_RE.test(combined) && (city || district)) {
    fail(
      "LISTING_SHAPED",
      "This reads as a property advertisement, which lives in Metropolis where it gets an owner-verified page. Post it through Create Space instead."
    );
  }

  const mode = String(input.identityMode || "anonymous").toLowerCase();
  if (!IDENTITY_MODES.includes(mode)) {
    fail("BAD_MODE", "Choose how the post is signed: anonymous Scout ID, public profile, or organization.");
  }

  // A-238 (GAP-94): the transaction intent, validated server-side. The
  // composer asks for it; the server refuses a blank one, so the column is
  // never silently empty for the signal types where it means something.
  const transactionType = cleanStr(input.transactionType, 41).toLowerCase();
  if (TRANSACTION_REQUIRED_SIGNAL_TYPES.has(input.signalType)) {
    if (!transactionType) {
      fail("NO_TRANSACTION", "Say what kind of transaction this is: lease, buy, or short-term rental.");
    } else if (!TRANSACTION_TYPES.includes(transactionType)) {
      fail("BAD_TRANSACTION", "Choose lease, buy, or short-term rental.");
    }
  }

  const normalized = {
    signalType: POSTABLE_SIGNAL_TYPES.includes(input.signalType) ? input.signalType : null,
    signalKind: kindForSignalType(input.signalType),
    commercialFlag: input.signalType === SIGNAL_TYPES.COMMERCIAL_PROMOTION,
    title: title.slice(0, TITLE_MAX),
    body: body.slice(0, BODY_MAX),
    city,
    district,
    region: cleanStr(input.region, 121),
    buildingName: cleanStr(input.buildingName, 161),
    precisionLevel:
      input.lat != null && input.lng != null ? "exact" : district ? "district" : "city",
    lat: Number.isFinite(Number(input.lat)) ? Number(input.lat) : null,
    lng: Number.isFinite(Number(input.lng)) ? Number(input.lng) : null,
    identityMode: IDENTITY_MODES.includes(mode) ? mode : "anonymous",
    transactionType: TRANSACTION_TYPES.includes(transactionType) ? transactionType : "",
    spaceType: cleanStr(input.spaceType, 81),
    budgetMin: toPositiveNumber(input.budgetMin),
    budgetMax: toPositiveNumber(input.budgetMax),
    sizeMinSqm: toPositiveNumber(input.sizeMinSqm),
    sizeMaxSqm: toPositiveNumber(input.sizeMaxSqm),
    timing: cleanStr(input.timing, 121),
    coverageRadius: Number.isFinite(Number(input.coverageRadius)) && Number(input.coverageRadius) > 0 ? Number(input.coverageRadius) : null,
    mustHave: toStringList(input.mustHave, 8),
    preferred: toStringList(input.preferred, 8),
  };
  if (normalized.coverageRadius && !normalized.mustHave.some((m) => m.startsWith("radius:"))) {
    normalized.mustHave.push(`radius:${normalized.coverageRadius}km`);
  }
  if (normalized.lat != null && (normalized.lat < -90 || normalized.lat > 90)) {
    fail("BAD_COORDS", "That latitude is off the map. Drop the pin again or leave coordinates out.");
    normalized.lat = null;
    normalized.lng = null;
    normalized.precisionLevel = district ? "district" : "city";
  }
  if (normalized.lng != null && (normalized.lng < -180 || normalized.lng > 180)) {
    fail("BAD_COORDS", "That longitude is off the map. Drop the pin again or leave coordinates out.");
    normalized.lat = null;
    normalized.lng = null;
    normalized.precisionLevel = district ? "district" : "city";
  }

  return { ok: errors.length === 0, errors, normalized };
}

function toPositiveNumber(v) {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function toStringList(v, max) {
  const arr = Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : [];
  return arr
    .map((s) => String(s).trim().slice(0, 80))
    .filter(Boolean)
    .slice(0, max);
}

// ── Freshness + lifecycle (spec §10 · 7-day weekly refresh cadence) ──────
const DAY_MS = 86_400_000;

export function freshnessFor(lastConfirmedAt, now = new Date()) {
  const t = new Date(lastConfirmedAt).getTime();
  if (!Number.isFinite(t)) return "aging";
  const ageDays = Math.floor((new Date(now).getTime() - t) / DAY_MS);
  if (ageDays < 0) return "fresh";
  if (ageDays <= 2) return "fresh";
  if (ageDays <= 5) return "active";
  if (ageDays <= 7) return "aging";
  return "expired";
}

export function isLiveStatus(status) {
  return status === "live" || status === "limited";
}

// ── The shared "still active" predicate (A-237 · GAP-104 / GAP-116) ──────
//
// A signal expires 7 days (1 week) after it was last confirmed unless the
// author refreshes it for another week. Two places need that rule and they
// were answering it differently:
//
//   · the public feed limited to 60 rows in SQL and THEN dropped the expired
//     ones in memory, so sixty aged signals could starve a live feed of its
//     newest entries;
//   · the capacity counter counted rows by status alone, so an expired
//     signal kept consuming an author's allowance forever.
//
// One predicate, used by both. The cut-off is computed here so the feed and
// the counter cannot drift apart.
//
// `last_confirmed_at` is NOT NULL DEFAULT now() in the database, so every row
// has a confirmation date and the filter is a single comparison. (A null
// value reads as expired in freshnessFor, so it must not be let back in by a
// "or null" clause — that would hand the limit back to rows the feed would
// drop anyway.)
export const SIGNAL_EXPIRY_DAYS = 7;

/** The oldest confirmation date a signal can still be active at. */
export function activeSignalCutoffIso(now = new Date()) {
  const ms = new Date(now).getTime() - SIGNAL_EXPIRY_DAYS * 86_400_000;
  return new Date(ms).toISOString();
}

/**
 * A PostgREST `or=` filter that keeps only rows that have not expired.
 * Usage: query.or(activeSignalFilter(now))
 */
export function activeSignalFilter(now = new Date()) {
  return `last_confirmed_at.gte.${activeSignalCutoffIso(now)}`;
}

// ── Signal Terminal State & Fulfilment (A-240 · A-241) ─────────────────────
export const SIGNAL_STATUSES = Object.freeze({
  LIVE: "live",
  LIMITED: "limited",
  UNDER_REVIEW: "under_review",
  NEEDS_EDIT: "needs_edit",
  REMOVED: "removed",
  CLOSED: "closed",
  EXPIRED: "expired",
  FULFILLED: "fulfilled",
});

/**
 * Pure decision for signal lifecycle and terminal state (A-240).
 * Returns: 'live' | 'served' | 'withdrawn' | 'expired' | status
 * No I/O — tested against a fixed instant.
 */
export function signalTerminalState({ status, lastConfirmedAt, dealOutcome, now = new Date() } = {}) {
  // Fulfilment: mutually attested outcome or explicitly fulfilled status
  if (
    status === "fulfilled" ||
    dealOutcome === "platform_outcome_confirmed" ||
    dealOutcome === "fulfilled" ||
    dealOutcome === "completed"
  ) {
    return "served";
  }
  // Author withdrawal
  if (status === "closed" || status === "withdrawn") {
    return "withdrawn";
  }
  // Freshness decay (30 days) or explicit expired status
  if (status === "expired" || (lastConfirmedAt !== undefined && freshnessFor(lastConfirmedAt, now) === "expired")) {
    return "expired";
  }
  // Active states
  if (status === "live" || status === "limited" || status === "active" || !status) {
    if (lastConfirmedAt !== undefined && freshnessFor(lastConfirmedAt, now) === "expired") {
      return "expired";
    }
    return "live";
  }
  return status || "live";
}

/** The same rule in JavaScript, for a row already in memory. */
export function isSignalActive(lastConfirmedAt, now = new Date(), status = "live") {
  return signalTerminalState({ status, lastConfirmedAt, now }) === "live";
}

// ── Bounded Answers per Demand Signal (A-241) ─────────────────────────────
export const DEFAULT_MAX_SIGNAL_ANSWERS = 3;

/**
 * Determine the allowed number of open answers/connections for a signal.
 * Reads the signal author's ceiling or falls back to platform default (3).
 * Bounded between 1 and 10.
 */
export function maxAnswersForSignal(signal) {
  const raw = signal?.max_answers ?? signal?.maxAnswers ?? signal?.requirements?.max_answers;
  const val = Number(raw);
  const parsed = Number.isFinite(val) && val > 0 ? val : DEFAULT_MAX_SIGNAL_ANSWERS;
  return Math.min(Math.max(1, parsed), 10);
}

/**
 * Format honest answer status copy for the dossier card.
 * Example: '2 answers waiting · 1 more welcome' or 'Answers full (3/3)'
 */
export function openAnswersText(openCount = 0, max = DEFAULT_MAX_SIGNAL_ANSWERS) {
  const open = Math.max(0, Number(openCount) || 0);
  if (open === 0) return null;
  if (open >= max) {
    return `Answers full (${open}/${max})`;
  }
  const remaining = max - open;
  const waitingStr = `${open} ${open === 1 ? "answer" : "answers"} waiting`;
  const welcomeStr = `${remaining} more welcome`;
  return `${waitingStr} · ${welcomeStr}`;
}

/** Capacity check: closed/expired rows never count (spec §10). */
export function capacityCheck(activeCount, accountClass) {
  const cap = capacityFor(accountClass);
  return {
    cap,
    activeCount,
    allowed: activeCount < cap,
  };
}
