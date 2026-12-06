import {applyPropertyEdit} from "./propertyEdit.mjs";
import {normalizeLifecycleState} from "./propertyLifecycle";
import {canConfirmPropertyFreshness, expectsPublicFreshness} from "./propertyFreshnessWrite";
import {stampAirtableFreshness} from "./airtableFreshness";
import {invalidateCmsBundle} from "./cmsCache";

export async function applyPropertyFreshness({admin, initial, actorId, isoDate, ownerOnly = true, authorize}) {
  let before = initial;
  let publicUpdated = false;
  const operation = ownerOnly ? "owner_freshness" : "staff_freshness";
  const record = async (phase, {current = before, saved = current, attempt, privateSaved, providerConfirmed, publicCachePending}) => {
    const receipt = await admin.from("property_lifecycle_events").insert({
      property_id: initial.id, actor_id: actorId,
      from_state: normalizeLifecycleState(current), to_state: normalizeLifecycleState(saved),
      reason: `${operation}_${phase}`, operation_key: `${operation}:${attempt}:${phase}`,
      metadata: {phase, attempt, fields: ["last_verified_date"], privateSaved, providerConfirmed, publicCachePending},
    }).select("id").single();
    if (receipt.error || !receipt.data?.id) throw new Error("Could not confirm the freshness audit");
  };
  const result = await applyPropertyEdit({
    admin, initial, operation, reasonPrefix: ownerOnly ? "owner_edit" : "staff_edit",
    async plan(current, binding) {
      before = current;
      if (!actorId || (ownerOnly && current.owner_id !== actorId)) return {error: "Only the current owner can confirm these details.", status: 403};
      if (authorize) {const denial = await authorize(current); if (denial) return denial;}
      if (!canConfirmPropertyFreshness(current)) return {error: "This listing cannot be verified in its current state.", status: 409};
      if (expectsPublicFreshness(current) && !binding) return {error: "Confirm this listing’s public record in Mission Control before verifying its freshness.", status: 409};
      if (binding && (!process.env.AIRTABLE_API_KEY || !process.env.AIRTABLE_BASE_ID)) return {error: "Public freshness confirmation is unavailable while the CMS is unconfigured.", status: 503};
      const timestamp = Date.parse(isoDate);
      if (!Number.isFinite(timestamp) || Date.parse(current.last_verified_date) > timestamp) return {error: "The verification date changed. Reload the listing before confirming it.", status: 409};
      publicUpdated = Boolean(binding);
      return {patch: {last_verified_date: isoDate}};
    },
    verifyPrivate(saved) {
      if (Date.parse(saved.last_verified_date) !== Date.parse(isoDate)) throw new Error("The private freshness receipt is unconfirmed");
    },
    async writePublic(binding) {
      const receipt = await stampAirtableFreshness({...binding, isoDate});
      if (!receipt?.ok || receipt.recordId !== binding.recordId) throw new Error("The public freshness receipt is unconfirmed");
      try {const cache = await invalidateCmsBundle(); return {purged: cache.sharedCachePurged === true};}
      catch {return {purged: false};}
    },
    recordIntent: event => record("intent", event), recordCompletion: event => record("complete", event),
    recordFailure: event => record("unconfirmed", event),
  });
  if (result.body.success) result.body.publicUpdated = publicUpdated;
  return result;
}
