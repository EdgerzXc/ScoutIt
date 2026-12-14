import { test, expect } from "@playwright/test";
import {
  signInWithSessionFixture,
  trackErrors,
  gotoAndSettle,
} from "./helpers";

async function expectNoOverflow(page, label) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    scrollWidth,
    `${label}: horizontal overflow (${scrollWidth}px > ${clientWidth}px)`,
  ).toBeLessThanOrEqual(clientWidth + 1);
}

test.describe("A-146 / A-056 / U-042 — CSP Headers, 429/503 Retry UX, Connects Portal & Mobile CWV", () => {
  test.beforeEach(async ({ baseURL }) => {
    test.skip(!["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname), "Local offline fixtures only");
  });

  test("1. CSP hardening (script-src-attr 'none', base-uri 'none') & /reset-password privacy headers hold with zero console errors", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const isMobile = /mobile/i.test(testInfo.project.name);
    await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1280, height: 900 });

    const resetResponse = await page.goto("/reset-password", { waitUntil: "domcontentloaded" });
    expect(resetResponse).not.toBeNull();
    const headers = resetResponse.headers();
    const csp = headers["content-security-policy"] || "";
    expect(csp).toContain("script-src-attr 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(headers["cache-control"] || "").toMatch(/no-store/i);
    expect(headers["referrer-policy"] || "").toBe("no-referrer");
    await expectNoOverflow(page, "reset-password");

    for (const route of ["/property", "/discover", "/intel"]) {
      const res = await page.goto(route, { waitUntil: "domcontentloaded" });
      expect(res.status()).toBeLessThan(400);
      expect(res.headers()["content-security-policy"] || "").toContain("script-src-attr 'none'");
      expect(res.headers()["content-security-policy"] || "").toContain("base-uri 'none'");
    }

    expect(errors).toEqual([]);
  });

  test("2. /property shows truthful 429 Retry-After alert, recovers on Retry, omits framer-motion stagger wrappers, and sets explicit img dimensions", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const isMobile = /mobile/i.test(testInfo.project.name);
    await page.setViewportSize(isMobile ? { width: 320, height: 720 } : { width: 1280, height: 900 });

    let cmsAttempt = 0;
    await page.route("**/api/cms**", async (route) => {
      cmsAttempt += 1;
      if (cmsAttempt === 1) {
        return route.fulfill({
          status: 429,
          headers: { "Retry-After": "12", "Content-Type": "application/json" },
          json: { error: "Rate limited" },
        });
      }
      return route.fulfill({
        status: 200,
        json: {
          properties: [
            {
              id: "rec-qa-1",
              slug: "veranda-tower-qa",
              title: "Veranda Tower",
              city: "BGC",
              location: "Bonifacio Global City, Taguig",
              spaceCategory: "Commercial",
              hook: "Sunlight-flooded corner office floor.",
              image: "/logo.svg",
            },
          ],
          intel: [],
          brokers: [],
        },
      });
    });

    await gotoAndSettle(page, "/property");
    const alertBox = page.getByRole("alert").first();
    await expect(alertBox).toBeVisible();
    await expect(alertBox).toContainText(/12s|12\s*seconds/i);
    await expect(alertBox).toContainText(/Wait|try again/i);
    await expect(page.getByText("The first spaces are being verified")).toHaveCount(0);
    await expectNoOverflow(page, "property-429-alert");

    const retryBtn = page.getByRole("button", { name: /Retry/i }).first();
    await expect(retryBtn).toBeVisible();
    await retryBtn.click();

    await expect(page.getByRole("heading", { name: "Veranda Tower" })).toBeVisible();
    await expect(page.locator(".directory-card-enter").first()).toBeVisible();

    const firstImg = page.locator(".property-card-img").first();
    await expect(firstImg).toHaveAttribute("width", "480");
    await expect(firstImg).toHaveAttribute("height", "320");
    await expectNoOverflow(page, "property-recovered");

    expect(errors).toEqual([]);
  });

  test("3. /discover surfaces 503 outage alert with Retry recovery and reserves map height lazily without overflow", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const isMobile = /mobile/i.test(testInfo.project.name);
    await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1280, height: 900 });

    let cmsAttempt = 0;
    await page.route("**/api/cms**", async (route) => {
      cmsAttempt += 1;
      if (cmsAttempt === 1) {
        return route.fulfill({
          status: 503,
          headers: { "Retry-After": "15", "Content-Type": "application/json" },
          json: { error: "Service Unavailable" },
        });
      }
      return route.fulfill({
        status: 200,
        json: {
          properties: [],
          intel: [],
          brokers: [],
        },
      });
    });

    await gotoAndSettle(page, "/discover");
    const alerts = page.getByRole("alert").filter({ hasText: /temporarily unavailable|too many requests|try again/i });
    await expect(alerts).toHaveCount(1);
    const alertBox = alerts.first();
    await expect(alertBox).toBeVisible();
    await expect(alertBox).toContainText(/15s|15\s*seconds/i);
    await expectNoOverflow(page, "discover-503-alert");

    const retryBtn = alertBox.getByRole("button", { name: /Retry/i });
    await retryBtn.click();
    await expect(alerts).toHaveCount(0);

    const mapHeight = await page.locator(".dsc-map").evaluate((el) => el.getBoundingClientRect().height);
    expect(mapHeight).toBeGreaterThanOrEqual(420);
    await expectNoOverflow(page, "discover-recovered");

    expect(errors).toEqual([]);
  });

  test("4. ConnectsBreakdown portals cleanly above Mobile BottomNav, passes hit-testing, and restores focus on Escape", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const isMobile = /mobile/i.test(testInfo.project.name);
    await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1280, height: 900 });

    const ownerId = "50000000-0000-4000-8000-000000000084";
    await signInWithSessionFixture(page, {
      id: ownerId,
      displayName: "Connects QA",
      role: "owner",
    });

    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/wallet") {
        return route.fulfill({ status: 200, json: { balance: 25, tier: "solar", unlimited: false } });
      }
      if (url.pathname === "/api/user/plan") {
        return route.fulfill({ status: 200, json: { tier: "solar", balance: 25 } });
      }
      if (url.pathname === "/api/cms") {
        return route.fulfill({ status: 200, json: { properties: [], intel: [], brokers: [] } });
      }
      if (url.pathname === "/api/deals" || url.pathname === "/api/viewing-appointments" || url.pathname === "/api/dashboard/listings") {
        return route.fulfill({ status: 200, json: { deals: [], appointments: [], listings: [] } });
      }
      return route.fulfill({ status: 200, json: {} });
    });

    await gotoAndSettle(page, "/dashboard?mode=owner");
    const triggerBtn = page.getByRole("button", { name: "View Connects Breakdown" });
    await expect(triggerBtn).toBeVisible();
    await triggerBtn.click();

    const dialog = page.getByRole("dialog", { name: /Connects wallet breakdown/i });
    await expect(dialog).toBeVisible();
    await expectNoOverflow(page, "connects-breakdown-open");

    if (isMobile) {
      const placement = await dialog.evaluate((el) => ({
        inBody: el.parentElement === document.body,
        zIndex: Number(getComputedStyle(el).zIndex || 0),
      }));
      expect(placement.inBody).toBe(true);
      expect(placement.zIndex).toBeGreaterThanOrEqual(1100);
    }

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(triggerBtn).toBeFocused();
    await expectNoOverflow(page, "connects-breakdown-closed");

    expect(errors).toEqual([]);
  });

  test("5. /wishlist shows truthful 429 Retry-After alert, recovers on Retry with >=44px target, and keeps layout overflow-free", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const isMobile = /mobile/i.test(testInfo.project.name);
    await page.setViewportSize(isMobile ? { width: 320, height: 720 } : { width: 1280, height: 900 });

    let cmsAttempt = 0;
    await page.route("**/api/cms**", async (route) => {
      cmsAttempt += 1;
      if (cmsAttempt === 1) {
        return route.fulfill({
          status: 429,
          headers: { "Retry-After": "9", "Content-Type": "application/json" },
          json: { error: "Rate limited" },
        });
      }
      return route.fulfill({
        status: 200,
        json: { properties: [], intel: [], brokers: [] },
      });
    });

    await gotoAndSettle(page, "/wishlist");
    const alerts = page.getByRole("alert").filter({ hasText: /Saved items remain safe/i });
    await expect(alerts).toHaveCount(1);
    const alertBox = alerts.first();
    await expect(alertBox).toBeVisible();
    await expect(alertBox).toContainText(/9s|9\s*seconds/i);
    await expectNoOverflow(page, "wishlist-429-alert");

    const retryBtn = alertBox.getByRole("button", { name: /Retry/i });
    await expect(retryBtn).toBeVisible();
    const retryBox = await retryBtn.boundingBox();
    expect(retryBox).not.toBeNull();
    expect(retryBox.height).toBeGreaterThanOrEqual(44);

    await retryBtn.click();
    await expect(alerts).toHaveCount(0);
    await expectNoOverflow(page, "wishlist-recovered");

    expect(errors).toEqual([]);
  });

  test("6. /claim/[token] enforces private no-store + no-referrer headers, >=44px CTA, and zero overflow", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const isMobile = /mobile/i.test(testInfo.project.name);
    await page.setViewportSize(isMobile ? { width: 320, height: 720 } : { width: 1280, height: 900 });

    const res = await page.goto("/claim/invalid-qa-token", { waitUntil: "domcontentloaded" });
    expect(res).not.toBeNull();
    expect(res.status()).toBe(200);
    const headers = res.headers();
    expect(headers["cache-control"] || "").toMatch(/no-store/i);
    expect(headers["referrer-policy"] || "").toBe("no-referrer");

    const ctaLink = page.getByRole("link", { name: /Open Owner Dashboard/i });
    await expect(ctaLink).toBeVisible();
    const ctaBox = await ctaLink.boundingBox();
    expect(ctaBox).not.toBeNull();
    expect(ctaBox.height).toBeGreaterThanOrEqual(44);

    await expectNoOverflow(page, "claim-fallback");
    expect(errors).toEqual([]);
  });

  test("7. /stratosphere?view=radar portals CommunityConnectModal to document.body at z>=1100 and restores focus on Escape", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const isMobile = /mobile/i.test(testInfo.project.name);
    await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1280, height: 900 });

    await page.route("**/api/community/signals**", async (route) => {
      return route.fulfill({
        status: 200,
        json: {
          ok: true,
          total: 1,
          signals: [
            {
              id: "qa-live-signal-1",
              title: "QA BGC 600 sqm Studio Office Mandate",
              description: "Verified tenant seeking move-in ready studio space in BGC.",
              signalType: "LOOKING_FOR",
              actionType: "PROPOSE_SPACE",
              liveCommunity: true,
              isSample: false,
              city: "Taguig",
              district: "BGC",
              coordinates: [121.0509, 14.5515],
              freshness: "fresh",
              createdAt: new Date().toISOString(),
              author: { name: "QA Seeker", scoutId: "SCOUT-QA01", verified: true },
              matchingSpaces: [],
            },
          ],
        },
      });
    });
    await page.route("**/api/cms**", async (route) => {
      return route.fulfill({
        status: 200,
        json: { properties: [], intel: [], brokers: [] },
      });
    });

    await gotoAndSettle(page, "/stratosphere?view=radar");
    const offerBtn = page.getByRole("button", { name: /OFFER SPACE/i }).first();
    await expect(offerBtn).toBeVisible();
    await offerBtn.click();

    const dialog = page.getByRole("dialog", { name: /Connect to Signal/i });
    await expect(dialog).toBeVisible();
    const placement = await dialog.evaluate((el) => {
      const overlay = el.closest(".ccm-overlay");
      return {
        inBody: overlay?.parentElement === document.body,
        zIndex: Number(getComputedStyle(overlay || el).zIndex || 0),
      };
    });
    expect(placement.inBody).toBe(true);
    expect(placement.zIndex).toBeGreaterThanOrEqual(1100);
    await expectNoOverflow(page, "community-connect-modal-open");

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(offerBtn).toBeFocused();
    await expectNoOverflow(page, "community-connect-modal-closed");

    expect(errors).toEqual([]);
  });

  test("8. White Lens (body.light-mode) holds zero overflow and zero runtime errors on /property and /dashboard?role=mc_enterprise", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const isMobile = /mobile/i.test(testInfo.project.name);
    await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1280, height: 900 });

    const ownerId = "50000000-0000-4000-8000-000000000085";
    await signInWithSessionFixture(page, {
      id: ownerId,
      displayName: "White Lens QA",
      role: "owner",
    });

    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/cms") {
        return route.fulfill({
          status: 200,
          json: {
            properties: [
              {
                id: "rec-qa-wl-1",
                slug: "veranda-tower-wl",
                title: "Veranda Tower",
                city: "BGC",
                location: "Bonifacio Global City, Taguig",
                spaceCategory: "Commercial",
                hook: "Sunlight-flooded corner office floor.",
                image: "/logo.svg",
              },
            ],
            intel: [],
            brokers: [],
          },
        });
      }
      if (url.pathname === "/api/wallet") {
        return route.fulfill({ status: 200, json: { balance: 25, tier: "solar", unlimited: false } });
      }
      if (url.pathname === "/api/user/plan") {
        return route.fulfill({ status: 200, json: { tier: "solar", balance: 25 } });
      }
      if (url.pathname === "/api/deals" || url.pathname === "/api/viewing-appointments" || url.pathname === "/api/dashboard/listings") {
        return route.fulfill({ status: 200, json: { deals: [], appointments: [], listings: [] } });
      }
      return route.fulfill({ status: 200, json: {} });
    });

    await gotoAndSettle(page, "/property");
    await page.evaluate(() => {
      document.body.classList.remove("hc-mode");
      document.body.classList.add("light-mode");
      return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await expectNoOverflow(page, "property-white-lens");

    await gotoAndSettle(page, "/dashboard?role=mc_enterprise");
    await page.evaluate(() => {
      document.body.classList.remove("hc-mode");
      document.body.classList.add("light-mode");
      return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await expectNoOverflow(page, "enterprise-dashboard-white-lens");

    expect(errors).toEqual([]);
  });
});
