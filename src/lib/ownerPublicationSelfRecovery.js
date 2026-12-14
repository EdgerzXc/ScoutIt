import {
  deletePropertyById,
  fetchPropertyRecordById,
  findPropertyRecordsByTitleOrSlug,
  updateProperty,
} from "@/lib/airtable";
import { invalidateCmsBundle } from "@/lib/cmsCache";
import { recordSystemEvent } from "@/lib/systemEvents";

const AIRTABLE_ID_RE = /^rec[A-Za-z0-9]+$/;

export function serializeOwnerHold(attempt, now = Date.now()) {
  if (!attempt) return null;
  const deadlineMs = Date.parse(attempt.deadline_at || "");
  const isExpired = Number.isFinite(deadlineMs) && deadlineMs <= now;
  const canSelfRecover =
    attempt.kind === "owner" &&
    (attempt.state === "reconciliation_required" ||
      (attempt.state === "writing" && isExpired) ||
      (attempt.state === "checking" && isExpired));

  return {
    attemptId: attempt.attempt_id,
    propertyId: attempt.property_id,
    state: attempt.state,
    kind: attempt.kind,
    stage: attempt.stage || null,
    updatedAt: attempt.updated_at || null,
    deadlineAt: attempt.deadline_at || null,
    isExpired,
    canSelfRecover,
  };
}

export function readOwnerPublicationHolds(admin, ownerId, options = {}) {
  const { propertyId = null, now = Date.now() } =
    typeof options === "number" ? { now: options } : options || {};
  if (!admin || !ownerId) return Promise.resolve({ holds: [], rows: [], error: null });

  let query = admin.from("owner_publication_attempts").select("*").eq("owner_id", ownerId);
  if (propertyId) {
    query = query.eq("property_id", propertyId);
  }

  if (typeof query.order === "function") {
    return query.order("updated_at", { ascending: false }).then(({ data, error }) => {
      if (error) return { holds: [], rows: [], error };
      const rows = Array.isArray(data) ? data : data ? [data] : [];
      return { holds: rows.map((row) => serializeOwnerHold(row, now)), rows, error: null };
    });
  }

  return query.maybeSingle().then(({ data, error }) => {
    if (error) return { holds: [], rows: [], error };
    const rows = data ? [data] : [];
    return { holds: rows.map((row) => serializeOwnerHold(row, now)), rows, error: null };
  });
}

export async function readOwnerPublicationHold(admin, ownerId, nowOrOptions = Date.now()) {
  const now = typeof nowOrOptions === "number" ? nowOrOptions : nowOrOptions?.now ?? Date.now();
  const propertyId = typeof nowOrOptions === "object" ? nowOrOptions?.propertyId ?? null : null;
  const { holds, rows, error } = await readOwnerPublicationHolds(admin, ownerId, { propertyId, now });
  if (error) return { hold: null, holds: [], raw: null, rows: [], error };

  let chosenIndex = 0;
  if (!propertyId && holds.length > 1) {
    const recoverableIndex = holds.findIndex((h) => h?.canSelfRecover);
    if (recoverableIndex >= 0) chosenIndex = recoverableIndex;
  }

  return {
    hold: holds[chosenIndex] || null,
    holds,
    raw: rows[chosenIndex] || null,
    rows,
    error: null,
  };
}

async function releaseVerifiedHold(admin, { ownerId, attempt, action }) {
  let query = admin
    .from("owner_publication_attempts")
    .delete()
    .eq("owner_id", ownerId)
    .eq("attempt_id", attempt.attempt_id)
    .eq("kind", "owner");

  if (attempt.updated_at) {
    query = query.eq("updated_at", attempt.updated_at);
  }

  const { data: deletedRow, error: deleteError } = await query.select("attempt_id").maybeSingle();
  if (deleteError || deletedRow?.attempt_id !== attempt.attempt_id) {
    return {
      ok: false,
      status: "changed",
      recoverable: true,
      message: "Sync state changed while checking your listing. Refresh and check again.",
    };
  }

  try {
    await admin
      .from("properties")
      .update({ publication_sync_state: null, publication_sync_attempt_id: null })
      .eq("id", attempt.property_id)
      .eq("owner_id", ownerId)
      .eq("publication_sync_attempt_id", attempt.attempt_id);
  } catch {
    // Best-effort cleanup of optional per-listing sync indicator
  }

  return {
    ok: true,
    status: "recovered",
    recovered: true,
    action,
    propertyId: attempt.property_id,
    message: "Sync lock cleared after verifying your listing. You can edit or publish again.",
  };
}

function staffReviewResponse(reason, message) {
  return {
    ok: false,
    status: "staff_review_required",
    recoverable: false,
    reason,
    message,
  };
}

function serviceUnavailableResponse() {
  return {
    ok: false,
    status: "service_unavailable",
    recoverable: true,
    message: "Could not verify the public directory right now. Try Retry sync again in a moment.",
  };
}

export async function evaluateAndRecoverOwnerHold({
  admin,
  ownerId,
  propertyId = null,
  apiKey,
  baseId,
  now = Date.now(),
  deps = {},
}) {
  if (!admin || !ownerId) return serviceUnavailableResponse();

  const readRecord = deps.fetchPropertyRecordById || fetchPropertyRecordById;
  const findRecords = deps.findPropertyRecordsByTitleOrSlug || findPropertyRecordsByTitleOrSlug;
  const patchRecord = deps.updateProperty || updateProperty;
  const removeRecord = deps.deletePropertyById || deletePropertyById;
  const purgeCache = deps.invalidateCmsBundle || invalidateCmsBundle;
  const logEvent = deps.recordSystemEvent || recordSystemEvent;

  const { hold, raw: attempt, error } = await readOwnerPublicationHold(admin, ownerId, {
    propertyId,
    now,
  });
  if (error) return serviceUnavailableResponse();
  if (!attempt || !hold) {
    return {
      ok: true,
      status: "clear",
      recovered: false,
      action: "none",
      message: "Your account has no active sync hold.",
    };
  }

  if (attempt.kind !== "owner") {
    return staffReviewResponse(
      "claim_hold",
      "An ownership review is active on this account. Wait for ScoutIt staff to finish reviewing it.",
    );
  }

  if (attempt.state === "checking" && !hold.isExpired) {
    return {
      ok: false,
      status: "in_progress",
      recoverable: false,
      message: "A listing check is currently running. Wait a moment and try again.",
    };
  }

  if (attempt.state === "writing" && !hold.isExpired) {
    return {
      ok: false,
      status: "in_progress",
      recoverable: false,
      message: "A listing sync is still running. Wait up to 2 minutes before retrying.",
    };
  }

  let recoveryAction = null;

  if (attempt.state === "checking" && hold.isExpired) {
    recoveryAction = "cleared_expired_check";
  } else {
    const { data: listing, error: listingErr } = await admin
      .from("properties")
      .select(
        "id, owner_id, title, slug, canonical_slug, publication_external_record_id, pipeline_status, lifecycle_state",
      )
      .eq("id", attempt.property_id)
      .eq("owner_id", ownerId)
      .maybeSingle();

    if (listingErr || !listing) {
      return staffReviewResponse(
        "listing_unavailable",
        "We could not match this sync hold to one of your listings. Contact ScoutIt support for review.",
      );
    }

    if (attempt.swap_property_id || attempt.swap_external_record_id) {
      if (!apiKey || !baseId) return serviceUnavailableResponse();
      const { data: former, error: formerErr } = await admin
        .from("properties")
        .select("id, owner_id, canonical_slug, publication_external_record_id, pipeline_status")
        .eq("id", attempt.swap_property_id)
        .eq("owner_id", ownerId)
        .maybeSingle();

      const swapRecordId = attempt.swap_external_record_id || former?.publication_external_record_id;
      if (formerErr || !former || !AIRTABLE_ID_RE.test(String(swapRecordId || ""))) {
        return staffReviewResponse(
          "swap_review_required",
          "A previous listing swap could not be verified automatically. Contact ScoutIt support for review.",
        );
      }

      let formerRecord;
      try {
        formerRecord = await readRecord(apiKey, baseId, swapRecordId);
      } catch {
        return serviceUnavailableResponse();
      }
      if (!formerRecord) {
        return staffReviewResponse(
          "swap_record_missing",
          "The swapped listing's public record was missing. Contact ScoutIt support for review.",
        );
      }
      const formerSlug = formerRecord.fields?.Slug || null;
      const formerIsPublic = former.pipeline_status === "approved";
      const formerRecordIsPublic = formerRecord.fields?.Approved_For_ScoutIt === true;
      if (
        (former.canonical_slug && formerSlug && former.canonical_slug !== formerSlug) ||
        formerIsPublic !== formerRecordIsPublic
      ) {
        return staffReviewResponse(
          "swap_state_mismatch",
          "The swapped listing's public status does not match your saved status. Contact ScoutIt support for review.",
        );
      }
    }

    const listingIsPublic = listing.pipeline_status === "approved";
    const candidateRecordId = AIRTABLE_ID_RE.test(attempt.external_record_id || "")
      ? attempt.external_record_id
      : AIRTABLE_ID_RE.test(listing.publication_external_record_id || "")
        ? listing.publication_external_record_id
        : null;

    if (candidateRecordId) {
      if (!apiKey || !baseId) return serviceUnavailableResponse();
      let record;
      try {
        record = await readRecord(apiKey, baseId, candidateRecordId);
      } catch {
        return serviceUnavailableResponse();
      }

      if (!record) {
        if (!listingIsPublic && !listing.publication_external_record_id) {
          recoveryAction = "cleared_absent_record";
        } else {
          return staffReviewResponse(
            "bound_record_missing",
            "This listing's public record could not be confirmed. Contact ScoutIt support for review.",
          );
        }
      } else {
        const recordIsPublic = record.fields?.Approved_For_ScoutIt === true;
        const recordSlug = record.fields?.Slug || null;

        if (
          listing.publication_external_record_id &&
          listing.publication_external_record_id !== record.id
        ) {
          return staffReviewResponse(
            "record_binding_mismatch",
            "Public record ownership could not be verified automatically. Contact ScoutIt support for review.",
          );
        }
        if (listing.canonical_slug && recordSlug && listing.canonical_slug !== recordSlug) {
          return staffReviewResponse(
            "slug_mismatch",
            "The listing address did not match its public record. Contact ScoutIt support for review.",
          );
        }

        if (recordIsPublic === listingIsPublic) {
          if (!listingIsPublic && !listing.publication_external_record_id) {
            try {
              const removed = await removeRecord(apiKey, baseId, record.id);
              if (removed?.id !== record.id || removed?.deleted !== true) {
                return staffReviewResponse(
                  "orphan_cleanup_unconfirmed",
                  "We could not finish cleaning up an incomplete public draft. Contact ScoutIt support.",
                );
              }
            } catch {
              return serviceUnavailableResponse();
            }
            recoveryAction = "cleaned_unpublished_orphan";
          } else {
            if (listingIsPublic) {
              await purgeCache({ withdrawal: false }).catch(() => {});
            }
            recoveryAction = "verified_parity";
          }
        } else if (recordIsPublic && !listingIsPublic) {
          if (attempt.swap_property_id || !recordSlug) {
            return staffReviewResponse(
              "swap_compensation_required",
              "The listing went public before your account saved it. Contact ScoutIt support for review.",
            );
          }

          try {
            const unpublished = await patchRecord(apiKey, baseId, recordSlug, {
              approved_for_scoutit: false,
              airtable_record_id: record.id,
            });
            if (
              unpublished?.id !== record.id ||
              unpublished?.fields?.Approved_For_ScoutIt === true
            ) {
              return staffReviewResponse(
                "unpublish_unconfirmed",
                "Could not safely pause the unconfirmed public listing. Contact ScoutIt support.",
              );
            }
            if (!listing.publication_external_record_id) {
              const removed = await removeRecord(apiKey, baseId, record.id);
              if (removed?.id !== record.id || removed?.deleted !== true) {
                return staffReviewResponse(
                  "orphan_cleanup_unconfirmed",
                  "Paused the incomplete listing, but ScoutIt support must clear the draft record.",
                );
              }
            }
          } catch {
            return serviceUnavailableResponse();
          }

          await purgeCache({ withdrawal: true }).catch(() => {});
          recoveryAction = "compensated_uncommitted_publish";
        } else {
          return staffReviewResponse(
            "public_visibility_mismatch",
            "Your listing shows live locally but is hidden publicly. Contact ScoutIt support to reconcile it.",
          );
        }
      }
    } else {
      if (listingIsPublic) {
        return staffReviewResponse(
          "missing_public_binding",
          "This live listing is missing its verified public record ID. Contact ScoutIt support for review.",
        );
      }

      if (attempt.stage === "publish_public") {
        if (!apiKey || !baseId) return serviceUnavailableResponse();
        let matches;
        try {
          matches = await findRecords(apiKey, baseId, {
            title: listing.title,
            slug: listing.canonical_slug || listing.slug || "",
          });
        } catch {
          return serviceUnavailableResponse();
        }
        if (matches.length > 0) {
          return staffReviewResponse(
            "possible_unlinked_record",
            "A matching public record already exists for this listing. Contact ScoutIt support before publishing again.",
          );
        }
        recoveryAction = "verified_no_orphan";
      } else {
        recoveryAction = "cleared_private_hold";
      }
    }
  }

  const released = await releaseVerifiedHold(admin, {
    ownerId,
    attempt,
    action: recoveryAction,
  });

  if (released.ok) {
    await logEvent({
      event: "property.owner_publication_hold.self_recovered",
      severity: "info",
      subjectTable: "properties",
      subjectId: attempt.property_id,
      summary: "Owner publication hold self-recovered after verified state check",
      detail: {
        ownerId,
        attemptId: attempt.attempt_id,
        action: recoveryAction,
        stage: attempt.stage || null,
      },
    }).catch(() => {});
  }

  return released;
}
