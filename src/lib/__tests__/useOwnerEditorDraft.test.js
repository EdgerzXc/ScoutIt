import React, { act, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useOwnerEditorDraft } from "@/lib/useOwnerEditorDraft";
import { ownerEditorInstanceKey, readOwnerEditorDraft, saveOwnerEditorListing, writeOwnerEditorDraft } from "@/lib/ownerEditorDraft";

const base = { title: "Owner work", location: "Taguig", price: "", details: {} };
let root, container, controller, form, editForm, close, deps, mountProps, selectListing;
function Probe({ ownerId, onPublish, isEditing = false, onClose }) {
  const [draft, setDraft] = useState(base);
  const state = useOwnerEditorDraft({ ownerId, isEditing, formData: draft, setFormData: setDraft, onPublish, onClose });
  useEffect(() => { controller = state; form = draft; editForm = setDraft; }, [state, draft]);
  return null;
}
function Harness(props) {
  const [open, setOpen] = useState(true);
  const [selectedId, setSelectedId] = useState(null);
  useEffect(() => { selectListing = setSelectedId; }, []);
  const instance = props.instance ?? ownerEditorInstanceKey(props.ownerId, "live_editor", selectedId);
  return open ? React.createElement(Probe, { ...props, key: `${props.ownerId}:${instance}`, onClose: () => { close(); setOpen(false); } }) : null;
}
beforeEach(() => {
  localStorage.clear(); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  close = vi.fn(); deps = { addListing: vi.fn().mockResolvedValue({ id: "confirmed-id" }), updateListing: vi.fn().mockResolvedValue(true), publishListing: vi.fn().mockResolvedValue(true) };
  mountProps = { ownerId: "owner-a", onPublish: (listingData, isPublishing, canContinue) => saveOwnerEditorListing({ ...deps, listingData, isPublishing, canContinue }) };
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function mount(props = {}) { await act(async () => root.render(React.createElement(Harness, { ...mountProps, ...props }))); }

describe("advanced editor save and failure recovery", () => {
  it("provides a recovery step when an edit target is missing instead of creating another listing", async () => {
    await mount({ isEditing: true, onPublish: (listingData, isPublishing) => saveOwnerEditorListing({ ...deps, listingData, isPublishing, isEditing: true, existingId: null }) });
    await act(async () => controller.submit(form, false));
    expect(deps.addListing).not.toHaveBeenCalled(); expect(close).not.toHaveBeenCalled();
    expect(controller.draftNotice).toContain("Reopen the listing from your inventory");
    expect(form.title).toBe(base.title);
  });
  it("finishes publication when inventory selects the first confirmed listing during the save", async () => {
    let resolve;
    deps.addListing.mockImplementationOnce(() => new Promise((done) => { resolve = done; })); await mount();
    let pending;
    await act(async () => { pending = controller.submit(form, true); });
    await act(async () => selectListing("confirmed-id"));
    await act(async () => { resolve({ id: "confirmed-id" }); await pending; });
    expect(deps.publishListing).toHaveBeenCalledWith("confirmed-id");
    expect(close).toHaveBeenCalledTimes(1);
  });
  it("keeps work open after insert failure and never attempts publication", async () => {
    deps.addListing.mockResolvedValue(null); await mount();
    await act(async () => { expect(await controller.submit(form, true)).toBe(false); });
    expect(close).not.toHaveBeenCalled(); expect(deps.publishListing).not.toHaveBeenCalled();
    expect(readOwnerEditorDraft(localStorage, "owner-a").title).toBe(base.title);
    expect(controller.draftNotice).toContain("not confirmed");
  });
  it("retains the confirmed ID after publication failure and closes only after a successful retry", async () => {
    deps.publishListing.mockResolvedValueOnce(false).mockResolvedValueOnce(true); await mount();
    await act(async () => controller.submit(form, true));
    expect(close).not.toHaveBeenCalled();
    expect(readOwnerEditorDraft(localStorage, "owner-a").persistedDraftId).toBe("confirmed-id");
    await act(async () => controller.submit(form, true));
    expect(deps.addListing).toHaveBeenCalledTimes(1); expect(deps.updateListing).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1); expect(readOwnerEditorDraft(localStorage, "owner-a")).toBeNull();
  });
  it("does not submit twice concurrently or clear edits typed while a request is pending", async () => {
    let resolve;
    deps.addListing.mockImplementationOnce(() => new Promise((done) => { resolve = done; })); await mount();
    let pending;
    await act(async () => { pending = controller.submit(form, false); });
    await act(async () => { expect(await controller.submit(form, false)).toBe(false); editForm((previous) => ({ ...previous, title: "Newer owner work" })); });
    await act(async () => { resolve({ id: "confirmed-id" }); await pending; });
    expect(deps.addListing).toHaveBeenCalledTimes(1); expect(close).not.toHaveBeenCalled();
    expect(form.title).toBe("Newer owner work");
    expect(readOwnerEditorDraft(localStorage, "owner-a")).toMatchObject({ title: "Newer owner work", persistedDraftId: "confirmed-id" });
    expect(controller.draftNotice).toContain("newer edits");
  });
  it("does not close a different account's workspace when an old request finishes", async () => {
    let resolve;
    deps.addListing.mockImplementationOnce(() => new Promise((done) => { resolve = done; })); await mount();
    let pending;
    await act(async () => { pending = controller.submit(form, false); });
    await mount({ ownerId: "owner-b" });
    await act(async () => { resolve({ id: "owner-a-id" }); await pending; });
    expect(close).not.toHaveBeenCalled(); expect(form.persistedDraftId).toBeUndefined();
    expect(readOwnerEditorDraft(localStorage, "owner-a").title).toBe(base.title);
    expect(readOwnerEditorDraft(localStorage, "owner-b").persistedDraftId).toBeUndefined();
  });
  it("opens only the matching account's draft and leaves legacy work untouched", async () => {
    const legacy = JSON.stringify({ title: "Legacy" }); localStorage.setItem("scoutit_listing_draft", legacy);
    writeOwnerEditorDraft(localStorage, "owner-a", { ...base, title: "Account A work" });
    await mount(); expect(form.title).toBe("Account A work"); expect(controller.legacyDraftPresent).toBe(true);
    await mount({ ownerId: "owner-b" }); expect(form.title).toBe(base.title);
    expect(localStorage.getItem("scoutit_listing_draft")).toBe(legacy);
  });
  it("does not overwrite a newer same-account editor or continue publication after the old editor closes", async () => {
    let resolve;
    deps.addListing.mockImplementationOnce(() => new Promise((done) => { resolve = done; })); await mount();
    let pending;
    await act(async () => { pending = controller.submit(form, true); });
    await mount({ instance: 2 });
    await act(async () => editForm((previous) => ({ ...previous, title: "Another draft" })));
    await act(async () => { resolve({ id: "old-request-id" }); await pending; });
    expect(close).not.toHaveBeenCalled(); expect(deps.publishListing).not.toHaveBeenCalled();
    expect(readOwnerEditorDraft(localStorage, "owner-a")).toMatchObject({ title: "Another draft" });
    expect(readOwnerEditorDraft(localStorage, "owner-a").persistedDraftId).toBeUndefined();
  });
  it("keeps a confirmed server save open with a clear notice when the browser cannot update or clear its copy", async () => {
    await mount();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw Error("blocked"); });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => { throw Error("blocked"); });
    await act(async () => controller.submit(form, false));
    expect(deps.addListing).toHaveBeenCalledTimes(1); expect(close).not.toHaveBeenCalled();
    expect(form.persistedDraftId).toBe("confirmed-id");
    expect(controller.draftNotice).toMatch(/browser could not/);
    expect(controller.draftNotice).toContain("Your listing was saved");
    await act(async () => controller.submit(form, false));
    expect(deps.addListing).toHaveBeenCalledTimes(1); expect(deps.updateListing).toHaveBeenCalledTimes(1);
  });
});
