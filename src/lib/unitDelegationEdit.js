import {createHash, randomUUID} from "node:crypto";
import {applyPropertyEdit} from "./propertyEdit.mjs";
import {normalizeLifecycleState} from "./propertyLifecycle";
import {syncPropertyUnitsToAirtable} from "./unitsSync";
import {equalUnitValue, sameUnitInventory, unitEditDigestInput} from "./unitInventoryReceipt.mjs";

export const holdsOperatorRole = profile => [profile?.role, ...(Array.isArray(profile?.active_roles) ? profile.active_roles : [])]
  .some(role => ["operator", "admin", "staff"].includes(String(role || "").trim().toLowerCase()));
export const isUnitDelegationRequest = (deal, profile, explicitRequest) => Boolean(explicitRequest ||
  (holdsOperatorRole(profile) && (deal.unit_id == null || /operator|operate|operating/i.test(deal.pitch_message || ""))));
const unitRows = async (admin, propertyId) => {
  const result = await admin.from("property_units").select("*").eq("property_id", propertyId).order("sort_order", {ascending: true});
  if (result.error || !Array.isArray(result.data)) throw new Error("Inventory read is unconfirmed");
  return result.data;
};
const withoutAssignment = ({operator_id: _operator, updated_at: _updated, ...row}) => row;

async function prepareDelegation(admin, current, dealId, action, unitIds) {
  const found = await admin.from("deals").select("*").eq("id", dealId).maybeSingle();
  const deal = found.data;
  if (found.error || !deal || deal.property_id !== current.id) return {error: "Delegation request not found.", status: 404};
  if (deal.status !== "pending" && deal.status !== "connected") return {error: "This request has already been resolved.", status: 409};
  if (!deal.buyer_id || deal.buyer_id === current.owner_id) return {error: "This is not an operator request.", status: 409};
  const [profileRead, eventRead] = await Promise.all([
    admin.from("user_profiles").select("id, role, active_roles").eq("id", deal.buyer_id).maybeSingle(),
    admin.from("crm_activity_log").select("id").eq("deal_id", deal.id).eq("property_id", current.id)
      .eq("actor_id", deal.buyer_id).eq("activity_type", "operator_request").limit(1),
  ]);
  if (profileRead.error || eventRead.error) return {error: "Could not verify the operator request. Reload before responding.", status: 503};
  if (!isUnitDelegationRequest(deal, profileRead.data, eventRead.data?.length > 0)) return {error: "This is not an operator request.", status: 409};
  if (action === "accept" && !holdsOperatorRole(profileRead.data)) return {error: "This applicant no longer has operator access.", status: 409};
  if (action === "accept" && deal.expires_at && Date.parse(deal.expires_at) <= Date.now()) return {error: "This operator request has expired.", status: 409};
  const effectiveUnitIds = action === "decline" ? [] : unitIds.length ? unitIds : deal.unit_id ? [deal.unit_id] : [];
  if (action === "accept" && !effectiveUnitIds.length) return {error: "Select at least one unit to delegate.", status: 400};
  if (new Set(effectiveUnitIds).size !== effectiveUnitIds.length) return {error: "Each unit can appear only once.", status: 400};
  const units = action === "accept" ? await unitRows(admin, current.id) : [];
  if (effectiveUnitIds.some(id => !units.some(unit => unit.id === id && unit.property_id === current.id && unit.operator_id == null))) {
    return {error: "A selected unit is unavailable or already delegated. Reload the inventory.", status: 409};
  }
  const siblings = effectiveUnitIds.slice(1).map(() => randomUUID());
  const args = {p_actor: current.owner_id, p_attempt: null, p_account_attempt: null, p_parent: current, p_deal: deal, p_units: units,
    p_action: action, p_selected: effectiveUnitIds, p_siblings: siblings, p_check_only: true};
  const readiness = await admin.rpc("apply_unit_delegation", args);
  if (readiness.error || readiness.data?.ready !== true || readiness.data.version !== 1) return {
    error: "Delegation is unavailable until its database update is installed. Contact ScoutIt support.", status: 503};
  return {skipPublic: action === "decline", deal, units, effectiveUnitIds, siblings,
    metadata: {action, dealId: deal.id, unitIds: effectiveUnitIds, siblingDealIds: siblings,
      digest: createHash("sha256").update(unitEditDigestInput({deal, units, action, effectiveUnitIds, siblings})).digest("hex")},
    async execute(saved, {attempt, accountAttempt}) {
      const result = await admin.rpc("apply_unit_delegation", {...args, p_check_only: false, p_parent: saved, p_attempt: attempt, p_account_attempt: accountAttempt});
      const receipt = result.data;
      if (result.error || receipt?.version !== 1 || receipt.action !== action || receipt.propertyId !== current.id || receipt.dealId !== deal.id ||
          receipt.attempt !== attempt || receipt.operatorId !== deal.buyer_id || !equalUnitValue(receipt.delegatedUnitIds, effectiveUnitIds) ||
          !equalUnitValue(receipt.siblingDealIds, siblings)) throw new Error("Atomic delegation receipt is unconfirmed");
      const reread = await admin.from("deals").select("*").eq("id", deal.id).maybeSingle();
      if (reread.error || reread.data?.id !== deal.id || reread.data.property_id !== current.id || reread.data.buyer_id !== deal.buyer_id ||
          reread.data.status !== (action === "accept" ? "accepted" : "declined") || reread.data.unit_id !== (action === "accept" ? effectiveUnitIds[0] : deal.unit_id)) {
        throw new Error("Independent delegation readback is unconfirmed");
      }
      if (action === "accept") {
        if (!Array.isArray(receipt.units) || receipt.units.length !== units.length || new Set(receipt.units.map(row => row.id)).size !== units.length ||
            units.some(previous => {
              const row = receipt.units.find(row => row.id === previous.id);
              return !row || (effectiveUnitIds.includes(row.id)
                ? row.operator_id !== deal.buyer_id || !Number.isFinite(Date.parse(row.updated_at)) ||
                  !equalUnitValue(withoutAssignment(row), withoutAssignment(previous))
                : !equalUnitValue(row, previous));
            })) throw new Error("Delegated inventory receipt is unconfirmed");
        if (siblings.length) {
          const clones = await admin.from("deals").select("id, property_id, buyer_id, unit_id, status").in("id", siblings);
          if (clones.error || clones.data?.length !== siblings.length || new Set(clones.data.map(row => row.id)).size !== siblings.length ||
              siblings.some((id, index) => !clones.data.some(row => row.id === id && row.property_id === current.id && row.buyer_id === deal.buyer_id &&
                row.unit_id === effectiveUnitIds[index + 1] && row.status === "accepted"))) throw new Error("Sibling delegation readback is unconfirmed");
        }
        if (!sameUnitInventory(receipt.units, await unitRows(admin, current.id))) throw new Error("Independent delegated inventory readback is unconfirmed");
      }
      return receipt;
    }};
}

export async function applyUnitDelegation({admin, initial, actorId, dealId, action, unitIds}) {
  let before = initial, output;
  const operation = "owner_unit_delegation";
  const record = async (phase, {current = before, saved = current, prepared, attempt, privateSaved, providerConfirmed, publicCachePending}) => {
    const receipt = await admin.from("property_lifecycle_events").insert({property_id: initial.id, actor_id: actorId,
      from_state: normalizeLifecycleState(current), to_state: normalizeLifecycleState(saved), reason: `${operation}_${phase}`,
      operation_key: `${operation}:${attempt}:${phase}`, metadata: {phase, attempt, ...prepared?.metadata, privateSaved, providerConfirmed, publicCachePending},
    }).select("id").single();
    if (receipt.error || !receipt.data?.id) throw new Error("Delegation audit is unconfirmed");
  };
  const result = await applyPropertyEdit({admin, initial, operation, reasonPrefix: "owner_edit",
    async plan(current, binding) {
      before = current;
      if (!actorId || current.owner_id !== actorId) return {error: "Only the current owner can respond to this request.", status: 403};
      if (action === "accept" && binding && (!process.env.AIRTABLE_API_KEY || !process.env.AIRTABLE_BASE_ID)) return {error: "Public inventory confirmation is unavailable while the CMS is unconfigured.", status: 503};
      return prepareDelegation(admin, current, dealId, action, unitIds);
    },
    async writeRelated(saved, context) {output = await context.prepared.execute(saved, context); return {confirmed: true};},
    async writePublic(_binding, saved) {
      const receipt = await syncPropertyUnitsToAirtable(admin, saved, {reservation: saved, expectedUnits: output.units});
      if (!receipt) throw new Error("Public delegated inventory is unconfirmed");
      return {purged: receipt.publicCachePending === false};
    },
    recordIntent: event => record("intent", event), recordCompletion: event => record("complete", event), recordFailure: event => record("unconfirmed", event),
  });
  const {property: _privateProperty, ...body} = result.body;
  if (body.reservationPending && !body.success) body.error = body.privateSaved
    ? "Your response was saved, but its listing confirmation needs staff review before another attempt."
    : "Could not confirm the complete delegation response. Contact ScoutIt support before another attempt.";
  return {status: result.status, recipientId: body.success ? output.operatorId : null,
    body: {...body, ...(body.success ? {status: action === "accept" ? "accepted" : "declined", delegatedUnitIds: output.delegatedUnitIds} : {})}};
}
