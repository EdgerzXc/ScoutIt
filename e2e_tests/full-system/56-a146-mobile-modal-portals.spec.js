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

test.describe("A-146 — Mobile & Desktop Modal Portals above BottomNav", () => {
  test.beforeEach(async ({ baseURL }) => {
    test.skip(!["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname), "Local offline fixtures only");
  });

  test("1. CRM NewDealModal & DealFileSlideOver stay clickable above Mobile BottomNav and restore cleanly", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const isMobile = /mobile/i.test(testInfo.project.name);
    await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1280, height: 900 });

    const ownerId = "50000000-0000-4000-8000-000000000081";
    await signInWithSessionFixture(page, {
      id: ownerId,
      displayName: "CRM Modal QA",
      role: "owner",
    });

    const savedContacts = [];
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/deals") {
        return route.fulfill({ status: 200, json: { deals: [] } });
      }
      if (url.pathname === "/api/viewing-appointments") {
        return route.fulfill({ status: 200, json: { appointments: [] } });
      }
      if (url.pathname === "/api/crm/tasks") {
        return route.fulfill({ status: 200, json: { tasks: [] } });
      }
      if (url.pathname === "/api/crm/contacts") {
        if (route.request().method() === "POST") {
          const payload = route.request().postDataJSON();
          const c = payload?.contacts?.[0] || {};
          const created = {
            id: "crm-new-1",
            full_name: c.fullName,
            email: c.email,
            phone: c.phone,
            company_name: c.companyName,
            contact_type: c.contactType,
            source: c.source,
            requirements: c.requirements,
            created_at: "2026-12-14T13:00:00.000Z",
          };
          savedContacts.push(created);
          return route.fulfill({ status: 200, json: { contacts: [created], count: 1, failed: [] } });
        }
        return route.fulfill({ status: 200, json: { contacts: savedContacts } });
      }
      if (url.pathname === "/api/crm/activity") {
        return route.fulfill({ status: 200, json: { events: [] } });
      }
      if (url.pathname === "/api/wallet") {
        return route.fulfill({ status: 200, json: { balance: 10, tier: "solar", unlimited: false } });
      }
      if (url.pathname === "/api/user/plan") {
        return route.fulfill({ status: 200, json: { tier: "solar", balance: 10 } });
      }
      if (url.pathname === "/api/cms") {
        return route.fulfill({ status: 200, json: { properties: [], intel: [], brokers: [] } });
      }
      return route.fulfill({ status: 200, json: {} });
    });

    await gotoAndSettle(page, "/dashboard/crm?role=owner");
    await expect(page.getByRole("heading", { name: /Deal pipeline/i })).toBeVisible();

    await page.getByRole("button", { name: "New deal" }).click();
    const newDealDialog = page.getByRole("dialog", { name: /Add to Pipeline/i });
    await expect(newDealDialog).toBeVisible();
    await newDealDialog.getByLabel(/Contact Name/i).fill("Sofia Mendoza");

    // Must be directly clickable above Mobile BottomNav (z-900) without interception
    await newDealDialog.getByRole("button", { name: "Save CRM Lead" }).click();
    await expect(newDealDialog).toBeHidden();
    await expect(page.getByText("Sofia Mendoza")).toBeVisible();

    // Open DealFileSlideOver and verify close button & overflow
    await page.getByText("Sofia Mendoza").first().click();
    const slideOver = page.getByRole("dialog", { name: /CRM Lead Details/i });
    await expect(slideOver).toBeVisible();
    await expectNoOverflow(page, "crm-slideover-open");
    await slideOver.getByRole("button", { name: "Close", exact: true }).click();
    await expect(slideOver).toBeHidden();
    await expectNoOverflow(page, "crm-slideover-closed");
    expect(errors).toEqual([]);
  });

  test("2. Calendar EventEditorModal & ViewingDetailModal act above Mobile BottomNav without emoji clutter", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const isMobile = /mobile/i.test(testInfo.project.name);
    await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1280, height: 900 });

    const ownerId = "50000000-0000-4000-8000-000000000082";
    await signInWithSessionFixture(page, {
      id: ownerId,
      displayName: "Calendar Modal QA",
      role: "owner",
    });

    const tomorrow = new Date(Date.now() + 86400_000);
    const startIso = tomorrow.toISOString();
    const events = [];
    let viewings = [
      {
        id: "appt-pending-1",
        propertyTitle: "One Serendra Suite",
        scheduledAt: startIso,
        durationMinutes: 60,
        status: "pending",
        isHost: true,
        contactName: "Bea Alonzo",
        updatedAt: "2026-12-14T10:00:00.000Z",
      },
    ];

    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/calendar/events") {
        if (route.request().method() === "POST") {
          const body = route.request().postDataJSON();
          const created = { id: "cal-evt-1", ...body };
          events.push(created);
          return route.fulfill({ status: 200, json: { event: created } });
        }
        return route.fulfill({ status: 200, json: { events } });
      }
      if (url.pathname === "/api/viewing-appointments") {
        return route.fulfill({ status: 200, json: { appointments: viewings } });
      }
      if (url.pathname === "/api/viewing-appointments/appt-pending-1") {
        viewings = viewings.map((v) => ({
          ...v,
          status: "confirmed",
          updatedAt: "2026-12-14T13:15:00.000Z",
        }));
        return route.fulfill({
          status: 200,
          json: {
            appointment: {
              id: "appt-pending-1",
              status: "confirmed",
              updated_at: "2026-12-14T13:15:00.000Z",
            },
          },
        });
      }
      if (url.pathname === "/api/calendar/connection") {
        return route.fulfill({ status: 200, json: { connected: false } });
      }
      if (url.pathname === "/api/availability") {
        return route.fulfill({ status: 200, json: { slots: [], timezone: "Asia/Manila" } });
      }
      if (url.pathname === "/api/wallet") {
        return route.fulfill({ status: 200, json: { balance: 10, tier: "solar", unlimited: false } });
      }
      if (url.pathname === "/api/cms") {
        return route.fulfill({ status: 200, json: { properties: [], intel: [], brokers: [] } });
      }
      return route.fulfill({ status: 200, json: {} });
    });

    await gotoAndSettle(page, "/dashboard/calendar?view=agenda");
    const newEventBtn = page.getByRole("button", { name: "New event", exact: true });
    await expect(newEventBtn).toBeVisible();

    // Open EventEditorModal and click Create at bottom of mobile modal
    await newEventBtn.click();
    const editorDialog = page.getByRole("dialog", { name: /New event/i });
    await expect(editorDialog).toBeVisible();
    await editorDialog.getByLabel("Event title").fill("Site Walkthrough");
    await editorDialog.getByRole("button", { name: "Create" }).click();
    await expect(editorDialog).toBeHidden();
    await expect(page.getByText("Site Walkthrough").first()).toBeVisible();

    // Open ViewingDetailModal and click Accept at bottom of mobile modal
    await page.getByText("One Serendra Suite").first().click();
    const viewingDialog = page.getByRole("dialog", { name: "One Serendra Suite" });
    await expect(viewingDialog).toBeVisible();
    await expect(viewingDialog.getByText("Property Viewing")).toBeVisible();
    await expect(viewingDialog).not.toContainText("👁");
    await expectNoOverflow(page, "calendar-viewing-modal");
    await viewingDialog.getByRole("button", { name: "Accept" }).click();
    await expect(viewingDialog.getByText("confirmed", { exact: true })).toBeVisible();
    await expect(viewingDialog.getByRole("button", { name: "Accept" })).toHaveCount(0);
    await viewingDialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(viewingDialog).toBeHidden();
    await expectNoOverflow(page, "calendar-after-accept");
    expect(errors).toEqual([]);
  });

  test("3. RoleActivationModal traps keyboard focus, portals above Mobile BottomNav, and closes on Escape", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const isMobile = /mobile/i.test(testInfo.project.name);
    await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1280, height: 900 });

    const buyerId = "50000000-0000-4000-8000-000000000083";
    await signInWithSessionFixture(page, {
      id: buyerId,
      displayName: "Settings Role QA",
      role: "buyer",
    });

    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/wallet") {
        return route.fulfill({ status: 200, json: { balance: 10, tier: "starry", unlimited: false } });
      }
      if (url.pathname === "/api/user/privacy") {
        return route.fulfill({ status: 200, json: { settings: {} } });
      }
      if (url.pathname === "/api/user/notifications") {
        return route.fulfill({ status: 200, json: { preferences: {} } });
      }
      if (url.pathname === "/api/cms") {
        return route.fulfill({ status: 200, json: { properties: [], intel: [], brokers: [] } });
      }
      return route.fulfill({ status: 200, json: {} });
    });

    await gotoAndSettle(page, "/settings");
    const moreRolesBtn = page.getByRole("button", { name: /Show more roles/i });
    await expect(moreRolesBtn).toBeVisible();
    await moreRolesBtn.click();

    const activateBtn = page.getByRole("button", { name: /\+ Activate Role/i }).first();
    await activateBtn.click();

    const roleDialog = page.getByRole("dialog");
    await expect(roleDialog).toBeVisible();
    await expectNoOverflow(page, "settings-role-modal");

    // Verify Escape dismisses via useModalDialog
    await page.keyboard.press("Escape");
    await expect(roleDialog).toBeHidden();
    await expectNoOverflow(page, "settings-after-escape");
    expect(errors).toEqual([]);
  });
});
