import { test, expect } from "@playwright/test";
import {
  signInAsMock,
  signInWithSessionFixture,
  trackErrors,
  expectRealContent,
  gotoAndSettle,
  MASTER_DEV_READONLY,
} from "./helpers";

async function saveShot(page, name) {
  await page.screenshot({ path: test.info().outputPath(name), scale: "css", animations: "disabled", style: "nextjs-portal { visibility: hidden !important; }" });
}

async function checkMobileWorkspace(page, action) {
  const header = page.locator("[data-workspace-header]");
  const role = header.getByRole("button", { name: /^Active lens:/ });
  const primary = page.getByRole("button", { name: action, exact: true }).first();
  const initial = page.viewportSize();
  for (const width of [initial.width, 320]) {
    await page.setViewportSize({ width, height: initial.height });
    const textFits = await role.evaluate(button => {
      const label = [...button.querySelectorAll("span")].find(span => span.textContent.trim());
      return label && label.scrollWidth <= label.clientWidth + 1;
    });
    expect.soft(textFits, action + " role at " + width).toBe(true);
    const [bar, shortcut] = await Promise.all([header.boundingBox(), primary.boundingBox()]);
    expect.soft(shortcut.y + shortcut.height, action + " stays outside scrolling content").toBeLessThanOrEqual(bar.y + bar.height + 1);
    await expectNoOverflow(page, action + " header");
    expect.soft(await page.locator("#workspace-deck-content").evaluate(el => el.inert || el.hidden || getComputedStyle(el).display === "none"), "collapsed tools stay out of keyboard navigation").toBe(true);
  }
  await page.setViewportSize(initial);
  const drawer = header.getByRole("button", { name: "Workspace tools" });
  await drawer.click({ timeout: 5000 });
  await expect(header.getByRole("link", { name: /Inbox/ })).toBeVisible();
  await header.getByRole("button", { name: "Hide tools" }).click({ timeout: 5000 });
  await expect(drawer).toHaveAttribute("aria-expanded", "false");
}

async function expectNoOverflow(page, label) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    scrollWidth,
    `${label}: horizontal overflow (${scrollWidth}px > ${clientWidth}px)`
  ).toBeLessThanOrEqual(clientWidth + 1);
}

const OWNER_LISTINGS_FIXTURE = [
  {
    id: "prop-e2e-1",
    owner_id: "master-dev",
    title: "BGC Corporate Penthouse",
    location: "Bonifacio Global City, Taguig",
    space_category: "Commercial",
    price: 450000,
    slug: "bgc-corporate-penthouse",
    canonical_slug: "bgc-corporate-penthouse",
    pipeline_status: "approved",
    lifecycle_state: "live",
    last_verified_date: "2026-12-01T00:00:00Z",
    details: { sqm: 320, completenessScore: 92 },
  },
  {
    id: "prop-e2e-2",
    owner_id: "master-dev",
    title: "Makati Private Draft Suite",
    location: "Ayala Avenue, Makati",
    space_category: "Commercial",
    price: 180000,
    slug: "",
    pipeline_status: "pending",
    lifecycle_state: "draft",
    details: { sqm: 120 },
  },
];

const PUBLIC_CATALOG_FIXTURE = [
  {
    id: "recCatalog1",
    slug: "bgc-corporate-penthouse",
    title: "BGC Corporate Penthouse",
    location: "Bonifacio Global City, Taguig",
    city: "Taguig",
    category: "Commercial",
    price: "Php 450,000/mo",
    sqm: 320,
    image: "",
  },
  {
    id: "recCatalog2",
    slug: "ortigas-executive-floor",
    title: "Ortigas Executive Floor",
    location: "Ortigas Center, Pasig",
    city: "Pasig",
    category: "Commercial",
    price: "Php 280,000/mo",
    sqm: 210,
    image: "",
  },
];

const INTEL_FIXTURE = [
  {
    id: "recIntel1",
    slug: "bgc-grade-a-yields-2026",
    title: "BGC Grade-A Office Yields Hold Firm",
    category: "Commercial",
    city: "Taguig",
    intelType: "Market Signal",
    excerpt: "Occupancy remains resilient across core Bonifacio Global City towers.",
    date: "2026-12-01",
  },
  {
    id: "recIntel2",
    slug: "makati-cbd-retrofit-wave",
    title: "Makati CBD Retrofit Wave Accelerates",
    category: "Commercial",
    city: "Makati",
    intelType: "Development",
    excerpt: "Boutique floor plates lead leasing velocity along Ayala.",
    date: "2026-11-28",
  },
];

async function stubCommonDashboardApis(page, overrides = {}) {
  const granted = 8;
  const purchased = overrides.purchased ?? 4;
  const balance = granted + purchased;
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    if (pathname === "/api/cms") {
      return route.fulfill({
        status: 200,
        json: {
          properties: PUBLIC_CATALOG_FIXTURE,
          intel: INTEL_FIXTURE,
          brokers: [],
          homepage: null,
          source: "e2e_fixture",
        },
      });
    }
    if (pathname === "/api/dashboard/inventory") {
      return route.fulfill({
        status: 200,
        json: { properties: overrides.inventory ?? OWNER_LISTINGS_FIXTURE, unitStats: {} },
      });
    }
    if (pathname === "/api/wallet") {
      return route.fulfill({
        status: 200,
        json: {
          balance,
          granted,
          purchased,
          reward: 0,
          role: url.searchParams.get("role") || "owner",
          tier: "solar",
        },
      });
    }
    if (pathname === "/api/user/plan") {
      return route.fulfill({ status: 200, json: { tier: "solar", balance } });
    }
    if (pathname === "/api/notifications") {
      return route.fulfill({ status: 200, json: { notifications: [] } });
    }
    if (pathname === "/api/dashboard/attention") {
      return route.fulfill({ status: 200, json: { items: [] } });
    }
    if (pathname === "/api/deals") {
      return route.fulfill({ status: 200, json: { deals: overrides.deals ?? [] } });
    }
    if (pathname === "/api/viewing-appointments") {
      return route.fulfill({ status: 200, json: { appointments: overrides.appointments ?? [] } });
    }
    if (pathname === "/api/crm/contacts") {
      return route.fulfill({ status: 200, json: { contacts: overrides.contacts ?? [] } });
    }
    if (pathname === "/api/crm/tasks") {
      return route.fulfill({ status: 200, json: { tasks: overrides.tasks ?? [] } });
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

test.describe("Batch E — Dashboard Hardening, Role UX & Public QA", () => {
  test.beforeEach(async ({ baseURL }) => {
    test.skip(!["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname), "Synthetic accounts and contact checks run locally");
  });
  test("Inbox separates outgoing pitches and invitations from incoming requests", async ({ page }) => {
    await signInAsMock(page, MASTER_DEV_READONLY);
    const deals = [
      ["sent-pitch", "pending", "broker", "Owner"],
      ["sent-invite", "invited", "owner", "Broker"],
      ["received-invite", "invited", "broker", "Owner"],
      ["received-pitch", "pending", "owner", "Broker"],
      ["routed", "pending", "broker", "Buyer"],
      ["sent-inquiry", "pending", "buyer", "Owner"],
    ].map(([id, status, myRole, otherPartyRole]) => ({
      id, propertyTitle: id, status, myRole, otherPartyRole, otherParty: otherPartyRole,
    }));
    await stubCommonDashboardApis(page, { deals });
    const writes = [];
    await page.route("**/api/dashboard/deals/update", route => {
      writes.push(route.request().postDataJSON());
      return route.fulfill({ json: { success: true } });
    });
    const open = id => gotoAndSettle(page, "/dashboard/inbox?dealId=" + id);
    const answer = page.getByRole("button", { name: "Accept request" });
    const decline = page.getByRole("button", { name: /^decline$/i });
    const withdraw = page.getByRole("button", { name: /^withdraw/i });
    await open("sent-invite");
    await expect(page.getByText(/You invited this broker/)).toBeVisible();
    await expect(answer).toHaveCount(0);
    await expect(decline).toHaveCount(0);
    await expect(withdraw).toHaveCount(0);
    for (const id of ["received-invite", "received-pitch", "routed"]) {
      await open(id);
      await expect(answer).toBeEnabled();
      await expect(decline).toBeEnabled();
      await expect(withdraw).toHaveCount(0);
    }
    await open("sent-inquiry");
    await expect(page.getByRole("button", { name: "Withdraw request" })).toBeVisible();
    await open("sent-pitch");
    await expect(page.getByRole("button", { name: "Withdraw pitch" })).toBeEnabled();
    await expect(answer).toHaveCount(0);
    await expect(decline).toHaveCount(0);
    await withdraw.click();
    await expect(page).not.toHaveURL(/dealId=/);
    expect(writes).toEqual([expect.objectContaining({ dealId: "sent-pitch", newStatus: "withdrawn" })]);
  });

  test("a stale broker preference cannot open CRM for a buyer", async ({ page }) => {
    await signInAsMock(page, { ...MASTER_DEV_READONLY, role: "buyer", active_roles: ["buyer"], primaryMode: "broker" });
    await stubCommonDashboardApis(page);
    await gotoAndSettle(page, "/dashboard/crm?role=broker");
    await expect(page.getByRole("heading", { name: "Pipeline Workspace Unavailable" })).toBeVisible();
    await expect(page.getByRole("button", { name: "New deal" })).toHaveCount(0);
  });

  test("CRM Kanban viewing match, stage moves, SlideOver integrity, NewDealModal & imported lead CRUD", async ({
    page,
    isMobile,
  }) => {
    const errors = trackErrors(page);
    await signInAsMock(page, MASTER_DEV_READONLY);

    const dealRow = {
      id: "deal-qa-1",
      propertyId: "prop-e2e-1",
      propertySlug: "bgc-corporate-penthouse",
      propertyTitle: "BGC Corporate Penthouse",
      propertyPrice: 450000,
      status: "connected",
      myRole: "owner",
      otherParty: "Elena Advisor",
      otherPartyRole: "Broker",
      identityRevealed: true,
      lastMessage: "Ready to inspect suite 42B.",
      createdAt: "2026-12-01T10:00:00Z",
    };
    const contactRow = {
      id: "11111111-1111-4111-8111-111111111111",
      owner_user_id: "master-dev",
      full_name: "Carlos Lead",
      email: "carlos@example.test",
      phone: "+639171234567",
      company_name: "Metro Holdings",
      contact_type: "prospective_tenant",
      source: "csv_import",
      requirements: {
        propertyTitle: "Ortigas Lead Suite",
        stage: "pending",
        notes: "Needs 300 sqm",
        budget: 350000,
      },
      created_at: "2026-12-02T10:00:00Z",
    };
    const appointments = [
      {
        id: "appt-qa-1",
        dealId: "deal-qa-1",
        propertyId: "prop-e2e-1",
        propertyTitle: "BGC Corporate Penthouse",
        scheduledAt: new Date(Date.now() + 864e5).toISOString(),
        status: "confirmed",
      },
    ];

    let patchDealPayload = null;
    let patchContactPayload = null;
    let deletedContactId = null;

    await stubCommonDashboardApis(page, {
      deals: [dealRow],
      contacts: [contactRow],
      appointments,
    });

    await page.route("**/api/deals/deal-qa-1", async (route) => {
      if (route.request().method() === "PATCH") {
        patchDealPayload = JSON.parse(route.request().postData() || "{}");
        return route.fulfill({
          status: 200,
          json: { deal: { ...dealRow, status: patchDealPayload.status } },
        });
      }
      return route.fulfill({ status: 200, json: {} });
    });

    await page.route("**/api/crm/contacts", async (route) => {
      if (route.request().method() === "POST") {
        const rawBody = JSON.parse(route.request().postData() || "{}");
        const body = rawBody.contacts?.[0] || rawBody;
        const req = body.requirements || {};
        return route.fulfill({
          status: 200,
          json: {
            success: true,
            count: 1,
            created: 1,
            updated: 0,
            skipped: 0,
            failed: [],
            contacts: [
              {
                id: "22222222-2222-4222-8222-222222222222",
                owner_user_id: "master-dev",
                full_name: body.fullName,
                email: body.email || null,
                phone: body.phone || null,
                company_name: body.companyName || null,
                contact_type: body.contactType || "prospective_tenant",
                source: "manual_entry",
                requirements: {
                  propertyId: req.propertyId || body.propertyId || null,
                  propertySlug: req.propertySlug || body.propertySlug || null,
                  propertyTitle: req.propertyTitle || body.propertyTitle || "General Inquiry",
                  stage: req.stage || body.stage || "connected",
                  notes: req.notes || body.notes || "",
                  budget: req.budget || body.budget || null,
                },
                created_at: new Date().toISOString(),
              },
            ],
          },
        });
      }
      return route.fulfill({ status: 200, json: { contacts: [contactRow] } });
    });

    await page.route("**/api/crm/contacts/*", async (route) => {
      const method = route.request().method();
      const id = route.request().url().split("/").pop();
      if (method === "PATCH") {
        patchContactPayload = JSON.parse(route.request().postData() || "{}");
        return route.fulfill({
          status: 200,
          json: {
            contact: {
              ...contactRow,
              full_name: patchContactPayload.fullName || contactRow.full_name,
              requirements: {
                ...contactRow.requirements,
                stage: patchContactPayload.stage || contactRow.requirements.stage,
                notes: patchContactPayload.notes ?? contactRow.requirements.notes,
              },
            },
          },
        });
      }
      if (method === "DELETE") {
        deletedContactId = id;
        return route.fulfill({ status: 200, json: { success: true, id } });
      }
      return route.fulfill({ status: 200, json: {} });
    });

    if (!isMobile) await page.setViewportSize({ width: 1440, height: 900 });
    await gotoAndSettle(page, "/dashboard/crm");
    await expectRealContent(page);

    // Viewing appointment `dealId` promotes deal into Tour / Viewing with accurate badge
    await expect(page.getByText("Viewing Confirmed")).toBeVisible({ timeout: 15000 });
    await expectNoOverflow(page, "crm-initial");

    await saveShot(page, isMobile ? "crm-mobile-390.png" : "crm-desktop-1440.png");

    // Touch-friendly Move stage select works cleanly without 400/409
    const moveSelect = page.getByLabel("Move stage for BGC Corporate Penthouse").first();
    await moveSelect.selectOption("accepted");
    await expect.poll(() => patchDealPayload?.status).toBe("accepted");

    // SlideOver shows role-aware labels, working View listing details + Open in Inbox, unmasked name
    await page.getByText("BGC Corporate Penthouse").first().click();
    const slideOver = page.getByRole("dialog");
    await expect(slideOver).toBeVisible();
    await expect(slideOver).toContainText("Elena Advisor");
    await expect(slideOver).not.toContainText("(connected)");
    await expect(slideOver.getByRole("link", { name: /View listing details/i })).toHaveAttribute(
      "href",
      "/property/bgc-corporate-penthouse"
    );
    await expect(slideOver.getByRole("link", { name: /Open in Inbox/i })).toHaveAttribute(
      "href",
      "/dashboard/inbox?dealId=deal-qa-1"
    );
    await page.keyboard.press("Escape");
    await expect(slideOver).toBeHidden();

    // NewDealModal has zero raw UUID inputs and creates manual CRM lead
    await page.getByRole("button", { name: /New deal/i }).click();
    const modal = page.getByRole("dialog");
    await expect(modal).toBeVisible();
    await expect(modal).not.toContainText(/recXXXXX|User UUID/i);
    await modal.getByLabel(/Contact Name/i).fill("Maya Santos");
    await modal.getByLabel(/Email/i).fill("maya@example.test");
    await modal.getByRole("button", { name: /Save CRM Lead/i }).click();
    await expect(page.getByText("Maya Santos")).toBeVisible();

    // Imported contact card is clickable, editable, and deletable
    await page.getByText("Carlos Lead").first().click();
    const leadDialog = page.getByRole("dialog");
    await expect(leadDialog).toBeVisible();
    await leadDialog.getByLabel(/^Notes/i).fill("Updated 400 sqm requirement");
    await leadDialog.getByRole("button", { name: /Save Changes/i }).click();
    await expect.poll(() => patchContactPayload?.notes).toBe("Updated 400 sqm requirement");

    await leadDialog.getByRole("button", { name: /^Remove$/i }).click();
    await leadDialog.getByRole("button", { name: /Confirm Remove/i }).click();
    await expect.poll(() => deletedContactId).toBe("11111111-1111-4111-8111-111111111111");

    if (isMobile) {
      await page.setViewportSize({ width: 320, height: 568 });
      await expectNoOverflow(page, "crm-320");
    }

    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("2-role All Workspaces unlock, Unified error/retry, Connects parity & Open Gate recovery", async ({
    page,
    isMobile,
  }) => {
    const errors = trackErrors(page);
    const twoRoleUser = {
      id: "master-dev",
      name: "Two Role User",
      role: "owner",
      tags: ["buyer", "owner"],
      active_roles: ["buyer", "owner"],
      primaryMode: "owner",
    };
    await signInAsMock(page, twoRoleUser);

    let failDeals = true;
    await stubCommonDashboardApis(page, { purchased: 6 });
    await page.route("**/api/deals", async (route) => {
      if (failDeals) {
        return route.fulfill({ status: 503, json: { error: "Deals read failed" } });
      }
      return route.fulfill({
        status: 200,
        json: {
          deals: [
            {
              id: "deal-u-1",
              propertyTitle: "BGC Corporate Penthouse",
              status: "pending",
              myRole: "owner",
              otherParty: "Seeker",
            },
          ],
        },
      });
    });

    if (!isMobile) await page.setViewportSize({ width: 1440, height: 900 });
    await gotoAndSettle(page, "/dashboard?role=all");
    await expectRealContent(page);

    // 2-role user reaches Unified All Workspaces, sees error + Retry (never false (0)), and only held cards
    await expect(page.getByRole("heading", { name: "All workspaces" })).toBeVisible({ timeout: 15000 });
    const alert = page.getByRole("alert").filter({ hasText: /Could not load your unified deal feed/i });
    await expect(alert).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Inquiries, pitches & bookings (0)");
    await expect(page.getByRole("button", { name: /Owner Inventory/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Seeker Board/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Broker Pipeline/i })).toHaveCount(0);

    await expect(page.getByText("6 universal · 8 monthly", { exact: true })).toBeVisible();
    await saveShot(page, isMobile ? "unified-mobile-390.png" : "unified-desktop-1440.png");

    failDeals = false;
    await alert.getByRole("button", { name: /Retry/i }).click();
    await expect(page.getByText("BGC Corporate Penthouse")).toBeVisible({ timeout: 10000 });

    // Connects pill matches ConnectsBreakdown modal total
    const connectsBtn = page.getByRole("button", { name: /View Connects Breakdown/i });
    await expect(connectsBtn).toContainText("14");
    await connectsBtn.click();
    await expect(page.getByRole("dialog")).toContainText("14");
    await page.keyboard.press("Escape");

    // Open Gate error/retry and WorkspaceCommandBar active prop fix
    let failGate = true;
    await page.route("**/api/dashboard/open-gate**", async (route) => {
      if (failGate) {
        return route.fulfill({ status: 503, json: { error: "Gate unavailable" } });
      }
      return route.fulfill({
        status: 200,
        json: { role: "owner", eligible: true, granted: false, listings: [] },
      });
    });

    await gotoAndSettle(page, "/dashboard/open-gate");
    await expect(page.getByRole("heading", { name: "Open Gate" })).toBeVisible({ timeout: 15000 });
    await expect(
      page.getByRole("navigation", { name: "Deal workspace" }).getByRole("link", { name: "Workspace" })
    ).not.toHaveAttribute("aria-current", "page");
    await expectNoOverflow(page, "open-gate");
    if (isMobile) await saveShot(page, "open-gate-mobile-390.png");

    failGate = false;
    await page.getByRole("button", { name: /Retry/i }).first().click();
    await expect(page.getByRole("region", { name: "Open Gate eligibility" })).toContainText("Active");

    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("Owner tools menu, Broker uncrushed feed & QR/credentials, Buyer shortlist & Inbox search/lens", async ({
    page,
    isMobile,
  }) => {
    const errors = trackErrors(page);
    await signInAsMock(page, {
      ...MASTER_DEV_READONLY,
      is_profile_public: true,
      prc_license: "0019988",
      dhsud_number: "DHSUD-123",
    });

    const multiLensDeals = [
      {
        id: "deal-o-1",
        property_title: "BGC Corporate Penthouse",
        propertyTitle: "BGC Corporate Penthouse",
        other_party: "Anna Seeker",
        otherParty: "Anna Seeker",
        status: "accepted",
        myRole: "owner",
        last_message: "Checking parking availability.",
        lastMessage: "Checking parking availability.",
        unreadCount: 1,
      },
      {
        id: "deal-b-1",
        property_title: "Ortigas Executive Floor",
        propertyTitle: "Ortigas Executive Floor",
        other_party: "Liam Landlord",
        otherParty: "Liam Landlord",
        status: "accepted",
        myRole: "broker",
        last_message: "Mandate terms attached.",
        lastMessage: "Mandate terms attached.",
        unreadCount: 0,
      },
    ];

    await stubCommonDashboardApis(page, {
      inventory: [OWNER_LISTINGS_FIXTURE[0]],
      deals: multiLensDeals,
    });
    await page.route("**/api/deals/deal-o-1/messages*", route => route.fulfill({
      json: route.request().method() === "GET" ? { messages: [{
        id: "parking", sender_role: "buyer", body: "Checking parking availability.", created_at: "2026-12-13T02:30:00Z",
      }] } : { success: true },
    }));

    // Owner Dossier Property Tools menu
    if (!isMobile) await page.setViewportSize({ width: 1440, height: 900 });
    await gotoAndSettle(page, "/dashboard?role=owner");
    await expect(page.getByRole("button", { name: /Property Tools/i })).toBeVisible({ timeout: 15000 });
    await saveShot(page, isMobile ? "owner-mobile-390.png" : "owner-desktop-1440.png");
    if (isMobile) await checkMobileWorkspace(page, "List");
    await expect(page.getByText("Market comparison unavailable.")).toBeVisible();
    await expect(page.locator("body")).not.toContainText("₱NaN");
    await page.getByRole("button", { name: /Property Tools/i }).click();
    const toolsMenu = page.getByRole("menu");
    await expect(toolsMenu).toBeVisible();
    await expect(toolsMenu.getByText("3D Spatial Studio")).toBeVisible();
    await expect(toolsMenu.getByText("Deep Intel")).toBeVisible();
    await page.keyboard.press("Escape");

    // Broker Mode: uncrushed #broker-feed on desktop + QR + Save Credentials
    await gotoAndSettle(page, "/dashboard?role=broker");
    await expect(page.locator("#broker-feed")).toBeVisible({ timeout: 15000 });
    const notice = page.getByRole("button", { name: "Dismiss ID card notice" });
    await expect(notice).toBeVisible();
    if (isMobile) {
      await saveShot(page, "broker-mobile.png");
      await page.setViewportSize({ width: 320, height: 568 });
      await expectNoOverflow(page, "broker-320");
      const heading = page.getByRole("heading", { name: "Broker Intelligence", exact: true });
      expect(await heading.evaluate(el => el.clientHeight / parseFloat(getComputedStyle(el).lineHeight))).toBeLessThanOrEqual(2);
      const title = page.getByText("Your broker ID card", { exact: true });
      expect(await title.evaluate(el => el.clientHeight / parseFloat(getComputedStyle(el).lineHeight))).toBeLessThanOrEqual(2);
      await saveShot(page, "broker-320.png");
      await page.setViewportSize({ width: 393, height: 727 });
    }
    if (!isMobile) {
      const feedBox = await page.locator("#broker-feed").boundingBox();
      expect(feedBox?.height || 0).toBeGreaterThan(220);
      await saveShot(page, "broker-desktop-1440.png");
    }
    await notice.click();
    await expect(notice).toBeHidden();
    const openId = page.getByRole("button", { name: "ID Card", exact: true });
    await openId.click();
    const idCard = page.getByRole("dialog", { name: "Broker ID card" });
    const closeId = idCard.getByRole("button", { name: "Close ID card" });
    await expect(closeId).toBeFocused();
    await closeId.click({ trial: true, timeout: 4000 });
    await expect(idCard).not.toContainText("Verified Identity");
    await saveShot(page, isMobile ? "broker-id-mobile.png" : "broker-id-desktop.png");
    await expect(page.getByRole("img", { name: "Broker verification QR code" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Save Credentials/i })).toBeVisible();
    await idCard.getByRole("button", { name: /Print/ }).click({ trial: true, timeout: 4000 });
    await page.keyboard.press("Escape");
    await expect(page.getByRole("img", { name: "Broker verification QR code" })).toBeHidden({ timeout: 2000 });
    await expect(openId).toBeFocused();

    // Buyer Mode: 2-tab Shortlist & public catalogue count (2, never including private drafts)
    await gotoAndSettle(page, "/dashboard?role=buyer");
    await expect(page.getByRole("group", { name: "Shortlist sections" })).toBeVisible({ timeout: 15000 });
    await expect(page.locator("body")).toContainText("2 active spaces");
    if (isMobile) await saveShot(page, "buyer-mobile-390.png");
    if (isMobile) {
      await checkMobileWorkspace(page, "Scout");
      await page.getByRole("button", { name: "Scout", exact: true }).click({ timeout: 5000 });
      await expect(page.getByRole("textbox", { name: "Search spaces, areas, or signals" })).toBeFocused();
    }
    const spaceView = page.getByRole("group", { name: "Space view" });
    const radius = page.getByRole("combobox", { name: "Search radius" });
    await expect(radius).toHaveCount(0);
    await spaceView.getByRole("button", { name: "Map" }).click({ timeout: 5000 });
    await expect(spaceView.getByRole("button", { name: "Map" })).toHaveAttribute("aria-pressed", "true");
    await expect(radius).toHaveValue("5");
    await radius.selectOption("2");
    await spaceView.getByRole("button", { name: "List" }).click();
    await expect(radius).toHaveCount(0);
    await expect(page.getByText("2 active spaces", { exact: true })).toBeVisible();

    if (!isMobile) await page.setViewportSize({ width: 820, height: 780 });
    await gotoAndSettle(page, "/dashboard/inbox");
    await expect(page.getByRole("searchbox", { name: "Search conversations" })).toBeVisible({
      timeout: 15000,
    });
    const roleFilter = page.getByRole("combobox", { name: "Filter conversations by lens" });
    await expect(roleFilter).toBeVisible();
    await expect(roleFilter).toHaveValue("all");
    await expectNoOverflow(page, "inbox-lens");
    await saveShot(page, isMobile ? "inbox-mobile-390.png" : "inbox-tablet-820.png");
    if (!isMobile) {
      await page.setViewportSize({ width: 1280, height: 720 });
      await saveShot(page, "inbox-desktop.png");
    }
    const search = page.getByRole("searchbox", { name: "Search conversations" });
    const clearSpace = await search.evaluate(input => {
      const rect = input.getBoundingClientRect();
      const icon = input.parentElement.querySelector("svg").getBoundingClientRect();
      return rect.left + parseFloat(getComputedStyle(input).paddingLeft) - icon.right;
    });
    expect.soft(clearSpace, "Search text clears the icon").toBeGreaterThanOrEqual(6);

    await roleFilter.selectOption("broker");
    await expect(roleFilter).toHaveValue("broker");
    await expect(page.getByRole("heading", { name: "Ortigas Executive Floor" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "BGC Corporate Penthouse" })).toBeHidden();

    await roleFilter.selectOption("all");
    await page.getByRole("searchbox", { name: "Search conversations" }).fill("Parking");
    await expect(page.getByRole("heading", { name: "BGC Corporate Penthouse" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Ortigas Executive Floor" })).toBeHidden();

    if (isMobile) {
      await page.setViewportSize({ width: 320, height: 568 });
      await expectNoOverflow(page, "inbox-320");
      const result = page.getByRole("button", { name: /BGC Corporate Penthouse/ }).first();
      await saveShot(page, "inbox-320.png");
      await result.tap({ timeout: 5000 });
      await expect(page.getByRole("button", { name: "Back to leads" })).toBeVisible();
      await expect(page.getByText("Checking parking availability.", { exact: true }).last()).toBeInViewport();
      await saveShot(page, "inbox-thread-320.png");
      await page.getByRole("button", { name: "Back to leads" }).tap({ timeout: 5000 });
      await expect(search).toHaveValue("Parking");
      await expect(result).toBeFocused();
    }

    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("Enterprise preview, Contact 403, Mantle tour, Badges, Wishlist signal delete & Settings security", async ({
    page,
    isMobile,
  }) => {
    const errors = trackErrors(page);

    // /enterprise interactive preview + Q&A pills
    if (!isMobile) await page.setViewportSize({ width: 1440, height: 900 });
    await gotoAndSettle(page, "/enterprise");
    await expectRealContent(page);
    await expectNoOverflow(page, "enterprise");
    await saveShot(page, isMobile ? "enterprise-mobile-390.png" : "enterprise-desktop-1440.png");
    const previewTabs = page.locator('[role="tab"][id^="preview-tab-"]');
    await expect(previewTabs).toHaveCount(5);
    await expect(previewTabs.first()).toBeEnabled();
    await previewTabs.first().press("ArrowRight");
    await expect(previewTabs.nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(previewTabs.nth(1)).toBeFocused();
    await previewTabs.nth(1).press("End");
    await expect(previewTabs.last()).toHaveAttribute("aria-selected", "true");
    await expect(page.locator('[role="tabpanel"][id^="preview-panel-"]')).toHaveAttribute("id", await previewTabs.last().getAttribute("aria-controls"));

    // /contact?topic=enterprise closed registration + 403 API boundary
    await gotoAndSettle(page, "/contact?topic=enterprise");
    await expect(page.getByText(/ENTERPRISE PREVIEW ONLY/i)).toBeVisible();
    const contactRes = await page.request.post("/api/contact", {
      data: {
        topic: "enterprise",
        name: "Test",
        email: "test@example.test",
        message: "Hello",
        turnstileToken: "test-token",
      },
    });
    expect(contactRes.status()).toBe(403);

    // /layer/mantle/tour styling & clip switcher
    await gotoAndSettle(page, "/layer/mantle/tour");
    await expect(page.locator("footer")).toBeVisible();
    await expectNoOverflow(page, "mantle-tour");
    if (!isMobile) await saveShot(page, "mantle-tour-1440.png");

    // /badges shows real Pioneer Charter titles/descriptions (not ??? RARE HONOR ???) and clean uncapped counts
    await page.route("**/api/badges", (route) =>
      route.fulfill({
        status: 200,
        json: {
          definitions: [
            {
              id: "PIONEER_BROKER",
              name: "Pioneer Broker",
              category: "Charter",
              description: "Charter access for accredited Philippine real estate brokers.",
              max_slots: 100,
              claimed: 5,
              status: "ACTIVE",
            },
            {
              id: "ALPHA_CARTOGRAPHER",
              name: "Alpha Cartographer",
              category: "Honor",
              description: "Spatial mapping honor.",
              max_slots: null,
              claimed: 0,
              status: "ACTIVE",
            },
          ],
        },
      })
    );
    await gotoAndSettle(page, "/badges");
    await expect(page.getByText("Pioneer Broker")).toBeVisible();
    await expect(page.getByText("0 issued")).toBeVisible();
    await expect(page.locator("body")).not.toContainText("??? RARE HONOR ???");
    if (!isMobile) await saveShot(page, "badges-1440.png");

    // /dashboard?role=mc_enterprise Analytics select + keyboard KPI + mobile overflow
    await signInAsMock(page, {
      ...MASTER_DEV_READONLY,
      role: "mc_enterprise",
      tags: ["mc_enterprise", "owner"],
      active_roles: ["mc_enterprise", "owner"],
      primaryMode: "mc_enterprise",
    });
    await stubCommonDashboardApis(page);
    await gotoAndSettle(page, "/dashboard?role=mc_enterprise");
    await expect(page.getByRole("heading", { name: "Enterprise Dashboard" })).toBeVisible({ timeout: 15000 });
    await expectNoOverflow(page, "mc-enterprise");
    await saveShot(page, isMobile ? "mc-enterprise-mobile-390.png" : "mc-enterprise-desktop-1440.png");
    await page.getByRole("button", { name: /^Analytics$/i }).first().click();
    const chartSelect = page.getByLabel("Chart metric");
    await expect(chartSelect).toBeVisible();
    await chartSelect.selectOption("price_sqm");
    await expect(chartSelect).toHaveValue("price_sqm");

    // /wishlist attaches Bearer Authorization header on cloud signal DELETE
    const ownerId = "30000000-0000-4000-8000-000000000000";
    await signInWithSessionFixture(page, { id: ownerId, displayName: "Wishlist Tester" });
    let deleteAuthHeader = null;
    await page.route("**/api/community/signals?saved=1", (route) =>
      route.fulfill({
        status: 200,
        json: {
          ok: true,
          signals: [
            {
              id: "sig-qa-1",
              title: "BGC 500sqm Expansion Need",
              city: "Taguig",
              signalType: "need",
              freshness: "fresh",
            },
          ],
        },
      })
    );
    await page.route("**/api/community/signals/sig-qa-1/save", async (route) => {
      if (route.request().method() === "DELETE") {
        deleteAuthHeader = route.request().headers()["authorization"] || null;
        return route.fulfill({ status: 200, json: { saved: false } });
      }
      return route.fulfill({ status: 200, json: {} });
    });
    await gotoAndSettle(page, "/wishlist");
    await expect(page.getByText("BGC 500sqm Expansion Need")).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: /Remove/i }).first().click();
    await expect.poll(() => deleteAuthHeader).toMatch(/^Bearer /);

    // /settings renders password feedback directly inside #security
    await gotoAndSettle(page, "/settings");
    const securitySection = page.locator("#security");
    await expect(securitySection).toBeVisible({ timeout: 15000 });
    await securitySection.getByLabel("New password", { exact: true }).fill("Short1");
    await securitySection.getByLabel("Confirm new password", { exact: true }).fill("Different2");
    await expect(securitySection.getByLabel("New password", { exact: true })).toHaveValue("Short1");
    const update = securitySection.getByRole("button", { name: /Update Password/i });
    await update.click({ timeout: 5000 });
    await expect(securitySection.getByRole("alert")).toContainText("at least 8 characters");
    await securitySection.getByLabel("New password", { exact: true }).fill("Sample-123");
    await update.click({ timeout: 5000 });
    await expect(securitySection.getByRole("alert")).toContainText("do not match");

    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("A-422 Owner publication hold renders Retry sync and recovers without overflow", async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const isMobile = /mobile/i.test(testInfo.project.name);
    await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1280, height: 900 });

    const ownerId = "40000000-0000-4000-8000-000000000042";
    await signInWithSessionFixture(page, { id: ownerId, displayName: "Owner Recovery QA", role: "owner" });
    await stubCommonDashboardApis(page, {
      inventory: OWNER_LISTINGS_FIXTURE.map((row) => ({ ...row, owner_id: ownerId })),
    });

    let recovered = false;
    await page.route("**/api/dashboard/publication-recovery", async (route) => {
      const auth = route.request().headers()["authorization"] || "";
      if (!auth.startsWith("Bearer ")) {
        return route.fulfill({ status: 401, json: { error: "Unauthorized" } });
      }
      if (route.request().method() === "POST") {
        recovered = true;
        return route.fulfill({
          status: 200,
          json: {
            ok: true,
            status: "recovered",
            recovered: true,
            action: "verified_no_orphan",
            propertyId: "prop-e2e-2",
            message: "Sync lock cleared after verifying your listing. You can edit or publish again.",
            hold: null,
          },
        });
      }
      return route.fulfill({
        status: 200,
        json: {
          hold: recovered
            ? null
            : {
                attemptId: "att-e2e-422",
                propertyId: "prop-e2e-2",
                state: "reconciliation_required",
                kind: "owner",
                stage: "publish_public",
                canSelfRecover: true,
                isExpired: true,
              },
        },
      });
    });

    await gotoAndSettle(page, "/dashboard?role=owner");
    const banner = page.getByTestId("owner-publication-hold-banner");
    await expect(banner).toBeVisible({ timeout: 15000 });
    await expect(banner).toContainText("Listing sync paused");
    const retryBtn = banner.getByRole("button", { name: "Retry sync" });
    await expect(retryBtn).toBeVisible();
    const box = await retryBtn.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
    await expectNoOverflow(page, "a422-hold-banner");

    await retryBtn.click();
    await expect(banner).toContainText("Listing sync ready");
    await expect(banner).toContainText("Sync lock cleared after verifying your listing.");
    await expectNoOverflow(page, "a422-hold-recovered");

    await banner.getByRole("button", { name: "Dismiss" }).click();
    await expect(banner).toBeHidden();
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
