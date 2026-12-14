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

test.describe("A-146 — CRM Import, Booking Modal & Onboarding Refinements", () => {
  test.beforeEach(async ({ baseURL }) => {
    test.skip(!["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname), "Local offline fixtures only");
  });

  test("1. CRM Lead Import: keyboard dropzone, plain copy, retained parsed batch on 503 failure, and retry success", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const isMobile = /mobile/i.test(testInfo.project.name);
    await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1280, height: 900 });

    const ownerId = "50000000-0000-4000-8000-000000000071";
    await signInWithSessionFixture(page, {
      id: ownerId,
      displayName: "CRM Import QA",
      role: "owner",
    });

    let postCount = 0;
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
          postCount += 1;
          if (postCount === 1) {
            return route.fulfill({ status: 503, json: { error: "Temporary database outage." } });
          }
          const payload = route.request().postDataJSON();
          const created = (payload?.contacts || []).map((c, idx) => ({
            id: `crm-contact-${idx + 1}`,
            full_name: c.fullName,
            email: c.email,
            phone: c.phone,
            company_name: c.companyName,
            contact_type: c.contactType,
            source: c.source,
            requirements: c.requirements,
            created_at: "2026-12-14T12:00:00.000Z",
          }));
          savedContacts.push(...created);
          return route.fulfill({ status: 200, json: { contacts: created, count: created.length, failed: [] } });
        }
        return route.fulfill({ status: 200, json: { contacts: savedContacts } });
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
    await expectNoOverflow(page, "crm-initial");

    // Open More -> Import leads
    await page.locator("summary", { hasText: "More" }).click();
    await page.getByRole("button", { name: /Import leads/i }).click();

    const dialog = page.getByRole("dialog", { name: /Import Pipeline Leads/i });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Lead Import", { exact: true })).toBeVisible();

    const dropzone = dialog.getByRole("button", { name: /Choose a CSV or vCard file to upload/i });
    await expect(dropzone).toHaveAttribute("tabindex", "0");

    // Switch to Paste Raw Text and parse 2 leads
    await dialog.getByRole("button", { name: /Paste Raw Text/i }).click();
    await dialog.locator("textarea").fill(
      "Name, Email, Phone, Property, Budget\n" +
      "Clara Reyes, clara@example.com, +639171112233, One Ayala Penthouse, 220000\n" +
      "Marco Santos, marco@example.com, +639174445566, BGC Corporate Center, 180000",
    );
    await dialog.getByRole("button", { name: /Parse Input/i }).click();

    await expect(dialog.getByText("Preview (First 3 Rows)")).toBeVisible();
    await expect(dialog.getByText("Clara Reyes")).toBeVisible();
    await expect(dialog.getByText("Marco Santos")).toBeVisible();

    // First submit returns 503 -> modal stays open, rows remain visible, alert is displayed
    await dialog.getByRole("button", { name: /Import 2 Leads/i }).click();
    await expect(dialog.getByRole("alert")).toContainText(/Temporary database outage/i);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Clara Reyes")).toBeVisible();
    await expectNoOverflow(page, "crm-import-error");

    // Retry succeeds -> modal closes and both leads appear in the pipeline
    await dialog.getByRole("button", { name: /Import 2 Leads/i }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("Clara Reyes")).toBeVisible();
    await expect(page.getByText("Marco Santos")).toBeVisible();
    await expectNoOverflow(page, "crm-after-import");
    expect(errors).toEqual([]);
  });

  test("2. Onboarding Step 2: 320px/390px header non-overlap, early 18+/name checks, and Enter submission", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const isMobile = /mobile/i.test(testInfo.project.name);

    const userId = "50000000-0000-4000-8000-000000000072";
    await signInWithSessionFixture(page, {
      id: userId,
      displayName: "A",
      role: "buyer",
    });

    // Override user_profiles to simulate incomplete onboarding (returns Step 2)
    await page.route("**/rest/v1/**", async (route) => {
      const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
      if (route.request().url().includes("/user_profiles")) {
        return route.fulfill({
          headers: cors,
          json: {
            id: userId,
            email: "onboarding@example.test",
            display_name: "A",
            primary_mode: null,
            role: null,
            active_roles: [],
            onboarding_completed_at: null,
            terms_version: null,
            adult_eligibility_status: "unknown",
          },
        });
      }
      return route.fulfill({ headers: cors, json: [] });
    });

    await page.setViewportSize(isMobile ? { width: 320, height: 640 } : { width: 1280, height: 900 });
    await gotoAndSettle(page, "/onboarding?next=/dashboard");

    await expect(page.getByRole("heading", { name: /Tell us who you are/i })).toBeVisible();
    await expectNoOverflow(page, isMobile ? "onboarding-320" : "onboarding-desktop");

    if (isMobile) {
      // Check header button does not overlap ScoutIT logo at 320px or 390px
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 844 });
        const [backBox, logoBox] = await Promise.all([
          page.getByRole("button", { name: /Use another account/i }).boundingBox(),
          page.getByRole("link", { name: /ScoutIT/i }).boundingBox(),
        ]);
        expect(backBox && logoBox).toBeTruthy();
        expect(backBox.x + backBox.width).toBeLessThanOrEqual(logoBox.x + 2);
        await expectNoOverflow(page, `onboarding-${width}`);
      }
    }

    const continueBtn = page.getByRole("button", { name: /Choose my role/i });
    const nameInput = page.getByLabel(/Full name/i);
    const dobInput = page.getByLabel(/Date of birth/i);

    // 1-char name shows inline alert and disables submit
    await expect(page.locator("form [role='alert']")).toContainText(/at least 2 characters/i);
    await expect(continueBtn).toBeDisabled();

    // Underage DOB shows inline 18+ error and keeps submit disabled
    await nameInput.fill("Andrea Lim");
    await dobInput.fill("2015-05-10");
    await expect(page.locator("form [role='alert']")).toContainText(/at least 18/i);
    await expect(continueBtn).toBeDisabled();

    // Valid adult DOB + Enter advances cleanly to Step 3 with plain-language specialist copy
    await dobInput.fill("1994-05-10");
    await expect(continueBtn).toBeEnabled();
    await dobInput.press("Enter");

    await expect(page.getByRole("heading", { name: /How will you start\?/i })).toBeVisible();
    await expect(page.getByText(/founding specialist network/i)).toBeVisible();
    await expectNoOverflow(page, "onboarding-step3");
    expect(errors).toEqual([]);
  });

  test("3. BookingModal: failed slot submit shows focused inline error alert and preserves modal for retry", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const isMobile = /mobile/i.test(testInfo.project.name);
    await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1280, height: 900 });

    const buyerId = "50000000-0000-4000-8000-000000000073";
    const dealId = "77777777-7777-4777-8777-000000000001";
    await signInWithSessionFixture(page, {
      id: buyerId,
      displayName: "Buyer Booking QA",
      role: "buyer",
    });

    const tomorrow = new Date(Date.now() + 2 * 86400_000);
    const yyyy = tomorrow.getUTCFullYear();
    const mm = String(tomorrow.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(tomorrow.getUTCDate()).padStart(2, "0");
    const slot1Start = `${yyyy}-${mm}-${dd}T06:00:00.000Z`;
    const slot1End = `${yyyy}-${mm}-${dd}T07:00:00.000Z`;
    const slot2Start = `${yyyy}-${mm}-${dd}T08:00:00.000Z`;
    const slot2End = `${yyyy}-${mm}-${dd}T09:00:00.000Z`;

    let postAttempt = 0;
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/deals") {
        return route.fulfill({
          status: 200,
          json: {
            deals: [
              {
                id: dealId,
                status: "connected",
                property_id: "88888888-8888-4888-8888-000000000001",
                property_title: "Ayala Tower Penthouse",
                other_party: "Host Advisor",
                last_message: "Let us pick a viewing slot.",
                myRole: "buyer",
                handshakeState: "linked",
                contactRevealed: true,
                created_at: "2026-12-14T10:00:00.000Z",
              },
            ],
          },
        });
      }
      if (url.pathname === `/api/deals/${dealId}/messages`) {
        if (route.request().method() === "POST") {
          return route.fulfill({
            status: 200,
            json: {
              message: {
                id: "msg-sys-1",
                sender_id: buyerId,
                content: "Viewing requested",
                created_at: "2026-12-14T12:05:00.000Z",
              },
            },
          });
        }
        return route.fulfill({ status: 200, json: { messages: [] } });
      }
      if (url.pathname === "/api/viewing-appointments") {
        if (route.request().method() === "POST") {
          postAttempt += 1;
          if (postAttempt === 1) {
            return route.fulfill({ status: 409, json: { error: "That time was just taken." } });
          }
          return route.fulfill({
            status: 200,
            json: {
              appointment: {
                id: "appt-1",
                dealId,
                status: "requested",
                scheduledAt: slot2Start,
                durationMinutes: 60,
                updatedAt: "2026-12-14T12:05:00.000Z",
              },
              calendarSync: "skipped",
            },
          });
        }
        return route.fulfill({ status: 200, json: { appointments: [] } });
      }
      if (url.pathname === `/api/deals/${dealId}/slots`) {
        return route.fulfill({
          status: 200,
          json: {
            timezone: "Asia/Manila",
            slots: [
              { startsAt: slot1Start, endsAt: slot1End },
              { startsAt: slot2Start, endsAt: slot2End },
            ],
          },
        });
      }
      if (url.pathname === "/api/wallet") {
        return route.fulfill({ status: 200, json: { balance: 10, tier: "solar", unlimited: false } });
      }
      if (url.pathname === "/api/notifications") {
        return route.fulfill({ status: 200, json: { notifications: [] } });
      }
      if (url.pathname === "/api/cms") {
        return route.fulfill({ status: 200, json: { properties: [], intel: [], brokers: [] } });
      }
      return route.fulfill({ status: 200, json: {} });
    });

    await gotoAndSettle(page, `/dashboard/inbox?role=buyer&dealId=${dealId}`);
    const viewingBtn = page.getByRole("button", { name: "Request live viewing" });
    await expect(viewingBtn).toBeVisible();
    await viewingBtn.click();

    const dialog = page.getByRole("dialog", { name: /Schedule with Host Advisor/i });
    await expect(dialog).toBeVisible();

    const daySelect = dialog.locator("#viewing-date");
    await expect(daySelect).toBeVisible();
    const firstDayValue = await daySelect.locator("option").nth(1).getAttribute("value");
    await daySelect.selectOption(firstDayValue);

    const timeButtons = dialog.locator('button[aria-pressed]');
    await expect(timeButtons).toHaveCount(2);
    await timeButtons.first().click();

    await dialog.getByRole("button", { name: /Request live viewing/i }).click();

    // Expect inline role=alert error inside modal without closing it
    const inlineAlert = dialog.getByRole("alert");
    await expect(inlineAlert).toContainText("That time was just taken.");
    await expect(dialog).toBeVisible();
    await expectNoOverflow(page, "booking-modal-error");

    // Pick second slot and submit cleanly
    await timeButtons.nth(1).click();
    await dialog.getByRole("button", { name: /Request live viewing/i }).click();
    await expect(dialog).toBeHidden();
    await expectNoOverflow(page, "inbox-after-booking");
    expect(errors).toEqual([]);
  });
});
