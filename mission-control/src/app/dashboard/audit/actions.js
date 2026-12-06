"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
// logAction lives in rbac.js alongside the tier checks, not in a separate
// auditLog module — it shares the service-role client and is meant to be
// called in the same Server Action as the mutation it records.
import { getCurrentStaff, assertTier, TIERS, logActionStrict } from "@/lib/rbac";

export async function revertAction(formData) {
  const staff = await getCurrentStaff();
  assertTier(staff, TIERS.OPS_MANAGER);

  const actionId = formData.get("actionId")?.toString().trim();
  if (!actionId) throw new Error("Action ID is required");

  const admin = createAdminClient();
  const { data: targetAction, error } = await admin
    .from("mission_control_actions")
    .select("*")
    .eq("id", actionId)
    .single();

  if (error || !targetAction) throw new Error("Action not found or already reverted");

  const { target_table, target_id, action } = targetAction;
  if (typeof action === "string" && action.startsWith("revert.")) {
    throw new Error("Revert entries themselves are immutable and cannot be reverted.");
  }
  if (target_table === "properties") {
    throw new Error("Review listing changes in Property Review Queue or System Operations. Property audit entries cannot be replayed.");
  } else if (target_table === "blocked_access") {
    const { error: delErr } = await admin.from("blocked_access").delete().eq("id", target_id);
    if (delErr) throw new Error(`Could not revert block entry: ${delErr.message}`);
  } else if (target_table === "verification_requests") {
    const { error: verErr } = await admin
      .from("verification_requests")
      .update({ status: "pending", decided_at: null })
      .eq("id", target_id);
    if (verErr) throw new Error(`Could not revert verification request: ${verErr.message}`);
  } else {
    throw new Error(`Reverting actions on "${target_table}" is not supported.`);
  }

  // Record strict immutable audit log of the revert action
  await logActionStrict({
    staff,
    action: `revert.${action}`,
    targetTable: target_table,
    targetId: target_id,
    reason: `Reverted previous action #${actionId}`,
    metadata: { reverted_action_id: actionId },
  });

  revalidatePath("/dashboard/audit");
  revalidatePath("/dashboard/cms");
  revalidatePath("/dashboard/security");
}
