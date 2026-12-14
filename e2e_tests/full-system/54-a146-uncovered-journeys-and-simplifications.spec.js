import { test, expect } from "@playwright/test";
import {
  signInAsMock,
  signInWithSessionFixture,
  trackErrors,
  expectRealContent,
  gotoAndSettle,
  MASTER_DEV_READONLY,
} from "./helpers";
import { CURRENT_TERMS_VERSION } from "../../src/lib/legalVersions";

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

async function stubDashboardApis(page, { inventory = [], onUpdate = null } = {}) {
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    if (pathname === "/api/dashboard/update") {
      if (onUpdate) return onUpdate(route);
      return route.fulfill({ status: 200, json: { success: true, changes: {}, updatedAt: "2026-12-14T12:00:00.000Z" } });
    }
    if (pathname === "/api/cms") {
      return route.fulfill({ status: 200, json: { properties: [], intel: [], brokers: [] } });
    }
    if (pathname === "/api/dashboard/inventory") {
      return route.fulfill({ status: 200, json: { properties: inventory, unitStats: {} } });
    }
    if (pathname === "/api/dashboard/publication-recovery") {
      return route.fulfill({ status: 200, json: { hold: null, holds: [] } });
    }
    if (pathname === "/api/dashboard/operator/units") {
      return route.fulfill({ status: 200, json: { buildings: [] } });
    }
    if (pathname === "/api/wallet") {
      return route.fulfill({ status: 200, json: { balance: 10, granted: 10, purchased: 0, reward: 0, unlimited: false, tier: "solar" } });
    }
    if (pathname === "/api/user/plan") {
      return route.fulfill({ status: 200, json: { tier: "solar", balance: 10 } });
    }
    if (pathname === "/api/notifications") {
      return route.fulfill({ status: 200, json: { notifications: [] } });
    }
    if (pathname === "/api/dashboard/attention") {
      return route.fulfill({ status: 200, json: { items: [] } });
    }
    if (pathname === "/api/deals") {
      return route.fulfill({ status: 200, json: { deals: [] } });
    }
    if (pathname === "/api/viewing-appointments") {
      return route.fulfill({ status: 200, json: { appointments: [] } });
    }
    if (pathname === "/api/crm/contacts") {
      return route.fulfill({ status: 200, json: { contacts: [] } });
    }
    if (pathname === "/api/crm/tasks") {
      return route.fulfill({ status: 200, json: { tasks: [] } });
    }
    if (pathname === "/api/calendar/events") {
      return route.fulfill({ status: 200, json: { events: [] } });
    }
    if (pathname === "/api/community/signals") {
      return route.fulfill({ status: 200, json: { signals: [] } });
    }
    return route.fulfill({ status: 200, json: {} });
  });
}

test.describe("A-146 — Uncovered Journeys & Plain-Language Simplifications", () => {
  test.beforeEach(async ({ baseURL }) => {
    test.skip(!["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname), "Local offline fixtures only");
  });

  test("1. Owner & Operator: plain-English building modal, retry recovery, Escape focus, and edit conflict handling", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const isMobile = /mobile/i.test(testInfo.project.name);
    await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1280, height: 900 });

    const actorId = "50000000-0000-4000-8000-000000000055";
    await signInWithSessionFixture(page, {
      id: actorId,
      displayName: "Operator Owner QA",
      role: "operator",
    });
    await page.route("**/rest/v1/**", async (route) => {
      const url = route.request().url();
      const cors = {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "*",
        "access-control-allow-methods": "GET, PATCH, POST, OPTIONS",
      };
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
      if (url.includes("/user_profiles")) {
        return route.fulfill({
          headers: cors,
          json: {
            id: actorId,
            display_name: "Operator Owner QA",
            role: "owner",
            primary_mode: "owner",
            active_roles: ["operator", "owner", "buyer"],
            onboarding_completed_at: "2026-12-01T00:00:00Z",
            terms_accepted_at: "2026-12-01T00:00:00Z",
            terms_version: CURRENT_TERMS_VERSION,
            adult_eligibility_status: "declared_adult",
          },
        });
      }
      return route.fulfill({ headers: cors, json: [] });
    });

    let shellAttempts = 0;
    let updateBody = null;
    await stubDashboardApis(page, {
      inventory: [
        {
          id: "prop-conflict-1",
          owner_id: actorId,
          title: "Harbor View Tower",
          location: "BGC, Taguig",
          space_category: "Commercial",
          price: 150000,
          slug: "harbor-view-tower",
          canonical_slug: "harbor-view-tower",
          pipeline_status: "approved",
          lifecycle_state: "live",
          updated_at: "2026-12-14T08:00:00.000Z",
          last_verified_date: "2026-12-01T00:00:00.000Z",
          details: { sqm: 200, price: 150000, completenessScore: 90 },
        },
      ],
      onUpdate: async (route) => {
        updateBody = route.request().postDataJSON();
        return route.fulfill({
          status: 409,
          json: {
            success: false,
            code: "OWNER_EDIT_CONFLICT",
            conflict: true,
            currentUpdatedAt: "2026-12-14T09:00:00.000Z",
            error: "Someone else updated this space while you were editing. Reload to review their changes before saving again.",
          },
        });
      },
    });

    await page.route("**/api/dashboard/building-shell**", async (route) => {
      shellAttempts += 1;
      if (shellAttempts === 1) {
        return route.fulfill({ status: 500, json: { error: "Could not check buildings right now." } });
      }
      return route.fulfill({
        status: 200,
        json: {
          ok: true,
          schemaPending: false,
          matches: [
            {
              id: "shell-1",
              title: "The Rise Makati",
              location: "Malugay St, Makati",
              spaceCategory: "Residential",
              isBuildingShell: true,
              claimed: false,
            },
          ],
        },
      });
    });

    await gotoAndSettle(page, "/dashboard?role=operator");
    const addUnitBtn = page.getByRole("button", { name: "Add Unit in Building" }).first();
    await expect(addUnitBtn).toBeVisible({ timeout: 15000 });
    await expect(page.locator("body")).not.toContainText(/Hollow Building Shell/i);
    await expectNoOverflow(page, "operator-empty");

    await addUnitBtn.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Add a Unit");
    await expect(dialog).toContainText("Find the Building First");
    await expect(dialog).not.toContainText(/Hollow Building Shell|Mother Building|Child Space/i);

    const searchInput = dialog.getByPlaceholder("e.g. The Rise Makati or SM City Marilao");
    await searchInput.fill("The Rise");
    await expect(dialog.getByRole("alert")).toContainText("Could not check buildings right now");
    await dialog.getByRole("button", { name: "Retry" }).click();
    await expect(dialog.getByRole("button", { name: "Add Unit Here" })).toBeVisible();
    await expectNoOverflow(page, "operator-shell-modal");

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(addUnitBtn).toBeFocused();

    // Verify Owner PropertyUpdateHub sends expectedUpdatedAt and surfaces conflict clearly.
    await gotoAndSettle(page, "/dashboard?role=owner");
    const finder = page.getByLabel("Find a listing or field");
    await expect(finder).toBeVisible({ timeout: 15000 });
    await finder.fill("Rent / Price");
    const saveBtn = page.getByRole("button", { name: "Save", exact: true }).first();
    await expect(saveBtn).toBeVisible();
    await saveBtn.click();
    await expect.poll(() => updateBody?.expectedUpdatedAt).toBe("2026-12-14T08:00:00.000Z");
    await expect(page.locator("body")).toContainText(/Someone else updated this space while you were editing/i);
    await expectNoOverflow(page, "owner-update-conflict");

    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("2. Account & Settings: simplified roles & display controls across desktop, 390px, and 320px", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const isMobile = /mobile/i.test(testInfo.project.name);
    await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1280, height: 900 });

    await signInWithSessionFixture(page, {
      id: "50000000-0000-4000-8000-000000000054",
      displayName: "Settings QA",
      role: "owner",
    });

    await page.route("**/rest/v1/**", async (route) => {
      const url = route.request().url();
      const cors = {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "*",
        "access-control-allow-methods": "GET, PATCH, POST, OPTIONS",
      };
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
      if (url.includes("/user_profiles")) {
        return route.fulfill({
          headers: cors,
          json: {
            id: "50000000-0000-4000-8000-000000000054",
            display_name: "Settings QA",
            role: "owner",
            primary_mode: "owner",
            active_roles: ["buyer", "owner"],
            onboarding_completed_at: "2026-12-01T00:00:00Z",
            terms_accepted_at: "2026-12-01T00:00:00Z",
            terms_version: CURRENT_TERMS_VERSION,
            adult_eligibility_status: "declared_adult",
          },
        });
      }
      return route.fulfill({ headers: cors, json: [] });
    });

    await stubDashboardApis(page);
    await gotoAndSettle(page, "/settings");
    await expectRealContent(page);

    await expect(page.getByText("Account details, active roles, and display preferences.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit details" }).first()).toBeVisible();
    await expect(page.locator("body")).not.toContainText(/Explore Branches|Calibrate Details|Visual Engine/i);

    const backLink = page.getByRole("link", { name: /Back to Dashboard/i });
    await expect(backLink).toHaveAttribute("href", "/dashboard");

    const toggleRolesBtn = page.getByRole("button", { name: /Show more roles/i });
    await expect(toggleRolesBtn).toBeVisible();
    await toggleRolesBtn.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: /Hide roles/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Activate Role/i }).first()).toBeVisible();

    const highContrastRadio = page.getByRole("radio", { name: /High Contrast/i });
    await highContrastRadio.focus();
    await page.keyboard.press(" ");
    await expect(highContrastRadio).toHaveAttribute("aria-checked", "true");
    await expect(page.locator("body")).toHaveClass(/high-contrast/);
    await expectNoOverflow(page, "settings-default");

    await page.setViewportSize({ width: 320, height: 680 });
    await expectNoOverflow(page, "settings-320px");

    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("3. Professionals & Signals: directory filters, return links, and Stratosphere guest gate", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const isMobile = /mobile/i.test(testInfo.project.name);
    await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1280, height: 900 });

    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/cms") {
        return route.fulfill({ status: 200, json: { properties: [], intel: [], brokers: [] } });
      }
      if (url.pathname === "/api/community/signals") {
        return route.fulfill({ status: 200, json: { ok: true, signals: [] } });
      }
      return route.fulfill({ status: 200, json: {} });
    });

    for (const path of ["/photographers", "/event-planners", "/researchers"]) {
      await gotoAndSettle(page, path);
      await expectRealContent(page);
      await expect(page.getByPlaceholder("Name, place, or specialty")).toBeVisible();
      await expectNoOverflow(page, `professionals-${path}`);
    }

    await gotoAndSettle(page, "/stratosphere");
    await expectRealContent(page);
    const postBtn = page.getByRole("button", { name: "Post a signal" }).first();
    await expect(postBtn).toBeVisible();
    await postBtn.click();

    const composerDialog = page.getByRole("dialog");
    await expect(composerDialog).toBeVisible();
    await expect(composerDialog).toContainText("Sign in to post a signal");
    await expectNoOverflow(page, "stratosphere-guest-composer");

    await page.keyboard.press("Escape");
    await expect(composerDialog).toBeHidden();
    await expect(postBtn).toBeFocused();

    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("4. Staff & Enterprise: /enterprise preview tabs, /admin guest boundary, and Enterprise console", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const isMobile = /mobile/i.test(testInfo.project.name);
    await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1280, height: 900 });

    await gotoAndSettle(page, "/enterprise");
    await expectRealContent(page);
    await expect(page.getByRole("heading", { level: 1, name: "Enterprise Console Preview" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Start Enterprise Intake/i })).toHaveCount(0);
    await page.getByRole("tab", { name: /Team & Access|Team/i }).first().click();
    await expect(page.locator("body")).toContainText(/Elena Santos|Leasing Director/i);
    await expectNoOverflow(page, "enterprise-preview");

    // Signed-out /admin redirects through onboarding without exposing admin queues
    await gotoAndSettle(page, "/admin");
    await expect(page).toHaveURL(/\/onboarding\?next=%2Fadmin/, { timeout: 15000 });
    await expectNoOverflow(page, "admin-boundary-redirect");

    // Local E2E Enterprise console preview check
    await signInAsMock(page, {
      ...MASTER_DEV_READONLY,
      role: "mc_enterprise",
      tags: ["mc_enterprise", "owner"],
      active_roles: ["mc_enterprise", "owner"],
      primaryMode: "mc_enterprise",
    });
    await stubDashboardApis(page);
    await gotoAndSettle(page, "/dashboard?role=mc_enterprise");
    await expect(page.getByRole("heading", { name: "Enterprise Dashboard" })).toBeVisible({ timeout: 15000 });
    await expect(page.locator("body")).toContainText(/Preview mode/i);
    await page.getByRole("button", { name: /^Team$/i }).first().click();
    await expectNoOverflow(page, "mc-enterprise-console");

    expect(errors, errors.join("\n")).toEqual([]);
  });
});
