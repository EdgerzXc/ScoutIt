import {randomUUID} from "node:crypto";
import {reservePublicationAccount} from "./publicationAccount.mjs";
import {matchEditSnapshot, getPublicEditTarget, timestampsMatch} from "./propertyEditPolicy.mjs";

const failure = (error, status = 409, extra = {}) => ({status, body: {success: false, error, ...extra}});
const conflict = () => failure("The listing changed. Reopen the editor and try again.");
const holdFields = ["publication_sync_state", "publication_sync_attempt_id", "publication_sync_started_at", "publication_sync_error"];
const clearHold = Object.fromEntries(holdFields.map(field => [field, null]));

export async function applyPropertyEdit({admin, initial, plan, writePublic, writeRelated, verifyPrivate, confirmPrivate, recordIntent, recordCompletion, recordFailure, expectedUpdatedAt = null, operation = "staff_section", reasonPrefix = "staff_edit"}) {
  const account = await reservePublicationAccount(admin, {ownerId: initial.owner_id, propertyId: initial.id});
  if (!account.ok) return failure(account.error, account.status, {code: account.code});
  let result;
  let held = null;
  let keepAccount = false;
  let privateSaved = false;
  let providerConfirmed = false;
  let editAttempt = null;
  const update = patch => admin.from("properties").update(patch).eq("id", initial.id);
  const perform = async () => {
    const latest = await admin.from("properties").select("*").eq("id", initial.id).maybeSingle();
    const current = latest.data;
    if (latest.error || current?.id !== initial.id || (current.owner_id ?? null) !== (initial.owner_id ?? null)) {
      return conflict();
    }
    if (expectedUpdatedAt != null && String(expectedUpdatedAt).trim() !== "" && !timestampsMatch(expectedUpdatedAt, current.updated_at)) {
      return failure(
        "Someone else updated this space while you were editing. Reload to review their changes before saving again.",
        409,
        {code: "OWNER_EDIT_CONFLICT", conflict: true, currentUpdatedAt: current.updated_at ?? null},
      );
    }
    const target = getPublicEditTarget(current);
    if (target.error) return failure(target.error);
    const {binding} = target;
    const needsListingHold = Boolean(binding) || !account.lease || Boolean(writeRelated);
    if (needsListingHold && !holdFields.every(field => Object.hasOwn(current, field))) {
      return failure("The publication identity migration is required before reserved listing edits.", 503);
    }
    const prepared = await plan(current, binding);
    if (prepared.error) return failure(prepared.error, prepared.status || 400, prepared.extra);
    const patch = prepared.patch || {};
    const privateFieldsChanged = Object.keys(patch).length > 0;
    const publicFields = Array.isArray(prepared.publicFields) ? prepared.publicFields : [];
    if (prepared.skipPublic && (privateFieldsChanged || publicFields.length || Object.keys(prepared.publicOverrides || {}).length)) {
      return failure("The private-only edit plan contains public changes.", 503);
    }
    if (publicFields.length && !binding) return failure("Public metadata requires a verified live listing.");
    if (!privateFieldsChanged && !writeRelated && !Object.keys(prepared.publicOverrides || {}).length && !publicFields.length) {
      return failure("No editable changes were supplied.", 400);
    }
    const attempt = randomUUID();
    editAttempt = attempt;
    await recordIntent({current, prepared, attempt});
    let saved = current;
    if (account.lease) {
      keepAccount = true;
      await account.lease.update("start", {stage: `${operation}_edit`, ...binding});
    }
    if (needsListingHold) {
      held = {publication_sync_state: "pending", publication_sync_attempt_id: attempt,
        publication_sync_started_at: new Date().toISOString(), publication_sync_error: null};
      keepAccount = true;
      const reserved = await matchEditSnapshot(update(held), current).select("*").maybeSingle();
      if (reserved.error) return failure("Could not confirm the edit reservation. Keep this listing for staff review.", 503);
      if (!reserved.data) {
        held = null;
        keepAccount = false;
        return conflict();
      }
      if (reserved.data.id !== current.id || reserved.data.publication_sync_attempt_id !== attempt) {
        return failure("Could not confirm the edit reservation. Keep this listing for staff review.", 503);
      }
      saved = reserved.data;
    }
    if (privateFieldsChanged) {
      if (!binding && account.lease) keepAccount = true;
      const written = await matchEditSnapshot(update(patch), saved).select("*").maybeSingle();
      if (written.error || written.data?.id !== current.id) {
        if (!binding && !written.error && !written.data) keepAccount = false;
        return failure("Could not confirm the private changes. Reopen the listing before trying again.", 409);
      }
      if (verifyPrivate) await verifyPrivate(written.data, {current, prepared});
      saved = written.data;
      privateSaved = true;
      if (!binding) keepAccount = false;
    }
    if (writeRelated) {
      keepAccount = true;
      const receipt = await writeRelated(saved, {current, prepared, attempt, accountAttempt: account.lease?.id ?? null});
      if (receipt?.confirmed !== true) throw new Error("Related private changes are unconfirmed");
      privateSaved = true;
    }
    let publicCachePending = false;
    if (binding && !prepared.skipPublic) {
      if (account.lease) await account.lease.update("checkpoint", {stage: `${operation}_public`});
      const cache = await writePublic(binding, {...saved, ...prepared.publicOverrides}, {privateFieldsChanged});
      providerConfirmed = true;
      publicCachePending = cache?.purged !== true;
      if (confirmPrivate) {
        const confirmationPatch = await confirmPrivate(saved, {binding, publicCachePending});
        const confirmed = await matchEditSnapshot(update(confirmationPatch), saved).select("*").maybeSingle();
        if (confirmed.error || confirmed.data?.id !== current.id ||
            confirmed.data.publication_sync_attempt_id !== attempt || confirmed.data.publication_sync_state !== "pending") {
          return failure("Both stores received the edit, but its saved confirmation needs staff review.", 409, {privateSaved, publicSaved: true});
        }
        saved = confirmed.data;
      }
    }
    if (held && !publicCachePending) {
      if (account.lease) await account.lease.update("checkpoint", {stage: `${operation}_finalize`});
      const finished = await matchEditSnapshot(update(clearHold), saved).select("*").maybeSingle();
      if (finished.error || finished.data?.id !== current.id || finished.data.publication_sync_attempt_id != null ||
          finished.data.publication_sync_state != null) {
        return failure(providerConfirmed ? "Both stores received the edit, but its completion needs staff review."
          : "The private edit was received, but its completion needs staff review.", 409, {privateSaved, publicSaved: providerConfirmed});
      }
      saved = finished.data;
      held = null;
      keepAccount = false;
    }
    const audited = await recordCompletion({current, saved, prepared, attempt, privateSaved, providerConfirmed, publicCachePending}).then(() => true, () => false);
    const warning = [publicCachePending ? "Changes saved. The public refresh and publication hold need staff review." : null,
      audited ? null : "Changes saved. The completion audit is unconfirmed."].filter(Boolean).join(" ");
    return {status: 200, body: {success: true, property: saved,
      ...(warning ? {warning} : {}), ...(publicCachePending ? {publicCachePending: true} : {}),
      ...(prepared.ignoredFields?.length ? {ignoredFields: prepared.ignoredFields} : {})}};
  };
  try {
    result = await perform();
  } catch {
    result = failure(privateSaved
      ? "Private changes saved. The public edit needs staff review before another attempt."
      : "Could not confirm the edit. Reopen the listing before trying again.", 503, {privateSaved, publicSaved: providerConfirmed});
  } finally {
    if (held) {
      try {
        await update({publication_sync_state: "reconciliation_required",
          publication_sync_error: providerConfirmed ? `${reasonPrefix}_completion_unconfirmed` : `${reasonPrefix}_unconfirmed`})
          .eq("publication_sync_attempt_id", held.publication_sync_attempt_id).select("id").maybeSingle();
      } catch {}
    }
    if ((held || keepAccount) && editAttempt) {
      await recordFailure({attempt: editAttempt, propertyId: initial.id, privateSaved, providerConfirmed}).catch(() => {});
    }
    if (account.lease) {
      try {await account.lease.update(keepAccount ? "hold" : "release");}
      catch {
        keepAccount = true;
        await account.lease.update("hold").catch(() => {});
      }
    }
  }
  if (result && (held || keepAccount)) {
    result.body.reservationPending = true;
    result.body.retryable = false;
    if (result.body.success && !result.body.publicCachePending) result.body.warning = [result.body.warning,
      "The publication reservation needs staff review before another edit."].filter(Boolean).join(" ");
  }
  return result;
}
