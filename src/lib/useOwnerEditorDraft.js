"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { clearOwnerEditorDraft, hasLegacyOwnerEditorDraft, readOwnerEditorDraft, writeOwnerEditorDraft } from "@/lib/ownerEditorDraft";
import { sanitizeError } from "@/lib/sanitizeError";
import { ownerEditFailureMessage } from "./ownerEditFeedback";

export function useOwnerEditorDraft({ ownerId, isEditing, formData, setFormData, onPublish, onClose }) {
  const [loadedOwner, setLoadedOwner] = useState(null);
  const [lastSaved, setLastSaved] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [operationNotice, setDraftNotice] = useState(null);
  const [storageNotice, setStorageNotice] = useState(null);
  const [legacyDraftPresent, setLegacyDraftPresent] = useState(false);
  const busy = useRef(false);
  const mounted = useRef(true);
  const latestForm = useRef(formData);
  const confirmedId = useRef(null);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => { latestForm.current = formData; }, [formData]);

  useEffect(() => {
    if (!ownerId) return;
    if (!isEditing) {
      const stored = readOwnerEditorDraft(localStorage, ownerId);
      if (stored) {
        confirmedId.current = stored.persistedDraftId || null;
        setFormData((current) => ({ ...current, ...stored }));
        setLastSaved(new Date());
      }
      setLegacyDraftPresent(hasLegacyOwnerEditorDraft(localStorage));
    }
    setLoadedOwner(ownerId);
  }, [ownerId, isEditing, setFormData]);

  useEffect(() => {
    if (!ownerId || loadedOwner !== ownerId || isEditing) return;
    const hasWork = formData.title?.trim() || formData.location?.trim() || formData.persistedDraftId || formData.pdfImportId;
    const stored = hasWork
      ? writeOwnerEditorDraft(localStorage, ownerId, formData)
      : clearOwnerEditorDraft(localStorage, ownerId);
    if (stored && hasWork) setLastSaved(new Date());
    setStorageNotice(stored ? null : "This browser could not save the device copy. Keep the editor open to preserve changes that are not yet saved to your listings.");
  }, [formData, isEditing, loadedOwner, ownerId]);

  const clearSavedDraft = useCallback(() => {
    if (busy.current) return false;
    if (!clearOwnerEditorDraft(localStorage, ownerId)) {
      setDraftNotice("This browser could not clear the device draft. Your current work is still open.");
      return false;
    }
    confirmedId.current = null;
    setLastSaved(null);
    setDraftNotice(null);
    setStorageNotice(null);
    return true;
  }, [ownerId]);

  const submit = useCallback(async (payload, isPublishing) => {
    if (busy.current || !ownerId) return false;
    busy.current = true;
    setIsSubmitting(true);
    setDraftNotice(null);
    const attemptedForm = latestForm.current;
    try {
      const result = await onPublish({
        ...payload,
        ...(confirmedId.current ? { persistedDraftId: confirmedId.current } : {}),
      }, isPublishing, () => mounted.current);
      if (result?.propertyId) confirmedId.current = result.propertyId;
      if (!mounted.current) return false;
      const nextForm = { ...latestForm.current, ...(confirmedId.current ? { persistedDraftId: confirmedId.current } : {}) };
      const stored = isEditing || writeOwnerEditorDraft(localStorage, ownerId, nextForm);
      const changed = latestForm.current !== attemptedForm;
      const propertyId = confirmedId.current;
      if (propertyId) setFormData((current) => ({ ...current, persistedDraftId: propertyId }));
      if (result?.error?.code === "editor_reference_invalid") setDraftNotice("Reopen the listing from your inventory before saving. Your edits remain here while this editor is open.");
      else if (result?.error) setDraftNotice(result.error.code ? ownerEditFailureMessage(result.error) : sanitizeError(result.error, "Could not save your listing. Your work remains here."));
      else if (!result?.ok) setDraftNotice("The save or publication was not confirmed. Your work remains here. Try again.");
      else if (changed) setDraftNotice("The submitted version was saved. Your newer edits remain here; save them when ready.");
      else if (isEditing || clearOwnerEditorDraft(localStorage, ownerId)) {
        onClose?.();
        return true;
      } else {
        setDraftNotice(stored
          ? "Your listing was saved. This browser could not clear its device copy; it remains linked to the same listing."
          : "Your listing was saved, but this browser could not update its draft copy. Reopen the saved listing from your inventory after leaving this editor.");
      }
      return false;
    } catch (error) {
      if (mounted.current) setDraftNotice(sanitizeError(error, "Could not save your listing. Your work remains here."));
      return false;
    } finally {
      busy.current = false;
      if (mounted.current) setIsSubmitting(false);
    }
  }, [ownerId, isEditing, onPublish, onClose, setFormData]);

  const draftNotice = [operationNotice, storageNotice].filter(Boolean).join(" ") || null;
  return { lastSaved, isSubmitting, draftNotice, legacyDraftPresent, clearSavedDraft, submit };
}
