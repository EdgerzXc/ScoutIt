import { randomUUID } from "node:crypto";

export async function reservePublicationAccount(admin, { ownerId, propertyId, swapPropertyId = null, attemptId = randomUUID() }) {
  if (ownerId == null) return { ok: true, lease: null };
  if (typeof ownerId !== "string" || !ownerId || ownerId.length > 128) {
    return { ok: false, status: 503, error: "Could not verify the publication account." };
  }
  let result;
  try {
    result = await admin.rpc("begin_owner_publication", {
      p_owner: ownerId, p_attempt: attemptId, p_property: propertyId, p_swap: swapPropertyId,
    });
  } catch {
    return { ok: false, status: 503, error: "Publication is temporarily unavailable. Try again shortly." };
  }
  const { data, error } = result;
  if (data === "busy" || data === "reconciliation_required") {
    return { ok: false, status: 409,
      error: data === "busy" ? "Another publication is in progress. Wait for it to finish and refresh your listings."
        : "A previous publication needs review. Contact ScoutIt support before publishing again.",
      code: data === "busy" ? "PUBLICATION_IN_PROGRESS" : "PUBLICATION_RECONCILIATION_REQUIRED" };
  }
  if (data === "not_found") return { ok: false, status: 404, error: "Property not found" };
  if (error?.code === "22P02") return { ok: false, status: 400, error: "Invalid listing selection" };
  if (error || data !== "reserved") return { ok: false, status: 503, error: "Publication is temporarily unavailable. Try again shortly." };
  const state = {};
  return { ok: true, lease: {
    owner: ownerId, id: attemptId,
    async update(action, changes = {}) {
      for (const [key, value] of Object.entries(changes)) if (value !== undefined) state[key] = value;
      const { data: confirmed, error: failure } = await admin.rpc("update_owner_publication_attempt", {
        p_owner: ownerId, p_attempt: attemptId, p_action: action,
        p_stage: state.stage || null, p_record_id: state.recordId || null,
        p_slug: state.slug || null, p_swap_record_id: state.swapRecordId || null,
      });
      if (failure || confirmed !== true) throw new Error("The publication reservation could not be confirmed");
    },
  } };
}
