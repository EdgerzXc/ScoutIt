import "server-only";
import { getCurrentStaff, assertTier, logActionStrict, TIERS } from "@/lib/rbac";
import { createAdminClient } from "@/lib/supabase/admin";
import { activatePropertyApproval, removeStagedPropertyApproval, stagePropertyApproval, withdrawBoundProperty } from "@/lib/airtable";
import { purgePublicCatalogueCache } from "@/lib/publicCatalogueCache";
import { getPdfPublicationBlock } from "@/lib/propertyPdfReview";
import { approveCatalogueListing } from "@/lib/propertyCatalogueApproval.mjs";
import { EVENTS } from "@/lib/systemEventPolicy.mjs";
import { recordSystemEvent } from "@/lib/systemEvents";
import { reservePublicationAccount } from "@/lib/publicationAccount.mjs";
import { checkStaffPublicationCapacity } from "@/lib/staffPublicationCapacity.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function approveStaffListing({ propertyId, reason }) {
  let accountLease = null;
  let leaseStarted = false;
  let disposition = "release";
  let finalized = false;
  async function checkpoint(stage, binding = {}) {
    if (!accountLease) return;
    await accountLease.update(leaseStarted ? "checkpoint" : "start", { stage, recordId: binding.recordId, slug: binding.slug });
    leaseStarted = true;
    disposition = "hold";
  }
  try {
    const staff = await getCurrentStaff();
    assertTier(staff, TIERS.OPS_MANAGER);
    if (typeof propertyId !== "string" || !UUID.test(propertyId)) return { error: "Select a valid listing." };
    if (!process.env.AIRTABLE_API_KEY || !process.env.AIRTABLE_BASE_ID) return { error: "The public catalogue is temporarily unavailable." };

    const admin = createAdminClient();
    const { data: property, error } = await admin.from("properties").select("*").eq("id", propertyId).maybeSingle();
    if (error || !property) return { error: "Could not load the listing." };
    if (getPdfPublicationBlock(property)) return { error: "Verify the PDF-assisted draft against its source before approval." };

    const reservation = await reservePublicationAccount(admin, {ownerId: property.owner_id, propertyId});
    if (!reservation.ok) return {error: reservation.error, code: reservation.code};
    accountLease = reservation.lease;
    const capacity = await checkStaffPublicationCapacity(admin, property);
    if (!capacity.ok) return { error: capacity.error, code: capacity.code };

    const audit = {
      staff, targetTable: "properties", targetId: propertyId,
      reason: typeof reason === "string" && reason.trim() ? reason.trim().slice(0, 1000) : "Approved in Mission Control",
    };
    const result = await approveCatalogueListing({
      admin,
      property,
      provider: {
        async stage(listing) {
          await checkpoint("staff_prepare_public");
          const staged = await stagePropertyApproval(listing);
          if (/^rec[A-Za-z0-9]+$/.test(staged?.id || "") && typeof staged.fields?.Slug === "string") {
            await checkpoint("staff_private_stage", {recordId: staged.id, slug: staged.fields.Slug});
          }
          return staged;
        },
        async activate(binding, listing) { await checkpoint("staff_activate_public", binding); return activatePropertyApproval(binding, listing); },
        async remove(recordId) { await checkpoint("staff_remove_private", {recordId}); return removeStagedPropertyApproval(recordId); },
        async withdraw(binding) { await checkpoint("staff_withdraw_public", binding); return withdrawBoundProperty(binding); },
        refresh: purgePublicCatalogueCache,
        async isReserved({ slug }, id) {
          const lookups = await Promise.all([
            admin.from("properties").select("id").eq("canonical_slug", slug).neq("id", id).limit(1),
            admin.from("property_slug_history").select("old_slug").eq("old_slug", slug).limit(1),
            admin.from("property_slug_redirects").select("old_slug").eq("old_slug", slug).limit(1),
          ]);
          if (lookups.some(({ data, error: lookupError }) => lookupError || !Array.isArray(data))) {
            throw new Error("The public address reservations could not be checked.");
          }
          return lookups.some(({ data }) => data.length > 0);
        },
      },
      recordIntent: (attemptId) => logActionStrict({ ...audit, action: "property.approve_publish.intent", metadata: { attemptId, accountAttemptId: accountLease?.id || null } }),
      recordFailure: (detail) => recordSystemEvent({
        event: EVENTS.AIRTABLE_PUBLISH_FAILED, severity: "error", subjectTable: "properties", subjectId: propertyId,
        summary: "Mission Control approval was not confirmed.", detail,
      }),
    });
    disposition = result.reconciliationRequired ? "hold" : "release";
    if (!result.success) return result;

    const audited = await logActionStrict({
      ...audit, action: "property.approve_publish", metadata: { recordId: result.recordId, slug: result.slug },
    }).then(() => true, () => false);
    let accountPending = false;
    if (accountLease) {
      try { await accountLease.update("release"); finalized = true; }
      catch { accountPending = true; disposition = "hold"; }
    }
    return {
      ...result,
      warning: [
        result.publicCachePending ? "Public catalogue refresh is unconfirmed." : null,
        audited ? null : "The completion audit is unconfirmed.",
        accountPending ? "Publication saved. The account reservation needs review before another publication." : null,
      ].filter(Boolean).join(" "),
    };
  } catch (error) {
    console.error("[STAFF APPROVAL] Request unconfirmed:", error?.code || error?.name);
    return { error: "Approval could not be completed." };
  } finally {
    if (accountLease && !finalized) await accountLease.update(disposition).catch(async () => {
      await recordSystemEvent({ event: EVENTS.AIRTABLE_PUBLISH_FAILED, severity: "error",
        subjectTable: "owner_publication_attempts", subjectId: accountLease.id,
        summary: "Staff publication account reservation needs review", detail: { disposition } });
    });
  }
}
