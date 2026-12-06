import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { escapeAirtableFormulaString } from "./airtableFormula.mjs";
import { getAirtableOperationConfiguration, loadPropertyCmsTableSchema, SAMPLE_PROPERTY_SLUGS } from "./sampleDataOperation";
import { heldIdentity, heldSnapshot, HELD_PROPERTY_FIELDS, HELD_REASONS, reviewHeldCatalogue } from "./heldCataloguePolicy.mjs";

const COLUMNS = HELD_PROPERTY_FIELDS.join(", ");
const API = "https://api.airtable.com/v0";

export async function loadHeldCatalogueListings() {
  const admin = createAdminClient();
  const { data, error } = await admin.from("properties").select(COLUMNS)
    .in("publication_sync_state", ["pending", "reconciliation_required", "external_applied"])
    .order("publication_sync_started_at", { ascending: true }).limit(51);
  if (error || !Array.isArray(data)) {
    return { error: ["42703", "PGRST204"].includes(error?.code)
      ? "The publication identity migration is required to load holds."
      : "Publication holds could not be loaded." };
  }
  return {
    truncated: data.length > 50,
    listings: data.slice(0, 50).map((row) => {
      const identity = heldIdentity(row);
      return {
        id: row.id, title: row.title, startedAt: row.publication_sync_started_at,
        status: Object.hasOwn(HELD_REASONS, row.publication_sync_error)
          ? HELD_REASONS[row.publication_sync_error] : null,
        address: row.canonical_slug || row.publication_external_slug,
        needsEvidence: !identity.error, block: identity.error || null,
      };
    }),
  };
}

async function providerRead(url, key, method = "GET") {
  const response = await fetch(url, {
    method, headers: { Authorization: `Bearer ${key}` },
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(5500),
  });
  if (response.status === 404 && method === "GET") return null;
  if (!response.ok) throw new Error("Airtable evidence is temporarily unavailable.");
  return response.json();
}

export async function loadHeldCatalogueReview(id) {
  const admin = createAdminClient();
  const result = await admin.from("properties").select(COLUMNS).eq("id", id).maybeSingle();
  if (result.error || !result.data) return { error: "The listing could not be loaded." };
  const row = result.data;
  const identity = heldIdentity(row);
  if (identity.error) return { error: identity.error };
  const { baseId, apiKey } = getAirtableOperationConfiguration();
  const table = await loadPropertyCmsTableSchema();
  const tableId = table.id;
  if (typeof tableId !== "string" || !/^tbl[A-Za-z0-9]+$/.test(tableId)) return { error: "The Airtable table could not be verified." };
  const endpoint = `${API}/${baseId}/${tableId}`;
  const exact = encodeURIComponent(`{Slug}='${escapeAirtableFormulaString(identity.slug)}'`);
  const [record, byAddress] = await Promise.all([
    providerRead(`${endpoint}/${identity.recordId}`, apiKey),
    providerRead(`${endpoint}?filterByFormula=${exact}&maxRecords=2`, apiKey),
  ]);
  if (!Array.isArray(byAddress?.records)) return { error: "The Airtable address could not be verified." };
  const match = byAddress.records[0];
  const evidence = {
    record, baseId, tableId,
    duplicate: record
      ? byAddress.records.length !== 1 || match?.id !== identity.recordId ||
        (match.fields?.Approved_For_ScoutIt === true) !== (record.fields?.Approved_For_ScoutIt === true)
      : byAddress.records.length !== 0,
    sample: Boolean(record?.fields?.Is_Sample) || SAMPLE_PROPERTY_SLUGS.includes(identity.slug),
  };
  const review = reviewHeldCatalogue(row, identity, evidence);
  return review.error ? review : { review, identity, row, record, baseId, tableId };
}

export async function deleteReviewedPrivateStage({ identity, baseId, tableId }) {
  const config = getAirtableOperationConfiguration();
  if (config.baseId !== baseId || !identity.staged) throw new Error("The staged listing changed.");
  const receipt = await providerRead(`${API}/${baseId}/${tableId}/${identity.recordId}`, config.apiKey, "DELETE");
  if (receipt?.id !== identity.recordId || receipt.deleted !== true) {
    throw new Error("Airtable did not confirm removal of the private stage.");
  }
}

export async function releaseHeldCatalogueRow({ row, identity }) {
  const admin = createAdminClient();
  let query = admin.from("properties").update({
    publication_sync_state: null,
    publication_sync_attempt_id: null,
    publication_sync_started_at: null,
    publication_sync_error: null,
    publication_external_slug: null,
    ...(identity.staged ? { publication_external_record_id: null } : {}),
  });
  for (const [key, value] of Object.entries(heldSnapshot(row))) {
    query = value === null ? query.is(key, null) : query.eq(key, value);
  }
  const result = await query.select("id, publication_sync_state, publication_sync_attempt_id").maybeSingle();
  return !result.error && result.data?.id === row.id && result.data.publication_sync_state === null && result.data.publication_sync_attempt_id === null;
}
