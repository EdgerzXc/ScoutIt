"use server";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentStaff, assertTier, logActionStrict, TIERS } from "@/lib/rbac";
import { withdrawBoundProperty } from "@/lib/airtable";
import { approveStaffListing } from "@/lib/staffCatalogueApproval";
import { applyCatalogueTransition, planCatalogueTransition } from "@/lib/propertyCatalogueTransition.mjs";
import { recordSystemEvent } from "@/lib/systemEvents";
import { EVENTS } from "@/lib/systemEventPolicy.mjs";
import { notifyUser } from "@/lib/notifications";
import { reservePublicationAccount } from "@/lib/publicationAccount.mjs";

const ARCHIVED_OR_OFF_MARKET = new Set(["archived", "off_market"]);
const MAX_BULK_ARCHIVE_IDS = 100;
const PROPERTY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function approveProperty(formData) {
  return approveStaffListing({ propertyId: formData.get("propertyId")?.toString() });
}

async function runTransition(admin, plan, staff, action, reason) {
  const targetId = plan.property.id;
  const audit = { staff, targetTable: "properties", targetId, reason };
  const account = await reservePublicationAccount(admin, {ownerId: plan.property.owner_id, propertyId: targetId});
  if (!account.ok) return {error: account.error, code: account.code};
  let started = false;
  let result;
  try {
    const current = await admin.from("properties").select("*").eq("id", targetId).maybeSingle();
    if (current.error || !current.data || current.data.owner_id !== plan.property.owner_id) {
      return {error: "The listing changed. Refresh the queue before trying again."};
    }
    plan = planCatalogueTransition(current.data, action, reason);
    if (plan.error) return plan;
    if (action === "reject" && (plan.binding || plan.archived ||
        [current.data.lifecycle_state, current.data.pipeline_status].some(state => ARCHIVED_OR_OFF_MARKET.has(state)))) {
      assertTier(staff, TIERS.OPS_MANAGER);
    }
    result = await applyCatalogueTransition({
      admin,
      plan,
      withdraw: async (binding) => {
        if (account.lease) {
          await account.lease.update("start", {stage: `staff_${action}_public`, ...binding});
          started = true;
        }
        const cache = await withdrawBoundProperty(binding);
        if (account.lease) await account.lease.update("checkpoint", {stage: `staff_${action}_private`});
        return cache;
      },
      recordIntent: () => logActionStrict({ ...audit, action: "property." + action + ".intent" }),
      recordFailure: (detail) => recordSystemEvent({
        event: EVENTS.AIRTABLE_SYNC_FAILED,
        severity: "error",
        subjectTable: "properties",
        subjectId: targetId,
        summary: "Staff catalogue change requires reconciliation.",
        detail,
      }),
    });
    if (!result.success) return result;

    const auditSaved = await logActionStrict({
      ...audit, action: "property." + action, metadata: { publicCachePending: Boolean(result.publicCachePending) },
    }).then(() => true, () => false);
    const warning = [
      result.publicCachePending ? "Public catalogue refresh is unconfirmed." : null,
      auditSaved ? null : "The completion audit is unconfirmed.",
    ].filter(Boolean).join(" ");
    result.warning = warning;
    return result;
  } finally {
    if (account.lease) {
      const hold = started && (!result?.success || result.publicCachePending);
      try {
        await account.lease.update(hold ? "hold" : "release");
        if (hold && result) result.reservationPending = true;
      } catch {
        if (result) result.reservationPending = true;
        if (started) await account.lease.update("hold").catch(() => {});
        await recordSystemEvent({event: EVENTS.AIRTABLE_SYNC_FAILED, severity: "error",
          subjectTable: "owner_publication_attempts", subjectId: account.lease.id,
          summary: "Staff catalogue account reservation needs review", detail: {propertyId: targetId, action}}).catch(() => {});
      }
      if (result?.success && result.reservationPending) result.warning = [result.warning,
        "The account needs review before another publication."].filter(Boolean).join(" ");
    }
  }
}

async function changeSingleProperty(formData, action, reason) {
  try {
    const staff = await getCurrentStaff();
    assertTier(staff, action === "reject" ? TIERS.AGENT : TIERS.OPS_MANAGER);
    const id = formData.get("propertyId")?.toString().trim();
    if (!id || !PROPERTY_ID.test(id)) return { error: "Select a valid listing." };

    const admin = createAdminClient();
    const { data: property, error } = await admin.from("properties").select("*").eq("id", id).maybeSingle();
    if (error || !property) return { error: "Could not load the listing." };
    const plan = planCatalogueTransition(property, action, reason);
    if (plan.error) return plan;
    if (action === "reject" && (plan.binding || plan.archived ||
        [property.lifecycle_state, property.pipeline_status].some((state) => ARCHIVED_OR_OFF_MARKET.has(state)))) {
      assertTier(staff, TIERS.OPS_MANAGER);
    }

    const result = await runTransition(admin, plan, staff, action, reason);
    if (!result.success) return result;
    const settled = result.property;
    if (action === "reject" && settled.owner_id) {
      await notifyUser(admin, {
        userId: settled.owner_id,
        title: "Listing Needs Attention",
        desc: `Your listing "${settled.title || "Property"}" was not approved: ${reason}`,
        icon: "⚠️",
        propertyId: id,
        notificationType: "property_rejected",
      }).catch(() => console.error("[STAFF CATALOGUE] Rejection notification unconfirmed:", id));
    }
    return { success: true, warning: result.warning };
  } catch (error) {
    console.error("[STAFF CATALOGUE] Change failed:", error?.code || error?.name);
    return { error: "The listing status update could not be completed." };
  }
}

export async function rejectProperty(formData) {
  const label = formData.get("reasonLabel")?.toString().trim();
  const note = formData.get("reasonNote")?.toString().trim();
  if (!label) return { error: "Choose a rejection reason." };
  return changeSingleProperty(formData, "reject", (note ? `${label} — ${note}` : label).slice(0, 1000));
}

export async function setPropertyArchived(formData) {
  const nextValue = formData.get("nextValue");
  if (nextValue !== "true" && nextValue !== "false") return { error: "Choose an archive action." };
  const reason = formData.get("reason")?.toString().trim().slice(0, 1000) || null;
  if (nextValue === "true" && !reason) return { error: "Enter a reason to archive the listing." };
  return changeSingleProperty(formData, nextValue === "true" ? "archive" : "restore", reason);
}

export async function bulkArchiveProperties(propertyIds, reason) {
  const completedIds = [];
  const warnings = new Set();
  try {
    const staff = await getCurrentStaff();
    assertTier(staff, TIERS.OPS_MANAGER);
    const cleanReason = typeof reason === "string" ? reason.trim().slice(0, 1000) : "";
    if (!cleanReason) return { error: "Enter a reason to archive these listings.", completedIds };
    if (!Array.isArray(propertyIds) || !propertyIds.length || propertyIds.length > MAX_BULK_ARCHIVE_IDS ||
        propertyIds.some((id) => typeof id !== "string" || !PROPERTY_ID.test(id))) {
      return { error: "Select up to 100 valid listings to archive.", completedIds };
    }

    const ids = [...new Set(propertyIds)];
    const admin = createAdminClient();
    const { data, error } = await admin.from("properties").select("*").in("id", ids);
    if (error || data?.length !== ids.length) return { error: "Some listings could not be loaded. Refresh the queue.", completedIds };
    const byId = new Map(data.map((row) => [row.id, row]));
    const plans = ids.map((id) => planCatalogueTransition(byId.get(id), "archive", cleanReason));
    const blocked = plans.find((plan) => plan.error);
    if (blocked) return { error: blocked.error, completedIds };

    for (const plan of plans) {
      const result = await runTransition(admin, plan, staff, "archive", cleanReason);
      if (!result.success) {
        if (result.publicCachePending) warnings.add("Public catalogue refresh is unconfirmed.");
        return { error: result.error, completedIds, warning: [...warnings].join(" ") };
      }
      completedIds.push(plan.property.id);
      if (result.warning) warnings.add(result.warning);
    }
    return { success: true, completedIds, warning: [...warnings].join(" ") };
  } catch (error) {
    console.error("[STAFF CATALOGUE] Batch failed:", error?.code || error?.name);
    return { error: "Bulk archive could not be completed.", completedIds };
  } finally {
    if (completedIds.length) revalidatePath("/dashboard/cms");
  }
}
