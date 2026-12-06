import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { requireAdmin } from "@/lib/adminGuard";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { deletePropertyById, insertProperty, updateProperty } from "@/lib/airtable";
import { invalidateCmsBundle } from "@/lib/cmsCache";
import { getPdfPublicationBlock } from "@/lib/propertyPdfReview";
import {
  buildFirstPublicationUpdate, getPublicationBinding, hasPublicationHistory,
  isPermanentlyRemoved, isStaffSuspended, matchPublicationSnapshot,
} from "@/lib/propertyLifecycle";
import { looksLikeUuid } from "@/lib/propertyLookup";
import { recordSystemEvent } from "@/lib/systemEvents";
import { EVENTS } from "@/lib/systemEventPolicy.mjs";
import { sanitizeError } from "@/lib/sanitizeError";
import { reservePublicationAccount } from "@/lib/publicationAccount.mjs";
import { checkStaffPublicationCapacity } from "@/lib/staffPublicationCapacity.mjs";

function json(body, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function loadProperty(id) {
  return supabaseAdmin.from("properties").select("*").eq("id", id).maybeSingle();
}

async function isReservedAddress(slug, propertyId) {
  const matches = await Promise.all([
    supabaseAdmin.from("properties").select("id").eq("canonical_slug", slug).neq("id", propertyId).limit(1),
    supabaseAdmin.from("property_slug_redirects").select("old_slug").eq("old_slug", slug).limit(1),
    supabaseAdmin.from("property_slug_history").select("old_slug").eq("old_slug", slug).limit(1),
  ]);
  if (matches.some(({ data, error }) => error || !Array.isArray(data))) {
    throw new Error("Could not verify public address reservations");
  }
  return matches.some(({ data }) => data.length > 0);
}

function matchDraft(query, submission) {
  for (const field of ["owner_id", "title", "location", "type", "space_category", "price",
    "archived_at", "creation_source", "pdf_source_url", "pdf_verified", "last_verified_date"]) {
    if (!Object.hasOwn(submission, field)) continue;
    const value = submission[field];
    query = value == null ? query.is(field, null) : query.eq(field, value);
  }
  return matchPublicationSnapshot(query, submission);
}

async function refreshCatalogue(withdrawal = false) {
  try {
    const purge = await invalidateCmsBundle({ withdrawal });
    return purge.sharedCachePurged === false;
  } catch {
    return true;
  }
}

export async function POST(request) {
  let accountLease = null;
  let leaseStarted = false;
  let disposition = "release";
  let finalized = false;
  async function checkpoint(stage, binding = {}) {
    if (!accountLease) return;
    await accountLease.update(leaseStarted ? "checkpoint" : "start", {stage, recordId: binding.recordId, slug: binding.slug});
    leaseStarted = true;
    disposition = "hold";
  }
  async function finishAccount() {
    if (!accountLease) return false;
    try { await accountLease.update("release"); finalized = true; return false; }
    catch { disposition = "hold"; return true; }
  }
  try {
    const auth = await requireAdmin(request, { label: "ADMIN APPROVE", minTier: 2, requireAal2: true });
    if (auth.error) return json({ error: auth.error }, auth.status);

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "Invalid JSON payload" }, 400);
    if (!looksLikeUuid(body.submissionId) || body.submissionId.length > 128) {
      return json({ error: "Invalid submissionId" }, 400);
    }
    const submissionId = body.submissionId.trim();
    const apiKey = process.env.AIRTABLE_API_KEY;
    const baseId = process.env.AIRTABLE_BASE_ID;
    if (!supabaseAdmin || !apiKey || !baseId) return json({ error: "Publication is temporarily unavailable." }, 503);

    const { data: submission, error: fetchError } = await loadProperty(submissionId);
    if (fetchError) throw fetchError;
    if (!submission) return json({ error: "Submission not found." }, 404);
    if (getPdfPublicationBlock(submission)) {
      return json({ error: "Verify the PDF-assisted draft against its source before publication." }, 422);
    }
    if (submission.pipeline_status !== "pending" || submission.archived_at || isPermanentlyRemoved(submission) ||
        isStaffSuspended(submission) ||
        (submission.lifecycle_state && !["draft", "pdf_verification"].includes(submission.lifecycle_state))) {
      return json({ error: "Only an active submission in the approval queue can be published." }, 409);
    }
    if (!Object.hasOwn(submission, "publication_external_record_id") ||
        !Object.hasOwn(submission, "publication_sync_attempt_id")) {
      return json({ error: "Publication identity storage is unavailable." }, 503);
    }
    if (submission.publication_sync_state || submission.publication_sync_attempt_id ||
        hasPublicationHistory(submission) || submission.details?.airtable_record_id) {
      return json({ error: "Review this listing in Mission Control before publishing." }, 409);
    }

    const account = await reservePublicationAccount(supabaseAdmin, {ownerId: submission.owner_id, propertyId: submissionId});
    if (!account.ok) return json({error: account.error, code: account.code}, account.status);
    accountLease = account.lease;
    const capacity = await checkStaffPublicationCapacity(supabaseAdmin, submission);
    if (!capacity.ok) return json({ error: capacity.error, code: capacity.code }, capacity.status);

    const attemptId = randomUUID();
    const now = new Date().toISOString();
    const reservation = {
      publication_sync_state: "pending",
      publication_sync_attempt_id: attemptId,
      publication_sync_started_at: now,
    };
    const release = {
      publication_sync_state: null,
      publication_sync_attempt_id: null,
      publication_sync_started_at: null,
      publication_sync_error: null,
      publication_external_slug: null,
    };
    const { data: reserved, error: reserveError } = await matchDraft(
      supabaseAdmin.from("properties").update(reservation).eq("id", submissionId), submission,
    ).select("id").maybeSingle();
    if (reserveError) throw reserveError;
    if (!reserved) return json({ error: "The submission changed. Refresh the queue and try again." }, 409);

    const writeAttempt = (fields) => supabaseAdmin.from("properties").update(fields)
      .eq("id", submissionId).eq("publication_sync_attempt_id", attemptId);
    let stagedId = null;
    let binding = null;
    let activationStarted = false;
    let commitStarted = false;
    let addressReserved = false;
    try {
      await checkpoint("admin_prepare_public");
      const draft = await insertProperty(apiKey, baseId, {
        ...submission,
        seo_title: typeof submission.details?.seo_title === "string" ? submission.details.seo_title.slice(0, 255) : undefined,
        seo_description: typeof submission.details?.seo_description === "string" ? submission.details.seo_description.slice(0, 500) : undefined,
        approved_for_scoutit: false,
        last_verified_date: submission.last_verified_date || now,
      });
      if (typeof draft?.id === "string" && /^rec[A-Za-z0-9]+$/.test(draft.id)) stagedId = draft.id;
      const slug = draft?.fields?.Slug;
      binding = getPublicationBinding({ canonical_slug: slug, publication_external_record_id: stagedId });
      if (!binding || slug !== slug.trim().toLowerCase() ||
          (draft.fields.Approved_For_ScoutIt !== undefined && draft.fields.Approved_For_ScoutIt !== false)) {
        throw new Error("Airtable did not confirm the private draft and its computed address");
      }
      await checkpoint("admin_private_stage", binding);
      addressReserved = await isReservedAddress(binding.slug, submissionId);
      if (addressReserved) throw new Error("The computed address is already reserved");

      const stagedBinding = {
        publication_external_record_id: binding.recordId,
        publication_external_slug: binding.slug,
      };
      const { data: recorded, error: recordError } = await matchDraft(
        writeAttempt(stagedBinding), { ...submission, ...reservation },
      ).select("id").maybeSingle();
      if (recordError || !recorded) throw recordError || new Error("The draft changed before publication");

      activationStarted = true;
      await checkpoint("admin_activate_public", binding);
      const published = await updateProperty(apiKey, baseId, binding.slug, {
        airtable_record_id: binding.recordId,
        approved_for_scoutit: true,
        expected_current_approval: false,
      });
      if (published?.id !== binding.recordId || published.fields?.Slug !== binding.slug ||
          published.fields?.Approved_For_ScoutIt !== true) {
        throw new Error("Airtable did not confirm the expected public listing");
      }

      const state = buildFirstPublicationUpdate({ current: submission, computedSlug: binding.slug, airtableRecordId: binding.recordId, now });
      commitStarted = true;
      const { data: saved, error } = await matchDraft(
        writeAttempt({ ...state, ...release }), { ...submission, ...reservation, ...stagedBinding },
      ).select("id, canonical_slug, publication_external_record_id").maybeSingle();
      if (error || saved?.canonical_slug !== binding.slug || saved?.publication_external_record_id !== binding.recordId) {
        throw error || new Error("The approval write was not confirmed");
      }
    } catch (error) {
      console.error("[ADMIN APPROVE] Publication could not be confirmed:", error?.code || error?.name);
      let compensated = false;
      let publicCachePending = false;
      try {
        if (commitStarted) {
          const { data: current, error: reloadError } = await loadProperty(submissionId);
          if (reloadError || !current) throw reloadError || new Error("Could not verify the current publication");
          if (current.pipeline_status === "approved" && current.lifecycle_state === "live" && current.canonical_slug === binding.slug &&
              current.publication_external_record_id === binding.recordId) {
            return json({ success: true, airtableId: binding.recordId, publicCachePending: await refreshCatalogue(), reservationPending: await finishAccount() });
          }
          if (current.pipeline_status === "approved" || current.publication_sync_attempt_id !== attemptId) {
            throw new Error("Another operation owns the current publication");
          }
        }
        if (!stagedId) throw new Error("The provider record could not be identified for cleanup");
        await checkpoint("admin_remove_private", {recordId: stagedId});
        const deleted = await deletePropertyById(apiKey, baseId, stagedId);
        if (deleted?.id !== stagedId || deleted.deleted !== true) throw new Error("Airtable did not confirm cleanup");
        if (activationStarted) publicCachePending = await refreshCatalogue(true);
        const { data, error: releaseError } = await writeAttempt({
          ...release,
          publication_external_record_id: null,
        }).select("id").maybeSingle();
        compensated = Boolean(data && !releaseError);
      } catch (recoveryError) {
        console.error("[ADMIN APPROVE] Recovery could not be confirmed:", recoveryError?.code || recoveryError?.name);
      }
      if (!compensated) {
        const { error: markerError } = await writeAttempt({
          publication_sync_state: "reconciliation_required",
          publication_external_record_id: stagedId,
          publication_external_slug: binding?.slug ?? null,
          publication_sync_error: "staff_approval_unconfirmed",
        });
        if (markerError) console.error("[ADMIN APPROVE] Reconciliation marker failed:", markerError.code);
      }
      disposition = compensated ? "release" : "hold";
      await recordSystemEvent({
        event: EVENTS.AIRTABLE_PUBLISH_FAILED,
        severity: compensated ? "warning" : "error",
        subjectTable: "properties",
        subjectId: submissionId,
        summary: "Staff publication did not complete",
        detail: { staffId: auth.userId, recordId: stagedId, attemptId, accountAttemptId: accountLease?.id || null, compensated, publicCachePending },
      });
      return json({
        error: compensated
          ? addressReserved ? "This public address is already reserved." : "Approval failed. The staged public record was removed."
          : "Approval could not be confirmed. Review this listing in Mission Control before retrying.",
        reconciliationRequired: !compensated,
        publicCachePending,
      }, compensated && addressReserved ? 409 : 502);
    }

    return json({ success: true, airtableId: binding.recordId, publicCachePending: await refreshCatalogue(), reservationPending: await finishAccount() });
  } catch (error) {
    console.error("[ADMIN APPROVE] Request failed:", error?.code || error?.name);
    return json({ error: sanitizeError(error, "Could not approve the listing.") }, 500);
  } finally {
    if (accountLease && !finalized) await accountLease.update(disposition).catch(async () => {
      await recordSystemEvent({event: EVENTS.AIRTABLE_PUBLISH_FAILED, severity: "error",
        subjectTable: "owner_publication_attempts", subjectId: accountLease.id,
        summary: "Admin publication account reservation needs review", detail: {disposition}});
    });
  }
}
