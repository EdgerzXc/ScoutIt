"use server";

import { getCurrentStaff, assertTier, logActionStrict, TIERS } from "@/lib/rbac";
import { createAdminClient } from "@/lib/supabase/admin";
import { approveStaffListing } from "@/lib/staffCatalogueApproval";
import { canApproveCatalogueListing } from "@/lib/propertyCatalogueApproval.mjs";
import { matchCatalogueSnapshot } from "@/lib/propertyCatalogueTransition.mjs";
import { listPropertyPdfReviews, loadPropertyPdfReview, verifyPropertyPdfDraft } from "@/lib/propertyPdfReview";

export async function loadSubmissionsQueue() {
  const staff = await getCurrentStaff();
  assertTier(staff, TIERS.OPS_MANAGER);

  const admin = createAdminClient();

  const [submissionsRes, pdfReviewQueue] = await Promise.all([
    admin
      .from("properties")
      .select("id, title, location, type, space_category, pipeline_status, created_at, creation_source, pdf_verified")
      .in("pipeline_status", ["submitted", "pending"])
      .order("created_at", { ascending: true })
      .limit(50),
    staff.tier >= TIERS.OPS_MANAGER ? listPropertyPdfReviews(admin, 50) : { drafts: [] },
  ]);

  return {
    submissions: submissionsRes.data || [],
    submissionQueueError: submissionsRes.error ? "Could not load the submissions queue." : null,
    pdfDrafts: pdfReviewQueue.drafts,
    pdfQueueError: pdfReviewQueue.error || null,
  };
}

export async function loadPdfReviewAction(propertyId) {
  const staff = await getCurrentStaff();
  assertTier(staff, TIERS.OPS_MANAGER);

  if (typeof propertyId !== "string" || !propertyId.trim()) return { error: "A property ID is required." };
  return loadPropertyPdfReview(createAdminClient(), propertyId.trim());
}

export async function verifyPdfDraftAction(input) {
  const staff = await getCurrentStaff();
  assertTier(staff, TIERS.OPS_MANAGER);

  const result = await verifyPropertyPdfDraft(createAdminClient(), input, staff.id);
  if (result.error) return { error: result.error, status: result.status };
  return { success: true, cleanupPending: result.cleanupPending, discarded: Boolean(result.discarded) };
}

export async function approveSubmissionAction(input) {
  return approveStaffListing(input || {});
}

export async function generatePropertySeoAction({ propertyId } = {}) {
  const staff = await getCurrentStaff();
  assertTier(staff, TIERS.OPS_MANAGER);
  if (typeof propertyId !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(propertyId)) {
    return { error: "Select a valid listing." };
  }

  const admin = createAdminClient();
  const { data: property, error } = await admin.from("properties").select("*").eq("id", propertyId).maybeSingle();
  if (error || !property) return { error: "Could not load the listing." };
  if (!canApproveCatalogueListing(property)) {
    return { error: "Metadata can only be prepared for an active pending submission." };
  }

  const cleanTitle = (property.title || "").trim();
  const location = (property.location || "").trim();
  const title = (cleanTitle + " | ScoutIt").slice(0, 60);
  const description = [cleanTitle, location ? "in " + location : "", "on ScoutIt."].filter(Boolean).join(" ").slice(0, 160);
  await logActionStrict({
    staff,
    action: "STAFF_PROPERTY_SEO_PREPARED",
    targetTable: "properties",
    targetId: propertyId,
    reason: "Prepared search metadata for the pending submission",
  });
  const patch = { details: { ...property.details, seo_title: title, seo_description: description } };
  const result = await matchCatalogueSnapshot(
    admin.from("properties").update(patch).eq("id", propertyId), property, ["location"],
  ).select("id").maybeSingle();
  if (result.error || !result.data) return { error: "The listing changed. Refresh the queue before retrying." };
  return { success: true, title, description };
}
