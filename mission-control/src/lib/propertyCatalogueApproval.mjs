import { randomUUID } from "node:crypto";
import { matchCatalogueSnapshot } from "./propertyCatalogueTransition.mjs";

const BLOCKED = new Set(["live", "approved", "archived", "off_market", "suspended", "staff_suspended", "permanently_removed", "rejected"]);
const APPROVAL_FIELDS = ["creation_source", "pdf_verified", "pdf_source_url", "location", "type", "space_category", "price", "last_verified_date"];
const RECORD_ID = /^rec[A-Za-z0-9]+$/;

export function canApproveCatalogueListing(property) {
  return !property.archived_at && !property.permanently_removed_at &&
    !property.publication_sync_state && !property.publication_sync_attempt_id &&
    ["submitted", "pending"].includes(property.pipeline_status) &&
    ![property.lifecycle_state, property.moderation_status].some((state) => BLOCKED.has(state));
}

export async function approveCatalogueListing({ admin, property, provider, recordIntent, recordFailure, now = new Date().toISOString() }) {
  if (!canApproveCatalogueListing(property)) {
    return { error: "Only an active pending submission can be approved. Refresh the queue." };
  }
  if (!Object.hasOwn(property, "publication_external_record_id") || !Object.hasOwn(property, "publication_sync_attempt_id")) {
    return { error: "Publication identity storage is unavailable." };
  }
  const wasPublished = Boolean(property.canonical_slug || property.canonical_slug_locked_at ||
    property.published_at || property.publication_external_record_id || property.details?.airtable_record_id);
  let binding = null;
  if (wasPublished) {
    if (!property.canonical_slug || !RECORD_ID.test(property.publication_external_record_id || "")) {
      return { error: "Verify this listing’s public record before approving it." };
    }
    binding = { slug: property.canonical_slug, recordId: property.publication_external_record_id };
  }

  const id = property.id;
  const attemptId = randomUUID();
  const update = (values) => admin.from("properties").update(values).eq("id", id);
  const reserve = {
    publication_sync_state: "pending",
    publication_sync_attempt_id: attemptId,
    publication_sync_started_at: now,
  };
  const release = {
    publication_sync_state: null,
    publication_sync_attempt_id: null,
    publication_sync_started_at: null,
    publication_external_slug: null,
    publication_sync_error: null,
  };
  await recordIntent(attemptId);
  const reservation = await matchCatalogueSnapshot(update(reserve), property, APPROVAL_FIELDS).select("id").maybeSingle();
  if (reservation.error || !reservation.data) return { error: "The submission changed. Refresh the queue before trying again." };

  const ownedAttempt = (values) => update(values).eq("publication_sync_attempt_id", attemptId);
  const listing = {
    ...property,
    seo_title: typeof property.details?.seo_title === "string" ? property.details.seo_title.slice(0, 255) : undefined,
    seo_description: typeof property.details?.seo_description === "string" ? property.details.seo_description.slice(0, 500) : undefined,
    last_verified_date: property.last_verified_date || now,
  };
  const success = async () => ({
    success: true, slug: binding.slug, recordId: binding.recordId, publicCachePending: !(await provider.refresh()).purged,
  });
  let stagedId = null;
  let activationAttempted = false;
  let queueWriteAttempted = false;
  let reservedAddress = false;
  try {
    if (!binding) {
      const draft = await provider.stage(listing);
      if (RECORD_ID.test(draft?.id || "")) stagedId = draft.id;
      const slug = draft?.fields?.Slug;
      if (!stagedId || typeof slug !== "string" || !slug || slug !== slug.trim().toLowerCase() ||
          (draft.fields.Approved_For_ScoutIt !== undefined && draft.fields.Approved_For_ScoutIt !== false)) {
        throw new Error("Airtable did not confirm a private stage with its formula address");
      }
      binding = { slug, recordId: stagedId };
      reservedAddress = await provider.isReserved(binding, id);
      if (reservedAddress) throw new Error("The formula address is reserved");
      const recorded = await matchCatalogueSnapshot(ownedAttempt({
        publication_external_record_id: stagedId,
        publication_external_slug: slug,
      }), { ...property, ...reserve }, APPROVAL_FIELDS).select("id").maybeSingle();
      if (recorded.error || !recorded.data) throw new Error("The submission changed after staging");
    }

    activationAttempted = true;
    await provider.activate(binding, listing);
    queueWriteAttempted = true;
    const saved = await matchCatalogueSnapshot(ownedAttempt({
      moderation_status: "approved", pipeline_status: "approved", lifecycle_state: "live",
      slug: binding.slug, canonical_slug: binding.slug,
      canonical_slug_locked_at: property.canonical_slug_locked_at || now,
      published_at: property.published_at || now, last_verified_date: listing.last_verified_date,
      publication_external_record_id: binding.recordId, withdrawn_at: null, quietly_open_to_offers: false,
      rejection_reason: null, ...release,
    }), { ...property, ...reserve, publication_external_record_id: binding.recordId }, APPROVAL_FIELDS)
      .select("id, canonical_slug, publication_external_record_id").maybeSingle();
    if (saved.error || saved.data?.canonical_slug !== binding.slug || saved.data?.publication_external_record_id !== binding.recordId) {
      throw new Error("Supabase did not confirm the guarded approval");
    }
  } catch (error) {
    console.error("[STAFF APPROVAL] Publication unconfirmed:", error?.code || error?.name);
    let recovered = false;
    let publicCachePending = false;
    try {
      if (queueWriteAttempted) {
        const latest = await admin.from("properties").select("*").eq("id", id).maybeSingle();
        const row = latest.data;
        if (latest.error || !row) throw new Error("Cannot confirm the current listing");
        if (row.pipeline_status === "approved" && row.lifecycle_state === "live" &&
            row.canonical_slug === binding.slug && row.publication_external_record_id === binding.recordId) return success();
        if (row.publication_sync_attempt_id !== attemptId || row.pipeline_status === "approved") {
          throw new Error("A different operation owns the listing");
        }
      }
      if (stagedId) {
        await provider.remove(stagedId);
        if (activationAttempted) publicCachePending = !(await provider.refresh({ withdrawal: true })).purged;
      } else if (binding && activationAttempted && error?.code !== "AIRTABLE_APPROVAL_PREFLIGHT") {
        publicCachePending = !(await provider.withdraw(binding)).purged;
      } else {
        throw new Error("No confirmed provider identity for recovery");
      }
      const released = await ownedAttempt({
        ...release, publication_external_record_id: wasPublished ? binding.recordId : null,
      }).select("id").maybeSingle();
      recovered = !released.error && Boolean(released.data);
    } catch (recoveryError) {
      console.error("[STAFF APPROVAL] Recovery unconfirmed:", recoveryError?.code || recoveryError?.name);
    }
    if (!recovered) {
      await ownedAttempt({
        publication_sync_state: "reconciliation_required",
        publication_external_record_id: binding?.recordId || stagedId,
        publication_external_slug: binding?.slug || null,
        publication_sync_error: "staff_approval_unconfirmed",
      }).select("id").maybeSingle();
    }
    await recordFailure({ attemptId, recordId: binding?.recordId || stagedId, recovered, publicCachePending });
    return {
      error: recovered
        ? reservedAddress ? "This public address is already reserved." : "Approval failed. The listing remains private."
        : "Approval could not be confirmed. Review the publication before retrying.",
      reconciliationRequired: !recovered,
      publicCachePending,
    };
  }
  return success();
}
