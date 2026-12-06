"use client";

import { useEffect, useRef, useState } from "react";
import { mergeOwnerPdfDraft } from "@/lib/ownerEditorDraft";
import { readProcessedPropertyPdfDraft, requestPropertyPdfProcessing, submitPropertyPdfDraft } from "@/lib/propertyPdfQueueClient";
import { sanitizeError } from "@/lib/sanitizeError";

export function useOwnerPdfImport({ ownerId, formData, setFormData, isSubmitting }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const lock = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  async function importPdf(file) {
    if (lock.current || isSubmitting || formData.persistedDraftId) return;
    if (!formData.pdfImportId && (!file || (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)))) {
      setNotice("Choose a PDF file.");
      return;
    }
    lock.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const id = formData.pdfImportId || await submitPropertyPdfDraft(file, ownerId);
      if (!active.current) return;
      setFormData((previous) => ({ ...previous, pdfImportId: id }));
      const status = await requestPropertyPdfProcessing(id, ownerId);
      if (!active.current) return;
      if (status === "quarantined") {
        setFormData((previous) => ({ ...previous, pdfImportId: null }));
        setNotice("ScoutIt could not read this PDF. Choose another file or enter the details yourself.");
        return;
      }
      if (status !== "pending") {
        setNotice("Your PDF is queued. Retry processing to continue with this draft.");
        return;
      }
      const property = await readProcessedPropertyPdfDraft(id, ownerId);
      if (!active.current) return;
      setFormData((previous) => mergeOwnerPdfDraft(previous, property));
      setNotice("PDF details added. Save your changes to this draft. Staff must review the source before first publication.");
    } catch (error) {
      if (active.current) setNotice(error.code === "session_changed" ? error.message : sanitizeError(error, "Could not finish the PDF import. Try again."));
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
  }

  return { importPdf, busy, notice, resetNotice: () => setNotice(null) };
}
