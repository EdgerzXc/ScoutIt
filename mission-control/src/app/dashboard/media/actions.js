"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentStaff, assertTier, logActionStrict, TIERS } from "@/lib/rbac";
import { parseSynthesis, scoreCompleteness } from "@/lib/ingestSchema";
import { processPendingScans } from "@/lib/scanWorker";
import { sha256Hex } from "@/lib/fileScan";
import { syncMediaToAirtable } from "@/lib/airtable";
import { purgePublicCatalogueCache } from "@/lib/publicCatalogueCache";
import { getPublicCorrectionTarget } from "@/lib/propertyPublicCorrection.mjs";
import { publicMediaUrl } from "@/lib/publicMediaUrl.mjs";
import { applyStaffPropertyEdit } from "@/lib/staffPropertyEdit.mjs";
import { recordSystemEvent } from "@/lib/systemEvents";
import { EVENTS } from "@/lib/systemEventPolicy.mjs";

const LISTING_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** B1 Stage 1 — staff-triggered scan of the pending queue. */
export async function runScanQueue() {
  const staff = await getCurrentStaff();
  assertTier(staff, TIERS.AGENT);

  const admin = createAdminClient();
  const summary = await processPendingScans(admin);

  await logActionStrict({
    staff,
    action: "filescan.run",
    targetTable: "file_scans",
    targetId: `batch(${summary.processed})`,
    metadata: summary,
  });

  revalidatePath("/dashboard/media");
}

/**
 * B1 Stage 3 — secure staff download with pre-download re-check.
 * Only 'clean' files ever get a URL. The file is re-hashed at download time:
 * if the bytes changed since the scan (tampering), access is refused and the
 * row is flipped to suspicious. URLs are SHORT-LIVED signed URLs (5 min),
 * never permanent/public. Every download is logged.
 * @param {FormData} formData
 */
export async function requestScannedDownload(formData) {
  const staff = await getCurrentStaff();
  assertTier(staff, TIERS.AGENT);

  const scanId = formData.get("scanId")?.toString().trim();
  if (!scanId) throw new Error("Missing scan id.");

  const admin = createAdminClient();
  const { data: scan, error } = await admin
    .from("file_scans")
    .select("*")
    .eq("id", scanId)
    .single();
  if (error || !scan) throw new Error("Scan record not found.");

  if (scan.scan_status !== "scanned" || scan.scan_verdict !== "clean") {
    throw new Error("This file is not cleared for download (not scanned clean).");
  }

  // Re-check: re-download + re-hash. Bytes must match the scanned hash.
  const { data: blob, error: dlError } = await admin.storage
    .from(scan.bucket)
    .download(scan.storage_path);
  if (dlError || !blob) throw new Error("File unavailable for re-verification.");
  const currentHash = sha256Hex(Buffer.from(await blob.arrayBuffer()));
  if (scan.sha256 && currentHash !== scan.sha256) {
    const { error: tamperErr } = await admin
      .from("file_scans")
      .update({
        scan_verdict: "suspicious",
        scan_notes: `HASH MISMATCH at download time (was ${scan.sha256?.slice(0, 12)}…, now ${currentHash.slice(0, 12)}…) — possible tampering`,
      })
      .eq("id", scanId);
    if (tamperErr) {
      console.error("[MMC MEDIA] Failed to flag tampered scan:", tamperErr.message);
    }
    await logActionStrict({
      staff,
      action: "filescan.tamper_detected",
      targetTable: "file_scans",
      targetId: scanId,
      reason: "Hash mismatch at download time",
    });
    revalidatePath("/dashboard/media");
    throw new Error("File failed re-verification (hash changed since scan) — download blocked and file re-quarantined.");
  }

  const { data: signed, error: signError } = await admin.storage
    .from(scan.bucket)
    .createSignedUrl(scan.storage_path, 300); // 5 minutes
  if (signError || !signed?.signedUrl) throw new Error("Failed to issue download URL.");

  const { error: dlCountErr } = await admin
    .from("file_scans")
    .update({
      download_count: (scan.download_count ?? 0) + 1,
      last_downloaded_at: new Date().toISOString(),
      last_downloaded_by: staff.email,
    })
    .eq("id", scanId);
  if (dlCountErr) {
    throw new Error("Failed to update file download audit counters.");
  }

  await logActionStrict({
    staff,
    action: "filescan.download",
    targetTable: "file_scans",
    targetId: scanId,
    metadata: { path: scan.storage_path, verdict: scan.scan_verdict },
  });

  revalidatePath("/dashboard/media");
  return { url: signed.signedUrl, expiresIn: 300 };
}

/**
 * Concierge Ingest: staff paste the AI's JSON output for a raw upload, and we
 * map it onto the property draft. Server-verified identity, fully logged.
 * @param {FormData} formData
 */
export async function saveSynthesis(formData) {
  const staff = await getCurrentStaff();
  assertTier(staff, TIERS.AGENT);

  const propertyId = formData.get("propertyId")?.toString().trim();
  const rawJson = formData.get("rawJson")?.toString();
  if (!LISTING_ID.test(propertyId || "")) return { error: "Select a valid draft." };

  // Throws a friendly message if the pasted JSON is unusable.
  let parsed;
  try {
    parsed = parseSynthesis(rawJson);
  } catch {
    return { error: "Paste a valid listing synthesis object." };
  }
  const { patch, detailsPatch, confidence, gaps, warnings } = parsed;

  const admin = createAdminClient();

  const { data: current, error: readErr } = await admin
    .from("properties")
    .select("*")
    .eq("id", propertyId)
    .single();
  if (readErr || !current) return { error: "Could not load the draft." };
  const safePatch = { ...patch };
  if (Object.hasOwn(safePatch, "media_link") && !publicMediaUrl(safePatch.media_link)) {
    delete safePatch.media_link;
    warnings.push("A private or invalid media link was skipped.");
  }

  let intent;
  const result = await applyStaffPropertyEdit({
    admin, initial: current, operation: "staff_synthesis", reasonPrefix: "staff_edit",
    async plan(fresh, binding) {
      if (binding || fresh.canonical_slug || fresh.published_at || fresh.archived_at || fresh.withdrawn_at ||
          !["draft", "pending", "submitted", "draft_ready_for_review"].includes(fresh.pipeline_status)) {
        return {error: "Apply synthesis only to an active unpublished draft."};
      }
      const mergedDetails = {...(fresh.details || {}), ...detailsPatch,
        ...(confidence != null ? {synthesis_confidence: confidence} : {}),
        ...(gaps.length ? {synthesis_gaps: gaps} : {}), synthesized_by: staff.email, synthesized_at: new Date().toISOString()};
      return {patch: {...safePatch, details: mergedDetails,
        completeness_score: scoreCompleteness({...fresh, ...safePatch, details: mergedDetails}, detailsPatch),
        pipeline_status: "pending", moderation_status: "pending"}};
    },
    async recordIntent({attempt}) {
      intent = await logActionStrict({staff, action: "property.synthesize.intent", targetTable: "properties", targetId: propertyId,
        metadata: {attempt, fields: Object.keys(safePatch), detailKeys: Object.keys(detailsPatch)}});
    },
    async recordCompletion({attempt}) {
      await logActionStrict({staff, action: "property.synthesize", targetTable: "properties", targetId: propertyId,
        reason: confidence != null ? `Concierge synthesis (confidence ${confidence.toFixed(2)})` : "Concierge synthesis",
        metadata: {intent, attempt, fields: Object.keys(safePatch), detailKeys: Object.keys(detailsPatch), gaps, warnings}});
    },
    async recordFailure(metadata) {
      await logActionStrict({staff, action: "property.synthesize.failed", targetTable: "properties", targetId: propertyId,
        metadata: {intent, ...metadata}});
    },
  });
  const body = result.body;
  if (body.success) revalidatePath("/dashboard/media");
  return {...(body.success ? {success: true, savedLink: body.property.media_link, warnings: [...warnings, ...(body.warning ? [body.warning] : [])]} : {error: body.error}),
    ...(body.reservationPending ? {reservationPending: true, retryable: false} : {})};
}

/**
 * Edit the media / Spatial Vault link on a draft.
 * @param {FormData} formData
 */
export async function updateMedia(formData) {
  const staff = await getCurrentStaff();
  assertTier(staff, TIERS.AGENT);

  const propertyId = formData.get("propertyId")?.toString().trim();
  const input = formData.get("media_link");
  if (!LISTING_ID.test(propertyId || "") || typeof input !== "string") return { error: "Select a valid listing and media link." };
  const raw = input.trim();
  const mediaLink = raw ? publicMediaUrl(raw) : null;
  if (raw && !mediaLink) return { error: "Use a public HTTPS link without credentials or a signed access token." };

  const admin = createAdminClient();
  const { data: prop, error: readError } = await admin.from("properties").select("*").eq("id", propertyId).maybeSingle();
  if (readError || !prop) return { error: "Could not load the listing." };
  const target = getPublicCorrectionTarget(prop);
  if (target.error) return {error: target.error};
  let intent;
  const result = await applyStaffPropertyEdit({
    admin, initial: prop, operation: "staff_media", reasonPrefix: "staff_edit",
    async plan(current, binding) {
      if (binding && (staff.tier < TIERS.OPS_MANAGER || staff.aal !== "aal2")) {
        return {error: "An Ops Manager with verified MFA is required to change public media.", status: 403};
      }
      return {patch: {media_link: mediaLink}, binding};
    },
    async recordIntent({prepared, attempt}) {
      intent = await logActionStrict({staff, action: "media.update.intent", targetTable: "properties", targetId: propertyId,
        metadata: {attempt, recordId: prepared.binding?.recordId || null}});
    },
    async writePublic(binding) {
      const receipt = await syncMediaToAirtable({ binding, mediaLink });
      if (receipt.recordId !== binding.recordId) throw new Error("The public media receipt is unconfirmed");
      let cache;
      try {cache = await purgePublicCatalogueCache();} catch {cache = {purged: false};}
      return {purged: cache?.purged === true};
    },
    async recordCompletion({prepared, attempt, publicCachePending}) {
      await logActionStrict({staff, action: "media.update", targetTable: "properties", targetId: propertyId,
        metadata: {intent, attempt, publicSync: prepared.binding ? publicCachePending ? "cache_pending" : "synced" : "not_published"}});
      if (prepared.binding) await recordSystemEvent({event: publicCachePending ? EVENTS.CACHE_PURGE_FAILED : EVENTS.AIRTABLE_SYNC_OK,
        severity: publicCachePending ? "warning" : "info", subjectTable: "properties", subjectId: propertyId,
        summary: publicCachePending ? "Public media saved; catalogue refresh needs review." : "Airtable confirmed the public media update.",
        detail: {intent, attempt, recordId: prepared.binding.recordId}}).catch(() => {});
    },
    async recordFailure(metadata) {
      await logActionStrict({staff, action: "media.update.failed", targetTable: "properties", targetId: propertyId,
        metadata: {intent, ...metadata}});
    },
  });
  const body = result.body;
  return {...(body.success ? {success: true, savedLink: body.property.media_link} : {error: body.error}),
    ...(body.warning ? {warning: body.warning} : {}),
    ...(body.reservationPending ? {reservationPending: true, retryable: false} : {})};
}
