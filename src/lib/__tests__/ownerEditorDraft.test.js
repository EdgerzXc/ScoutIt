import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildOwnerEditorForm, clearOwnerEditorDraft, hasLegacyOwnerEditorDraft, mergeOwnerPdfDraft, ownerEditorInstanceKey, ownerEditorMediaLink, readOwnerEditorDraft, saveOwnerEditorListing, writeOwnerEditorDraft } from "@/lib/ownerEditorDraft";
const listing = { title: "Owner listing", location: "Taguig", price: 0, details: { parking: 0 } };
beforeEach(() => localStorage.clear());

describe("editor inventory hydration", () => {
  it("preserves the cover, complete gallery and zero price from the actual private inventory shape", () => {
    const photos = Array.from({ length: 6 }, (_, index) => `https://test.supabase.co/storage/v1/object/public/property_photos/${index}.jpg`);
    const form = buildOwnerEditorForm({ title: "Owner work", spaceCategory: "commercial", price: 0, mediaLink: photos[0], details: { photos, parking: 0 } });
    expect(form.photos).toEqual(photos); expect(form.image).toBe(photos[0]); expect(form.price).toBe(0);
    expect(ownerEditorMediaLink(form)).toBe(photos[0]); expect(form.details.parking).toBe(0);
  });
  it("keeps an explicit cover first and preserves the relative order of the remaining gallery", () => {
    const photos = ["https://example.com/one.jpg", "https://example.com/two.jpg", "https://example.com/three.jpg"];
    const form = buildOwnerEditorForm({ mediaLink: photos[1], details: { photos } });
    expect(form.photos.slice(0, 3)).toEqual([photos[1], photos[0], photos[2]]);
    expect(ownerEditorMediaLink(form)).toBe(photos[1]);
  });
  it("retains supported existing non-image media without inventing a photo", () => {
    const mediaLink = "https://my.matterport.com/show/?m=OwnerTour123";
    const form = buildOwnerEditorForm({ mediaLink });
    expect(form.photos.filter(Boolean)).toEqual([]); expect(ownerEditorMediaLink(form)).toBe(mediaLink);
  });
  it("uses the first remaining real photo after a cleared slot and allows an explicit empty gallery", () => {
    expect(ownerEditorMediaLink({ photos: ["", "https://example.com/two.jpg"], image: "", mediaLink: "" })).toBe("https://example.com/two.jpg");
    expect(ownerEditorMediaLink({ photos: [""], image: "", mediaLink: "" })).toBe("");
  });
});

describe("account-scoped editor draft persistence", () => {
  it("keeps a new editor mounted when its first saved listing becomes the inventory selection", () => {
    for (const mode of ["live_editor", "deep_intel"]) {
      expect(ownerEditorInstanceKey("owner-a", mode, null)).toBe(ownerEditorInstanceKey("owner-a", mode, "newly-inserted-id"));
    }
    expect(ownerEditorInstanceKey("owner-a", "edit", "one")).not.toBe(ownerEditorInstanceKey("owner-a", "edit", "two"));
    expect(ownerEditorInstanceKey("owner-a", "live_editor", null)).not.toBe(ownerEditorInstanceKey("owner-b", "live_editor", null));
  });
  it("keeps account drafts separate and clears only the requested account", () => {
    expect(writeOwnerEditorDraft(localStorage, "owner-a", listing)).toBe(true);
    expect(writeOwnerEditorDraft(localStorage, "owner-b", { ...listing, title: "Other listing" })).toBe(true);
    expect(readOwnerEditorDraft(localStorage, "owner-a").title).toBe("Owner listing");
    expect(readOwnerEditorDraft(localStorage, "owner-b").title).toBe("Other listing");
    clearOwnerEditorDraft(localStorage, "owner-b");
    expect(readOwnerEditorDraft(localStorage, "owner-b")).toBeNull();
    expect(readOwnerEditorDraft(localStorage, "owner-a").price).toBe(0);
  });
  it("never opens or deletes an unbound legacy draft", () => {
    const legacy = JSON.stringify({ title: "Unassigned private work" });
    localStorage.setItem("scoutit_listing_draft", legacy);
    expect(hasLegacyOwnerEditorDraft(localStorage)).toBe(true);
    expect(readOwnerEditorDraft(localStorage, "owner-a")).toBeNull();
    writeOwnerEditorDraft(localStorage, "owner-a", listing);
    clearOwnerEditorDraft(localStorage, "owner-a");
    expect(localStorage.getItem("scoutit_listing_draft")).toBe(legacy);
  });
  it("rejects a mismatched account envelope and malformed JSON", () => {
    localStorage.setItem("scoutit_listing_draft:v2:owner-b", JSON.stringify({ version: 2, ownerId: "owner-a", draft: listing }));
    expect(readOwnerEditorDraft(localStorage, "owner-b")).toBeNull();
    localStorage.setItem("scoutit_listing_draft:v2:owner-a", "{broken");
    expect(readOwnerEditorDraft(localStorage, "owner-a")).toBeNull();
  });
  it("normalizes corrupted form fields while preserving valid zero values", () => {
    writeOwnerEditorDraft(localStorage, "owner-a", { title: null, location: 7, price: 0, details: [], photos: ["owner.jpg", null], persistedDraftId: {} });
    expect(readOwnerEditorDraft(localStorage, "owner-a")).toMatchObject({ title: "", location: "", price: 0, details: {}, photos: ["owner.jpg"] });
    expect(readOwnerEditorDraft(localStorage, "owner-a").persistedDraftId).toBeUndefined();
  });
  it("reports blocked storage without claiming that a draft was persisted", () => {
    const blocked = { getItem() { throw Error("blocked"); }, setItem() { throw Error("blocked"); }, removeItem() { throw Error("blocked"); } };
    expect(readOwnerEditorDraft(blocked, "owner-a")).toBeNull();
    expect(writeOwnerEditorDraft(blocked, "owner-a", listing)).toBe(false);
    expect(clearOwnerEditorDraft(blocked, "owner-a")).toBe(false);
    expect(writeOwnerEditorDraft(localStorage, null, listing)).toBe(false);
  });
});

describe("confirmed owner save before publication", () => {
  const dependencies = () => ({ addListing: vi.fn().mockResolvedValue({ id: "new-draft" }), updateListing: vi.fn().mockResolvedValue(true), publishListing: vi.fn().mockResolvedValue(true) });
  it("fills blanks without replacing owner work and saves to the processed PDF row", async () => {
    const deps = dependencies();
    const form = { ...buildOwnerEditorForm(), title: "Owner title", price: 0, photos: ["owner-photo"], details: { parking: 0 } };
    const imported = mergeOwnerPdfDraft(form, { id: "private-draft", title: "Parsed title", price: 5, description: "Parsed description", details: { parking: 3, floor_sqm: 70, pdf_hash: "private", source_pdf: "private.pdf" } });
    expect(imported).toMatchObject({ title: "Owner title", price: 0, description: "Parsed description", photos: ["owner-photo"], details: { parking: 0, floor_sqm: 70 } });
    expect(imported.details).not.toHaveProperty("pdf_hash");
    expect(imported.details).not.toHaveProperty("source_pdf");
    expect(await saveOwnerEditorListing({ ...deps, listingData: imported })).toEqual({ ok: true, propertyId: "private-draft" });
    expect(deps.updateListing).toHaveBeenCalledWith("private-draft", expect.objectContaining({ title: "Owner title" }), {returnReceipt: true});
    expect(deps.addListing).not.toHaveBeenCalled();
  });
  it("does not create a source-less or still-processing PDF draft", async () => {
    const deps = dependencies();
    for (const extra of [{ creationSource: "pdf_assisted" }, { pdfImportId: "processing-draft" }]) {
      expect((await saveOwnerEditorListing({ ...deps, listingData: { ...listing, ...extra }, isPublishing: true })).ok).toBe(false);
    }
    expect(deps.addListing).not.toHaveBeenCalled();
    expect(deps.publishListing).not.toHaveBeenCalled();
  });
  it("does not publish anything after an unconfirmed new insert", async () => {
    const deps = dependencies(); deps.addListing.mockResolvedValue(null);
    expect(await saveOwnerEditorListing({ ...deps, listingData: listing, isPublishing: true })).toEqual({ ok: false, propertyId: null });
    expect(deps.publishListing).not.toHaveBeenCalled(); expect(deps.updateListing).not.toHaveBeenCalled();
  });
  it("does not publish an existing listing after its update fails", async () => {
    const deps = dependencies(); deps.updateListing.mockResolvedValue(false);
    expect(await saveOwnerEditorListing({ ...deps, listingData: listing, existingId: "existing", isEditing: true, isPublishing: true })).toEqual({ ok: false, propertyId: "existing" });
    expect(deps.publishListing).not.toHaveBeenCalled(); expect(deps.addListing).not.toHaveBeenCalled();
  });
  it("returns a confirmed ID after publication failure and updates that ID on retry", async () => {
    const deps = dependencies(); deps.publishListing.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const failed = await saveOwnerEditorListing({ ...deps, listingData: listing, isPublishing: true });
    expect(failed).toEqual({ ok: false, propertyId: "new-draft" });
    expect(await saveOwnerEditorListing({ ...deps, listingData: { ...listing, persistedDraftId: failed.propertyId }, isPublishing: true })).toEqual({ ok: true, propertyId: "new-draft" });
    expect(deps.addListing).toHaveBeenCalledTimes(1);
    expect(deps.updateListing).toHaveBeenCalledWith("new-draft", listing, {returnReceipt: true});
    expect(deps.publishListing.mock.calls).toEqual([["new-draft"], ["new-draft"]]);
  });
  it("saves a draft without invoking publication", async () => {
    const deps = dependencies();
    expect((await saveOwnerEditorListing({ ...deps, listingData: listing, isPublishing: false })).ok).toBe(true);
    expect(deps.publishListing).not.toHaveBeenCalled();
  });
  it("never turns a missing edit target into a new insert", async () => {
    const deps = dependencies();
    const result = await saveOwnerEditorListing({ ...deps, listingData: listing, isEditing: true, existingId: null, isPublishing: true });
    expect(result.ok).toBe(false); expect(result.error.message).toContain("Reopen");
    expect(deps.addListing).not.toHaveBeenCalled(); expect(deps.publishListing).not.toHaveBeenCalled();
  });
  it("retains the confirmed ID when publication throws", async () => {
    const deps = dependencies(); deps.publishListing.mockRejectedValue(Error("Publication unavailable"));
    const result = await saveOwnerEditorListing({ ...deps, listingData: listing, isPublishing: true });
    expect(result.ok).toBe(false); expect(result.propertyId).toBe("new-draft"); expect(result.error.message).toBe("Publication unavailable");
  });
});
