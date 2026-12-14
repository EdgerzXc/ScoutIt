import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// A-151 + A-424 — the /privacy notice must match what the browser actually
// stores and transmits (RA 10173 right to be informed), and optional analytics
// (GA4, Vercel Speed Insights, and route-category telemetry) must sit behind
// explicit user consent.

const read = (p) => readFileSync(join(process.cwd(), p), "utf8");

describe("A-151 / A-424 — cookie schedule, consent gating, and processor disclosure", () => {
  it("renders a cookie schedule naming the real identifiers and scout_did retirement", () => {
    const src = read("src/app/privacy/page.js");
    expect(src).toContain("Cookie");
    expect(src).toContain("scoutit_cookie_consent");
    expect(src).toContain("Supabase");
    expect(src).toContain("localStorage");
    expect(src).toContain("/api/telemetry/device");
    expect(src).toContain("Speed Insights");
    expect(src).toContain("only after you allow optional analytics");
    expect(src).toMatch(/no longer creates or uses the legacy scout_did/i);
    expect(src).not.toContain("max-age=31536000");
  });

  it("discloses the processors package.json actually ships", () => {
    const src = read("src/app/privacy/page.js");
    for (const vendor of ["Sentry", "Turnstile", "CARTO", "Analytics", "Speed Insights"]) {
      expect(src).toContain(vendor);
    }
  });

  it("GA4 sits behind Consent Mode v2 default-denied", () => {
    const src = read("src/components/analytics/GoogleAnalytics.js");
    expect(src).toContain("consent");
    expect(src).toContain("denied");
  });

  it("mounts Speed Insights through the consent-gated wrapper instead of unconditionally", () => {
    const layout = read("src/app/layout.js");
    expect(layout).toContain("SpeedInsightsConsent");
    expect(layout).not.toContain("<SpeedInsights ");
    expect(layout).not.toContain("<SpeedInsights/>");
  });

  it("removes credential query parameters and URL fragments from page-view locations", () => {
    const src = read("src/components/analytics/GoogleAnalytics.js");
    expect(src).not.toContain("page_location: window.location.href");
    expect(src).toContain("window.location.origin + pagePath");
    expect(src).not.toContain("useSearchParams");
    expect(src).not.toContain("window.location.search");
  });

  it("the consent banner and settings exist with or without GA configured and persist choice", () => {
    const src = read("src/components/analytics/CookieConsent.js");
    expect(src).toContain("NEXT_PUBLIC_GA_ID");
    expect(src).not.toContain("if (!gaId) return null");
    expect(src).not.toContain("if (!process.env.NEXT_PUBLIC_GA_ID) return null");
    expect(src).toContain("COOKIE_CONSENT_KEY");
    expect(src).toContain("localStorage.getItem(COOKIE_CONSENT_KEY)");
    expect(src).toContain("/privacy");
  });

  it("the consent helper defaults to denied and round-trips a choice", async () => {
    const store = {};
    const localStorage = {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => {
        store[k] = String(v);
      },
    };
    vi.stubGlobal("localStorage", localStorage);
    const { getCookieConsent, setCookieConsent } = await import(
      "@/lib/cookieConsent.js"
    );
    expect(getCookieConsent()).toBe("denied");
    setCookieConsent("granted");
    expect(getCookieConsent()).toBe("granted");
    setCookieConsent("nonsense");
    expect(getCookieConsent()).toBe("denied");
    vi.unstubAllGlobals();
  });

  it("contrast verification runs inside npm run verify", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.scripts["verify:contrast"]).toContain("verify-contrast");
    expect(pkg.scripts.verify).toContain("verify:contrast");
  });
});
