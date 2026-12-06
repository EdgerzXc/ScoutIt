import "server-only";

import { createHash } from "node:crypto";
import { airtableOperationRequest, getAirtableOperationConfiguration } from "./sampleDataOperation";
import { isCanonicalAddress, isRecordId } from "./propertyLifecycleReview.mjs";

const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export async function listOwnerPublicationHolds(admin) {
  const { data, error } = await admin.from("owner_publication_attempts")
    .select("attempt_id, property_id, updated_at")
    .eq("kind", "owner")
    .or("state.eq.reconciliation_required,and(state.eq.writing,deadline_at.lte." + new Date().toISOString() + ")")
    .order("updated_at").order("attempt_id").limit(21);
  if (error || !Array.isArray(data)) return { rows: [], unavailable: true, limited: false };
  return { rows: data.slice(0, 20), unavailable: false, limited: data.length > 20 };
}

async function loadRecords(ids, slugs) {
  const { baseId } = getAirtableOperationConfiguration();
  const filter = slugs.map((slug) => "{Slug}='" + slug + "'");
  const params = new URLSearchParams({
    filterByFormula: filter.length === 1 ? filter[0] : "OR(" + filter.join(",") + ")",
    maxRecords: String(ids.length + 1),
  });
  for (const field of ["Slug", "Approved_For_ScoutIt"]) params.append("fields[]", field);
  const result = await airtableOperationRequest("https://api.airtable.com/v0/" + baseId + "/PROPERTIES_CMS?" + params, {
    signal: AbortSignal.timeout(5000), redirect: "error",
  });
  if (!Array.isArray(result.records) || result.offset) throw new Error("Airtable record lookup was incomplete.");
  const records = new Map();
  for (const record of result.records) {
    const approved = record.fields?.Approved_For_ScoutIt;
    if (!ids.includes(record.id) || records.has(record.id) || !isCanonicalAddress(record.fields?.Slug) ||
        (approved !== undefined && typeof approved !== "boolean")) throw new Error("Airtable record lookup did not match.");
    records.set(record.id, { recordId: record.id, slug: record.fields.Slug, approved: approved === true });
  }
  return records;
}

function matches(listing, record, owner, slug) {
  return Boolean(listing && record && listing.owner === owner && listing.updatedIdentity &&
    listing.recordId === record.recordId && listing.slug === slug && record.slug === slug &&
    typeof listing.public === "boolean" && listing.public === record.approved);
}

export async function reviewOwnerPublicationHold(admin, attemptId) {
  const { data: snapshot, error } = await admin.rpc("read_owner_publication_hold", { p_attempt: attemptId });
  if (error) throw new Error("Could not read the publication hold. Check the recovery schema.");
  if (!snapshot?.attempt || snapshot.attempt.kind !== "owner") throw new Error("This publication hold is no longer available. Refresh the list.");
  const { attempt, listing, former } = snapshot;
  const hasSwap = attempt.swap_external_record_id != null;
  const ids = [attempt.external_record_id, ...(hasSwap ? [attempt.swap_external_record_id] : [])];
  const slugs = [attempt.external_slug, ...(hasSwap ? [former?.slug] : [])];
  const identified = ids.every(isRecordId) && new Set(ids).size === ids.length &&
    slugs.every(isCanonicalAddress) && new Set(slugs).size === slugs.length;
  const found = identified ? await loadRecords(ids, slugs) : new Map();
  const records = { listing: found.get(ids[0]) ?? null, former: hasSwap ? found.get(ids[1]) ?? null : null };
  const needsSwap = hasSwap && (!matches(former, records.former, attempt.owner_id, former?.slug) || former.public === listing?.public);
  const ready = matches(listing, records.listing, attempt.owner_id, attempt.external_slug) && !needsSwap;
  const reason = !identified ? "The interrupted request has no verified Airtable record to compare."
    : !ready ? "The listing records or their public status still differ. Keep the hold while you reconcile them."
    : null;
  return {
    snapshot, records,
    preview: {
      hash: ready ? hash({ snapshot, records }) : null,
      reason,
      listing: { title: listing?.title ?? null, slug: listing?.slug ?? null, private: listing?.public ?? null, airtable: records.listing?.approved ?? null },
      former: hasSwap ? { title: former?.title ?? null, slug: former?.slug ?? null, private: former?.public ?? null, airtable: records.former?.approved ?? null } : null,
    },
  };
}
