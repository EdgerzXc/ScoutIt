import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const { store, getSession } = vi.hoisted(() => ({ store: vi.fn(), getSession: vi.fn() }));
vi.mock("@/lib/supabaseClient", () => ({ supabase: {
  auth: { getSession }, storage: { from: () => ({ uploadToSignedUrl: store }) },
} }));
const { submitPropertyPdfDraft, requestPropertyPdfProcessing, readProcessedPropertyPdfDraft } = await import("@/lib/propertyPdfQueueClient");
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const smallFile = () => new File(["%PDF-1.4"], "brochure.pdf", { type: "application/pdf" });
const largeFile = () => ({ name: "brochure.pdf", size: 7 * 1024 * 1024, slice: () => new Blob(["%PDF-1.4"]) });
let actor, fetch;
beforeEach(() => {
  actor = "owner-a";
  getSession.mockReset().mockImplementation(async () => ({ data: { session: actor ? { user: { id: actor }, access_token: `synthetic-${actor}` } : null } }));
  store.mockReset().mockResolvedValue({ error: null });
  fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
});
afterEach(() => vi.unstubAllGlobals());

describe("private PDF client delivery", () => {
  it("loads only the requested pending draft for the current account", async () => {
    const property = { id: "draft-a", owner_id: actor, title: "Parsed title" };
    const receipt = { isDone: true, pipelineStatus: "pending", property };
    fetch.mockResolvedValueOnce(json(receipt))
      .mockResolvedValueOnce(json({ ...receipt, property: { ...property, id: "wrong" } }))
      .mockResolvedValueOnce(json({ ...receipt, pipelineStatus: "quarantined" }))
      .mockResolvedValueOnce(json({ ...receipt, property: { ...property, owner_id: "owner-b" } }));
    await expect(readProcessedPropertyPdfDraft("draft-a", actor)).resolves.toEqual(property);
    for (let i = 0; i < 3; i++) await expect(readProcessedPropertyPdfDraft("draft-a", actor)).rejects.toThrow("not ready");
  });
  it("relays a small PDF once for the current owner and processes the confirmed ID", async () => {
    const file = smallFile(); fetch.mockResolvedValue(json({ propertyId: "owned-draft" }));
    expect(await submitPropertyPdfDraft(file, actor)).toBe("owned-draft");
    expect(await submitPropertyPdfDraft(file, actor)).toBe("owned-draft");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toBe("/api/properties/queue/intake");
    expect(fetch.mock.calls[0][1].body.get("file").name).toBe("brochure.pdf");
    expect(new Headers(fetch.mock.calls[0][1].headers).get("authorization")).toBe("Bearer synthetic-owner-a");
    expect(new Headers(fetch.mock.calls[0][1].headers).has("content-type")).toBe(false);
    fetch.mockResolvedValueOnce(json({ done: true }));
    expect(await requestPropertyPdfProcessing("owned-draft", actor)).toBe("pending");
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ propertyId: "owned-draft" });
  });
  it("sends large PDF bytes only to the signed private upload", async () => {
    const file = largeFile();
    fetch.mockResolvedValueOnce(json({ uploadId: "owned-upload", path: "owner/immutable.pdf", token: "synthetic-capability" }))
      .mockResolvedValueOnce(json({ propertyId: "owned-draft" }));
    expect(await submitPropertyPdfDraft(file, actor)).toBe("owned-draft");
    expect(store).toHaveBeenCalledWith("owner/immutable.pdf", "synthetic-capability", expect.any(Blob), { upsert: false });
    for (const [, request] of fetch.mock.calls) {
      expect(typeof request.body).toBe("string"); expect(request.body.length).toBeLessThan(1024);
    }
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ uploadId: "owned-upload" });
  });
  it("reuses an owner reservation after uncertain finalization without retransferring bytes", async () => {
    const file = largeFile();
    fetch.mockResolvedValueOnce(json({ uploadId: "owned-upload", path: "owner/immutable.pdf", token: "synthetic-capability" }))
      .mockResolvedValueOnce(json({ error: "Confirmation pending" }, 503)).mockResolvedValueOnce(json({ propertyId: "owned-draft" }));
    await expect(submitPropertyPdfDraft(file, actor)).rejects.toThrow("Confirmation pending");
    expect(await submitPropertyPdfDraft(file, actor)).toBe("owned-draft");
    expect(store).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls.map(([, request]) => request.method)).toEqual(["POST", "PATCH", "PATCH"]);
  });
  it("does not invent a draft ID or a successful processing result", async () => {
    fetch.mockResolvedValueOnce(json({ success: true }));
    await expect(submitPropertyPdfDraft(smallFile(), actor)).rejects.toThrow("property ID");
    fetch.mockResolvedValueOnce(json({ error: "Provider unavailable" }, 503)).mockResolvedValueOnce(json({ error: "Unavailable" }, 503));
    expect(await requestPropertyPdfProcessing("owned-draft", actor)).toBe("queued");
    expect(fetch.mock.calls[2][0]).toBe("/api/properties/queue/status?propertyId=owned-draft");
  });
  it("does not expose an earlier owner's cached draft after switching accounts", async () => {
    const file = smallFile(); fetch.mockResolvedValueOnce(json({ propertyId: "draft-a" }));
    expect(await submitPropertyPdfDraft(file, "owner-a")).toBe("draft-a");
    actor = "owner-b";
    await expect(submitPropertyPdfDraft(file, "owner-a")).rejects.toThrow("session changed");
    fetch.mockResolvedValueOnce(json({ propertyId: "draft-b" }));
    expect(await submitPropertyPdfDraft(file, "owner-b")).toBe("draft-b");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(new Headers(fetch.mock.calls[1][1].headers).get("authorization")).toBe("Bearer synthetic-owner-b");
  });
  it("stops before transferring bytes when the account changes after reservation", async () => {
    fetch.mockImplementationOnce(async () => {
      actor = "owner-b";
      return json({ uploadId: "upload-a", path: "owner-a/private.pdf", token: "capability-a" });
    });
    await expect(submitPropertyPdfDraft(largeFile(), "owner-a")).rejects.toThrow("session changed");
    expect(store).not.toHaveBeenCalled(); expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("does not return the previous account's processing response after sign-out", async () => {
    fetch.mockImplementationOnce(async () => { actor = null; return json({ done: true }); });
    await expect(requestPropertyPdfProcessing("draft-a", "owner-a")).rejects.toThrow("session changed");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("shares one in-flight relay for repeated submission of the same file by the same owner", async () => {
    const file = smallFile(); fetch.mockResolvedValue(json({ propertyId: "single-draft" }));
    expect(await Promise.all([submitPropertyPdfDraft(file, actor), submitPropertyPdfDraft(file, actor)])).toEqual(["single-draft", "single-draft"]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("starts a separate reservation for a new owner instead of reusing an earlier upload token", async () => {
    const file = largeFile();
    fetch.mockResolvedValueOnce(json({ uploadId: "upload-a", path: "owner-a/private.pdf", token: "capability-a" }))
      .mockResolvedValueOnce(json({ error: "Confirmation pending" }, 503));
    await expect(submitPropertyPdfDraft(file, "owner-a")).rejects.toThrow("Confirmation pending");
    actor = "owner-b";
    fetch.mockResolvedValueOnce(json({ uploadId: "upload-b", path: "owner-b/private.pdf", token: "capability-b" }))
      .mockResolvedValueOnce(json({ propertyId: "draft-b" }));
    expect(await submitPropertyPdfDraft(file, "owner-b")).toBe("draft-b");
    expect(store.mock.calls.map(([path, token]) => [path, token])).toEqual([
      ["owner-a/private.pdf", "capability-a"], ["owner-b/private.pdf", "capability-b"],
    ]);
    expect(fetch.mock.calls.map(([, request]) => request.method)).toEqual(["POST", "PATCH", "POST", "PATCH"]);
  });
  it("surfaces server authentication rejection without reporting a queued result", async () => {
    fetch.mockResolvedValueOnce(json({ error: "Unauthorized" }, 401));
    await expect(requestPropertyPdfProcessing("owned-draft", actor)).rejects.toMatchObject({ code: "session_changed" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
