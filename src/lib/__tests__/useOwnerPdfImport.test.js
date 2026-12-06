import React, { act, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { buildOwnerEditorForm } from "@/lib/ownerEditorDraft";
import { useOwnerPdfImport } from "@/lib/useOwnerPdfImport";

const queue = vi.hoisted(() => ({ submit: vi.fn(), process: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/propertyPdfQueueClient", () => ({
  submitPropertyPdfDraft: queue.submit,
  requestPropertyPdfProcessing: queue.process,
  readProcessedPropertyPdfDraft: queue.read,
}));

it("resumes a queued editor import with its original ID and preserves edits made while waiting", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  queue.submit.mockResolvedValue("queued-id");
  queue.process.mockResolvedValueOnce("queued").mockResolvedValueOnce("pending");
  queue.read.mockResolvedValue({ id: "queued-id", title: "Parsed title", description: "Parsed description" });
  const root = createRoot(document.createElement("div"));
  const snapshot = {};
  function Editor() {
    const [formData, setFormData] = useState(() => buildOwnerEditorForm());
    const pdf = useOwnerPdfImport({ ownerId: "owner-a", formData, setFormData, isSubmitting: false });
    useEffect(() => { Object.assign(snapshot, { formData, edit: setFormData, importPdf: pdf.importPdf }); }, [formData, pdf.importPdf]);
    return null;
  }
  try {
    await act(async () => root.render(React.createElement(Editor)));
    await act(async () => snapshot.importPdf(new File(["%PDF-1.4"], "brochure.pdf")));
    expect(snapshot.formData.pdfImportId).toBe("queued-id");
    expect(queue.read).not.toHaveBeenCalled();
    await act(async () => snapshot.edit((previous) => ({ ...previous, title: "Owner title" })));
    await act(async () => snapshot.importPdf());
    expect(queue.submit).toHaveBeenCalledTimes(1);
    expect(queue.process.mock.calls).toEqual([["queued-id", "owner-a"], ["queued-id", "owner-a"]]);
    expect(snapshot.formData).toMatchObject({ title: "Owner title", description: "Parsed description", persistedDraftId: "queued-id", pdfImportId: null });
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
