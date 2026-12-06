import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useStaffFlow } from "@/lib/useStaffFlow";

const { getSession, subscribe, unsubscribe } = vi.hoisted(() => ({ getSession: vi.fn(), subscribe: vi.fn(), unsubscribe: vi.fn() }));
vi.mock("@/lib/supabaseClient", () => ({ supabase: { auth: { getSession, onAuthStateChange: subscribe } } }));
const graph = { nodes: [{ id: "hero" }], edges: [], scenarios: { CMS_BRIDGE_OUTAGE: { id: "CMS_BRIDGE_OUTAGE" } } };
const staff = { access_token: "synthetic-staff" };
let root, container, state, onAuth, fetchMock;

function Probe() {
  const value = useStaffFlow();
  React.useEffect(() => { state = value; }, [value]);
  return null;
}
async function mount() { await act(async () => root.render(React.createElement(Probe))); }
async function auth(session) { await act(async () => { onAuth("SIGNED_IN", session); }); }

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  getSession.mockReset().mockResolvedValue({ data: { session: staff } });
  unsubscribe.mockReset();
  subscribe.mockReset().mockImplementation((callback) => { onAuth = callback; return { data: { subscription: { unsubscribe } } }; });
  fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => graph });
  vi.stubGlobal("fetch", fetchMock);
  container = document.createElement("div"); document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

describe("staff flow loading boundary", () => {
  it("makes no private request without a session", async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    await mount();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(state).toMatchObject({ status: "denied", data: null });
  });

  it("uses the bearer and no-store, and removes graph data on sign-out", async () => {
    await mount();
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/flow", expect.objectContaining({ headers: { Authorization: "Bearer synthetic-staff" }, cache: "no-store" }));
    expect(state).toMatchObject({ status: "ready", data: graph });
    await auth(null);
    expect(state).toMatchObject({ status: "denied", data: null });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([401, 403, 503])("clears graph data on a %i response and supports retry", async (status) => {
    fetchMock.mockResolvedValueOnce({ ok: false, status });
    await mount();
    expect(state).toMatchObject({ status: status === 503 ? "error" : "denied", data: null });
    await act(async () => state.retry());
    expect(state).toMatchObject({ status: "ready", data: graph });
  });

  it("rejects a malformed successful response", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ nodes: [], edges: [] }) });
    await mount();
    expect(state).toMatchObject({ status: "error", data: null });
  });

  it("cannot restore staff data from a late response after switching accounts", async () => {
    let resolveFirst;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }));
    await mount();
    const signal = fetchMock.mock.calls[0][1].signal;
    fetchMock.mockResolvedValueOnce({ ok: false, status: 403 });
    await auth({ access_token: "ordinary-member" });
    expect(signal.aborted).toBe(true);
    expect(state).toMatchObject({ status: "denied", data: null });
    await act(async () => resolveFirst({ ok: true, json: async () => graph }));
    expect(state).toMatchObject({ status: "denied", data: null });
  });

  it("does not let a stale initial session override a later sign-out", async () => {
    let resolveSession;
    getSession.mockReturnValue(new Promise((resolve) => { resolveSession = resolve; }));
    await mount();
    await auth(null);
    await act(async () => resolveSession({ data: { session: staff } }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(state).toMatchObject({ status: "denied", data: null });
  });
});
