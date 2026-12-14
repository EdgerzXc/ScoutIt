import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { filterSpeedInsightsEvent } from "@/lib/speedInsightsConsent";
import { COOKIE_CONSENT_DENIED, COOKIE_CONSENT_GRANTED, COOKIE_CONSENT_KEY } from "@/lib/cookieConsent";
import { clearLegacyDeviceId, pingDeviceTelemetry } from "@/lib/deviceTracker";
import { classifyTelemetryPath } from "@/lib/telemetryPath";

describe("A-424 — Speed Insights and device telemetry consent alignment", () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const originalNavigator = globalThis.navigator;
  const originalFetch = globalThis.fetch;
  const originalLocalStorage = globalThis.localStorage;

  let store;
  let cookieJar;

  beforeEach(() => {
    store = {};
    cookieJar = [];
    const ls = {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => {
        store[k] = String(v);
      },
      removeItem: (k) => {
        delete store[k];
      },
    };
    vi.stubGlobal("localStorage", ls);
    vi.stubGlobal("window", {
      location: { pathname: "/property/secret-unit-slug" },
    });
    vi.stubGlobal("document", {
      set cookie(value) {
        cookieJar.push(value);
      },
      get cookie() {
        return cookieJar.join("; ");
      },
    });
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0" });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true })));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    globalThis.window = originalWindow;
    globalThis.document = originalDocument;
    globalThis.navigator = originalNavigator;
    globalThis.fetch = originalFetch;
    globalThis.localStorage = originalLocalStorage;
  });

  it("blocks Speed Insights events when consent is denied and strips private paths when granted", () => {
    expect(filterSpeedInsightsEvent({ url: "https://www.scoutit.space/about" }, COOKIE_CONSENT_DENIED)).toBeNull();
    expect(filterSpeedInsightsEvent({ url: "https://www.scoutit.space/dashboard/inbox" }, COOKIE_CONSENT_GRANTED)).toBeNull();
    expect(filterSpeedInsightsEvent({ url: "https://www.scoutit.space/admin" }, COOKIE_CONSENT_GRANTED)).toBeNull();

    expect(
      filterSpeedInsightsEvent(
        { url: "https://www.scoutit.space/wishlist/shared/private-token?ref=1#hash", speed: 120 },
        COOKIE_CONSENT_GRANTED,
      ),
    ).toEqual({
      url: "https://www.scoutit.space/wishlist/shared",
      speed: 120,
    });

    expect(
      filterSpeedInsightsEvent({ url: "/property/tower-one/via/broker-secret?x=1" }, COOKIE_CONSENT_GRANTED),
    ).toEqual({
      url: "/property/via",
    });
  });

  it("suppresses device telemetry when consent is denied and classifies paths client-side when granted", async () => {
    expect(await pingDeviceTelemetry()).toBe(false);
    expect(fetch).not.toHaveBeenCalled();

    store[COOKIE_CONSENT_KEY] = COOKIE_CONSENT_GRANTED;
    globalThis.window.location.pathname = "/wishlist/shared/very-secret-token";
    expect(await pingDeviceTelemetry()).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe("/api/telemetry/device");
    expect(JSON.parse(options.body)).toEqual({
      eventType: "pageview",
      deviceType: "desktop",
      path: "/wishlist/:state",
    });
  });

  it("classifies dynamic paths cleanly without leaking raw slugs or tokens", () => {
    expect(classifyTelemetryPath("/")).toBe("/");
    expect(classifyTelemetryPath("/property/one-ecom-center")).toBe("/property/:item");
    expect(classifyTelemetryPath("/claim/secret-claim-token")).toBe("/other");
    expect(classifyTelemetryPath("/wishlist/shared/secret-token?x=1")).toBe("/wishlist/:state");
    expect(classifyTelemetryPath("/dashboard/inbox/thread-123")).toBe("/dashboard/inbox");
  });

  it("clears legacy scout_did from localStorage and expires any legacy cookie", () => {
    store.scout_did = "dev_legacy123";
    clearLegacyDeviceId();
    expect(store.scout_did).toBeUndefined();
    expect(cookieJar.some((entry) => entry.startsWith("scout_did=; path=/; max-age=0"))).toBe(true);
  });
});
