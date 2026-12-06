const CAPS = { owner: { starry: 1, solar: 5, cluster: 20, universe: Infinity }, broker: { starry: 3, solar: 15, cluster: 50, universe: Infinity } };
const FLAGS = ["monetization_enforced", "production_enforced", "pilot_zero_paywall", "pre_200_premium_access", "pre_launch_free_mode"];
const normalize = value => typeof value === "string" ? value.trim().toLowerCase() : "";
const phase = value => ["pilot_zero_paywall", "pilot", "zero_paywall", "north_star"].includes(normalize(value)) ? true
  : ["production_enforced", "production", "enforced", "monetized"].includes(normalize(value)) ? false : null;

export function publicationPilotMode(environment, flags = {}) {
  for (const key of ["NEXT_PUBLIC_MONETIZATION_PHASE", "SCOUTIT_MONETIZATION_PHASE"]) {
    const value = phase(environment[key]);
    if (value !== null) return value;
  }
  const locker = environment.SCOUTIT_PRE_200_PREMIUM_LOCKER;
  if (locker === "true" || locker === "1") return true;
  if (locker === "false" || locker === "0") return false;
  if (environment.NEXT_PUBLIC_MONETIZATION_PHASE || environment.SCOUTIT_MONETIZATION_PHASE || locker !== undefined) return false;
  if (flags.monetization_enforced === true || flags.production_enforced === true) return false;
  if (flags.pilot_zero_paywall === true || flags.pre_200_premium_access === true) return true;
  return flags.pre_launch_free_mode === true;
}

export function publicationAccountCap(profile) {
  const role = normalize(profile.role) === "broker" ? "broker" : "owner";
  return CAPS[role][normalize(profile.subscription_tier)] ?? CAPS[role].starry;
}

export async function checkStaffPublicationCapacity(admin, property, { environment = process.env } = {}) {
  if (property.owner_id == null) return { ok: true };
  const unavailable = { ok: false, status: 503, code: "publication_capacity_unavailable", error: "Could not verify the account's publication allowance. Refresh before retrying." };
  try {
    const [profile, active] = await Promise.all([
      admin.from("user_profiles").select("role, subscription_tier, archived_at").eq("id", property.owner_id).maybeSingle(),
      admin.from("properties").select("id").eq("owner_id", property.owner_id).eq("pipeline_status", "approved"),
    ]);
    if (profile.error || !profile.data || profile.data.archived_at || active.error || !Array.isArray(active.data)) return unavailable;
    let flags = {};
    if (!(environment.NEXT_PUBLIC_MONETIZATION_PHASE || environment.SCOUTIT_MONETIZATION_PHASE || environment.SCOUTIT_PRE_200_PREMIUM_LOCKER !== undefined)) {
      const result = await admin.from("feature_flags").select("id, is_enabled").in("id", FLAGS);
      if (!result.error && Array.isArray(result.data)) flags = Object.fromEntries(result.data.map(row => [row.id, row.is_enabled === true]));
    }
    const cap = publicationPilotMode(environment, flags) ? Infinity : publicationAccountCap(profile.data);
    const count = active.data.filter(row => row.id !== property.id).length;
    if (count >= cap) return {
      ok: false, status: 409, code: "listing_cap_reached",
      error: "This account has reached its active listing allowance. Ask the owner to choose a listing to move Off Market before publishing this one.",
    };
    return { ok: true };
  } catch {
    return unavailable;
  }
}
