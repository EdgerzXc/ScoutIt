import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSessionActorKey, buildActorAuthHeaders } from "@/lib/useSessionActorKey";
const { getSession, subscribe, unsubscribe } = vi.hoisted(() => ({ getSession: vi.fn(), subscribe: vi.fn(), unsubscribe: vi.fn() }));
vi.mock("@/lib/supabaseClient", () => ({ supabase: { auth: { getSession, onAuthStateChange: subscribe } } }));
const session = (id) => ({ user: { id }, access_token: "synthetic-" + id });
let root, container, onAuth, actor;
function Probe() { const value = useSessionActorKey(); React.useEffect(() => { actor = value; }, [value]); return null; }
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  getSession.mockReset().mockResolvedValue({ data: { session: session("staff-a") } });
  subscribe.mockReset().mockImplementation((callback) => { onAuth = callback; return { data: { subscription: { unsubscribe } } }; });
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
describe("private workspace actor partition", () => {
  it("changes the workspace key on account switching and clears it on sign-out", async () => {
    await act(async () => root.render(React.createElement(Probe)));
    expect(actor).toBe("staff-a");
    await act(async () => onAuth("SIGNED_IN", session("member-b")));
    expect(actor).toBe("member-b");
    await act(async () => onAuth("SIGNED_OUT", null));
    expect(actor).toBeNull();
  });
  it("keeps the same actor key on a same-account focus event", async () => {
    await act(async () => root.render(React.createElement(Probe)));
    await act(async () => onAuth("SIGNED_IN", session("staff-a")));
    expect(actor).toBe("staff-a");
  });
  it("does not restore a stale initial actor after a newer auth event", async () => {
    let resolve;
    getSession.mockReturnValue(new Promise((done) => { resolve = done; }));
    await act(async () => root.render(React.createElement(Probe)));
    await act(async () => onAuth("SIGNED_IN", session("member-b")));
    await act(async () => resolve({ data: { session: session("staff-a") } }));
    expect(actor).toBe("member-b");
  });
  it("will not send a new actor's bearer from an old workspace action", async () => {
    getSession.mockResolvedValue({ data: { session: session("member-b") } });
    await expect(buildActorAuthHeaders("staff-a")).rejects.toThrow("session changed");
    await expect(buildActorAuthHeaders("member-b")).resolves.toEqual({ "Content-Type": "application/json", Authorization: "Bearer synthetic-member-b" });
  });
});
