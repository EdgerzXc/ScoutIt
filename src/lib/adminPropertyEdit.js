import {applyPropertyEdit} from "./propertyEdit.mjs";
import {normalizeLifecycleState} from "./propertyLifecycle";

export async function applyAdminPropertyEdit({admin, actorId, initial, operation, plan, writePublic}) {
  if (typeof actorId !== "string" || !actorId) {
    return {status: 503, body: {success: false, error: "Could not verify the staff actor."}};
  }
  let before = initial;
  let fields = [];
  const record = async (phase, {current = before, saved = current, attempt, privateSaved, providerConfirmed, publicCachePending}) => {
    const receipt = await admin.from("property_lifecycle_events").insert({
      property_id: initial.id, actor_id: actorId,
      from_state: normalizeLifecycleState(current), to_state: normalizeLifecycleState(saved),
      reason: `${operation}_${phase}`, operation_key: `${operation}:${attempt}:${phase}`,
      metadata: {phase, attempt, fields, privateSaved, providerConfirmed, publicCachePending},
    }).select("id").single();
    if (receipt.error || !receipt.data?.id) throw new Error("Could not confirm the staff edit audit");
  };
  return applyPropertyEdit({
    admin, initial, operation, reasonPrefix: "staff_edit",
    async plan(current, binding) {
      before = current;
      const prepared = await plan(current, binding);
      fields = prepared.fields || Object.keys(prepared.patch || {});
      return prepared;
    },
    writePublic,
    recordIntent: event => record("intent", event),
    recordCompletion: event => record("complete", event),
    recordFailure: event => record("unconfirmed", event),
  });
}
