import { fetchWithRetry } from "@/lib/fetchWithRetry";
import { getPublicationBinding } from "@/lib/propertyLifecycle";

export async function stampAirtableFreshness({
  slug,
  recordId,
  isoDate,
  apiKey = process.env.AIRTABLE_API_KEY,
  baseId = process.env.AIRTABLE_BASE_ID,
}) {
  if (!apiKey || !baseId) return { ok: false, reason: "missing_configuration" };

  const timestamp = Date.parse(isoDate);
  const binding = getPublicationBinding({ canonical_slug: slug, publication_external_record_id: recordId });
  if (!binding || !Number.isFinite(timestamp)) return { ok: false, reason: "missing_identity" };

  const url = `https://api.airtable.com/v0/${baseId}/PROPERTIES_CMS/${binding.recordId}`;
  const headers = { Authorization: `Bearer ${apiKey}` };
  const request = { headers, cache: "no-store", redirect: "error" };
  const policy = { circuit: "airtable-freshness" };
  const isBoundListing = (record) =>
    record?.id === binding.recordId &&
    record.fields?.Slug === binding.slug &&
    record.fields?.Approved_For_ScoutIt === true;

  try {
    const lookup = await fetchWithRetry(url, request, policy);
    if (!lookup.ok) return { ok: false, reason: "lookup_failed" };
    const record = await lookup.json();
    if (!isBoundListing(record)) return { ok: false, reason: "binding_mismatch" };
    if (Date.parse(record.fields.Last_Verified_Date) > timestamp) {
      return { ok: false, reason: "newer_public_verification" };
    }

    const receipt = await fetchWithRetry(
      url,
      {
        ...request,
        method: "PATCH",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ fields: { Last_Verified_Date: isoDate } }),
      },
      policy,
    );
    if (!receipt.ok) return { ok: false, reason: "patch_failed" };

    const updated = await receipt.json();
    if (!isBoundListing(updated) || Date.parse(updated.fields.Last_Verified_Date) !== timestamp) {
      return { ok: false, reason: "patch_unconfirmed" };
    }
    const readback = await fetchWithRetry(url, request, policy);
    if (!readback.ok) return {ok: false, reason: "readback_failed"};
    const confirmed = await readback.json();
    if (!isBoundListing(confirmed) || Date.parse(confirmed.fields.Last_Verified_Date) !== timestamp) {
      return {ok: false, reason: "readback_unconfirmed"};
    }
    return { ok: true, recordId: binding.recordId };
  } catch (error) {
    console.error("[airtable freshness] sync failed:", error?.name);
    return { ok: false, reason: "request_failed" };
  }
}
