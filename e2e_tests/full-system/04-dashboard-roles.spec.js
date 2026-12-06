// The private dashboard in its three meaningful auth states:
//  1. logged out  → must gate, not crash
//  2. empty owner → must show the zero-listings state + a working wizard
//  3. master-dev: local preview roster/inbox/CRM render with isolated data
import { test, expect } from '@playwright/test';
import {
  signInAsMock,
  signInWithSessionFixture,
  trackErrors,
  expectRealContent,
  gotoAndSettle,
  MOCK_OWNER_EMPTY,
  MASTER_DEV_READONLY,
} from './helpers';

const PENDING_APPOINTMENT = {
  id: 'appt-e2e-1',
  dealId: 'deal-e2e-1',
  propertyId: 'prop-e2e-1',
  propertyTitle: 'The Paragon Tower',
  scheduledAt: new Date(Date.now() + 2 * 864e5).toISOString(),
  updatedAt: '2026-11-13T01:00:00.123456+00:00',
  status: 'pending',
  notes: '',
  isHost: true,
  contactName: 'Jordan Buyer',
  dealStatus: 'accepted',
};

async function mockAvailability(page) {
  await page.route('**/api/availability**', async (route) => {
    await route.fulfill({
      status: 200,
      json: { config: { weekly_schedule: {} }, appointments: [] },
    });
  });
}

async function openAgenda(page) {
  const agendaButton = page.getByRole('button', { name: 'Agenda' });
  await expect.poll(async () => {
    const classes = await agendaButton.getAttribute('class');
    if (!classes?.includes('bg-gold-accent')) await agendaButton.click();
    return agendaButton.getAttribute('class');
  }, { timeout: 15000 }).toContain('bg-gold-accent');
}

test.describe('Logged out', () => {
  test('dashboard gates anonymous visitors gracefully', async ({ page }) => {
    const errors = trackErrors(page);
    await gotoAndSettle(page, '/dashboard');
    await expectRealContent(page);

    // Should point at onboarding/sign-in once the auth check resolves —
    // never render a broken empty shell. (Waits out the loading state.)
    await expect(page.locator('body')).toContainText(
      /sign in|log in|create|onboard|account|access/i,
      { timeout: 30000 }
    );
    expect(errors, errors.join('\n')).toEqual([]);
  });
});

test.describe('Owner with zero listings (safe mock)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('dashboard shows the empty state and opens the creation wizard', async ({ page, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 360, height: 800 });
    const errors = trackErrors(page);
    await signInAsMock(page, MOCK_OWNER_EMPTY);
    await page.route('**/api/dashboard/inventory*', (route) => route.fulfill({ json: { properties: [] } }));
    await gotoAndSettle(page, '/dashboard');
    await expectRealContent(page);

    // Zero-listings owner state → the first-listing CTA. The label is
    // "Add Property →" under the "Add your first property" panel; the old
    // "Get Started" wording no longer exists anywhere in the app.
    await expect(page.getByRole('heading', { name: /Add your first property/i })).toBeVisible({ timeout: 25000 });
    const startBtn = page.getByRole('button', { name: /Add Property/i }).first();
    await expect(startBtn).toBeVisible({ timeout: 25000 });
    await startBtn.click();

    await expect(
      page.getByRole('heading', { name: 'Add a property' })
    ).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('button', { name: /Upload a PDF/ })).toContainText('draft for review');

    // Preserve the old Live Canvas regression coverage inside the safe suite:
    // open the editor and prove the preview reacts, then STOP before saving.
    await page.getByRole('button', { name: /Enter details/i }).click();
    await expect(page.getByRole('heading', { name: 'Property basics' })).toBeVisible();

    const titleInput = page.getByPlaceholder('e.g. Premium High-Rise Office in BGC Core');
    await titleInput.fill('E2E Live Preview');
    if (isMobile) {
      const preview = page.getByRole('button', { name: 'Preview', exact: true });
      await preview.click();
      await expect(preview).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByText('Listing preview', { exact: true })).toBeInViewport();
      await page.getByRole('button', { name: 'Edit', exact: true }).click();
      await expect(titleInput).toHaveValue('E2E Live Preview');
    }
    await expect(page.getByText('Listing preview', { exact: true })).toBeVisible();
    await expect(page.locator('.hero-title').first()).toHaveText('E2E Live Preview');

    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('settings, badges and profile render for a signed-in user', async ({ page }) => {
    const errors = trackErrors(page);
    await signInAsMock(page, MOCK_OWNER_EMPTY);

    for (const path of ['/settings', '/badges', '/profile']) {
      await gotoAndSettle(page, path);
      await expectRealContent(page);
      const bodyText = await page.locator('body').innerText();
      expect(bodyText, `${path} crashed`).not.toMatch(/Application error/i);
      // Rendered content is the readiness signal; ambient polling need not become idle.
    }
    expect(errors, errors.join('\n')).toEqual([]);
  });
});

async function signInOwnerFixture(page) {
  const ownerId = '20000000-0000-4000-8000-000000000000';
  await signInWithSessionFixture(page, { id: ownerId, displayName: 'Owner Test Account' });
  return ownerId;
}

test('owner CSV retries a lost response and opens both saved drafts', async ({ page }) => {
  const ownerId = await signInOwnerFixture(page);
  await page.route('**/api/dashboard/inventory', (route) => route.fulfill({ json: { properties: [] } }));
  const attempts = [];
  await page.route('**/api/dashboard/bulk-insert', (route) => {
    const body = route.request().postDataJSON();
    attempts.push(body);
    if (attempts.length === 1) return route.abort();
    return route.fulfill({ json: {
      success: true,
      count: 2,
      inserted: body.properties.map((row, index) => ({
        ...row, id: `10000000-0000-4000-8000-00000000000${index}`, owner_id: ownerId,
        pipeline_status: 'draft', lifecycle_state: 'draft', creation_source: 'csv',
      })),
    } });
  });
  await gotoAndSettle(page, '/dashboard?role=owner');
  await page.getByRole('button', { name: /Add Property/i }).first().click();
  await page.getByRole('button', { name: /More options/i }).click();
  await page.getByRole('button', { name: /Spreadsheet \(CSV\)/i }).click();
  await page.locator('#csv-upload').setInputFiles({
    name: 'portfolio.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Title,Location,Category,Price\nCSV Draft One,Makati,Commercial,"₱25,000"\nCSV Draft Two,Taguig,Residential,'),
  });
  await expect(page.getByText('2 rows loaded')).toBeVisible();
  await page.getByRole('button', { name: 'Save drafts', exact: true }).click();
  await expect.poll(() => attempts.length).toBe(1);
  await page.getByRole('button', { name: 'Save drafts', exact: true }).click();
  await expect(page.getByText('2 drafts saved. Review them in your inventory.')).toBeVisible();
  expect(attempts[1]).toEqual(attempts[0]);
  await expect(page.getByText('CSV Draft One', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('CSV Draft Two', { exact: true }).first()).toBeVisible();
});

test('owner PDF editor retries processing and saves the same draft', async ({ page, baseURL }) => {
  test.skip(!['localhost', '127.0.0.1'].includes(new URL(baseURL).hostname), 'Synthetic owner workflow runs locally');
  const ownerId = await signInOwnerFixture(page);
  const propertyId = '20000000-0000-4000-8000-000000000009';
  const property = { id: propertyId, owner_id: ownerId, title: 'PDF Fixture Listing', location: 'Makati', price: 25000, space_category: 'commercial', pipeline_status: 'pending', details: {} };
  let uploaded = 0;
  let saved = false;
  const processed = [];
  const updates = [];
  await page.route('**/api/dashboard/inventory*', (route) => route.fulfill({ json: { properties: saved ? [property] : [] } }));
  await page.route('**/api/properties/queue/intake', (route) => {
    uploaded += 1;
    return route.fulfill({ json: { propertyId } });
  });
  await page.route('**/api/properties/queue/process', (route) => {
    processed.push(route.request().postDataJSON().propertyId);
    return route.fulfill({ json: { done: processed.length > 1 } });
  });
  await page.route('**/api/properties/queue/status?**', (route) => route.fulfill({ json: processed.length > 1
    ? { isDone: true, pipelineStatus: 'pending', property }
    : { isDone: false, pipelineStatus: 'ai_drafting' } }));
  await page.route('**/api/dashboard/update', (route) => {
    updates.push(route.request().postDataJSON());
    saved = true;
    return route.fulfill({ json: { success: true, changes: { title: property.title } } });
  });
  await gotoAndSettle(page, '/dashboard?role=owner');
  await page.getByRole('button', { name: /Add Property/i }).first().click();
  await page.getByRole('button', { name: /Enter details/i }).click();
  await page.locator('input[type=file][aria-label="Upload PDF"]').setInputFiles({
    name: 'fixture.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 synthetic fixture'),
  });
  await page.getByRole('button', { name: 'Retry PDF processing' }).click();
  await expect(page.getByText(/PDF details added/)).toBeVisible();
  await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
  await expect.poll(() => updates.length).toBe(1);
  expect(updates[0]).toMatchObject({ submissionId: propertyId, data: { title: property.title } });
  expect(processed).toEqual([propertyId, propertyId]);
  expect(uploaded).toBe(1);
  await expect(page.getByText(property.title, { exact: true }).first()).toBeVisible();
});

test.describe('Settings information architecture', () => {
  test.use({ viewport: { width: 360, height: 800 } });

  test('Settings jump menu closes and focuses the chosen section', async ({ page }) => {
    await signInAsMock(page, MASTER_DEV_READONLY);
    await gotoAndSettle(page, '/settings');
    const menu = page.getByRole('navigation', { name: 'Settings sections' });
    await menu.getByText('Jump to section', { exact: true }).click();
    await menu.getByRole('link', { name: 'Privacy' }).click();
    await expect(page).toHaveURL(/\/settings#privacy$/);
    await expect(page.locator('#privacy')).toBeFocused();
    await expect(menu.getByRole('link', { name: 'Privacy' })).toBeHidden();
  });

  test('sections remain directly reachable at 360px without JavaScript', async ({ browser, baseURL }) => {
    const context = await browser.newContext({
      baseURL,
      javaScriptEnabled: false,
      viewport: { width: 360, height: 800 },
    });
    const page = await context.newPage();
    try {
      await page.goto('/settings', { waitUntil: 'domcontentloaded' });
      const sectionNav = page.getByRole('navigation', { name: 'Settings sections' });
      await expect(sectionNav).toBeVisible();
      await sectionNav.getByText('Jump to section', { exact: true }).click();
      await expect(sectionNav.getByRole('link')).toHaveCount(7);

      await sectionNav.getByRole('link', { name: 'Privacy' }).click();
      await expect(page).toHaveURL(/\/settings#privacy$/);
      await expect(page.locator('#privacy')).toBeVisible();

      await sectionNav.getByRole('link', { name: 'Delete account' }).click();
      await expect(page).toHaveURL(/\/settings#delete-account$/);
      await expect(page.locator('#delete-account')).toBeVisible();

      const dimensions = await page.evaluate(() => ({
        viewport: window.innerWidth,
        document: document.documentElement.scrollWidth,
      }));
      expect(dimensions.document).toBeLessThanOrEqual(dimensions.viewport);
      expect((await sectionNav.boundingBox()).width).toBeGreaterThan(dimensions.viewport / 2);
    } finally {
      await context.close();
    }
  });

  test('the Eye opens the Help & Display hub at 360px', async ({ page }) => {
    const errors = trackErrors(page);
    await gotoAndSettle(page, '/discover');
    const declineCookies = page.getByRole('dialog', { name: 'Cookie consent' }).getByRole('button', { name: 'DECLINE' });
    if (await declineCookies.isVisible().catch(() => false)) await declineCookies.click();
    const menu = page.getByRole('button', { name: 'Menu', exact: true });
    await expect.poll(async () => {
      if (await menu.getAttribute('aria-expanded') !== 'true') await menu.click();
      return menu.getAttribute('aria-expanded');
    }).toBe('true');
    await expect(page.getByText('Explore', { exact: true })).toBeVisible();
    await expect(page.getByText('Workspace', { exact: true })).toBeVisible();
    await expect(page.getByText('Help', { exact: true })).toBeVisible();
    await expect(page.getByText('Account', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Help & Display', exact: true }).click();
    await expect(page.getByText('Help & Display', { exact: true }).last()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Close Help & Display' })).toBeVisible();
    const liteMode = page.getByRole('button', { name: /Lite Mode · Turns off animations/i });
    const simpleMode = page.getByRole('button', { name: /Simple Mode · Shorter copy/i });
    await liteMode.click();
    await expect(liteMode).toHaveAttribute('aria-pressed', 'true');
    await simpleMode.click();
    await expect(simpleMode).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('first-visit Help & Display closes on an outside touch without swallowing the page', async ({ page }) => {
    await page.addInitScript(() => window.localStorage.removeItem('scoutit_help_seen_v1'));
    await page.addInitScript(() => window.localStorage.setItem('scoutit_presentation_choice_seen_v1', '1'));
    await gotoAndSettle(page, '/layer/metropolis');

    const panel = page.getByRole('complementary', { name: 'Help & Display' });
    await expect(panel).toBeVisible();
    await page.mouse.click(4, Math.floor(page.viewportSize().height / 2));
    await expect(panel).toBeHidden();

    const commercial = page.getByRole('button', { name: 'Commercial' });
    await commercial.click();
    await expect(commercial).toHaveAttribute('aria-pressed', 'true');
  });

  test('Escape closes Help & Display and restores a sensible trigger', async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem('scoutit_help_seen_v1', 'true'));
    await gotoAndSettle(page, '/discover');
    const declineCookies = page.getByRole('dialog', { name: 'Cookie consent' }).getByRole('button', { name: 'DECLINE' });
    if (await declineCookies.isVisible().catch(() => false)) await declineCookies.click();
    const menu = page.getByRole('button', { name: 'Menu', exact: true });
    await expect.poll(async () => {
      if (await menu.getAttribute('aria-expanded') !== 'true') await menu.click();
      return menu.getAttribute('aria-expanded');
    }).toBe('true');
    await page.getByRole('button', { name: 'Help & Display', exact: true }).click();
    await expect(page.getByRole('complementary', { name: 'Help & Display' })).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.getByRole('complementary', { name: 'Help & Display' })).toBeHidden();
    await expect(menu).toBeFocused();
  });

  test('page help is non-blocking, keyboard dismissible, and restores Eye focus', async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem('scoutit_help_seen_v1', 'true'));
    await gotoAndSettle(page, '/discover');
    const declineCookies = page.getByRole('dialog', { name: 'Cookie consent' }).getByRole('button', { name: 'DECLINE' });
    if (await declineCookies.isVisible().catch(() => false)) await declineCookies.click();
    const eye = page.getByRole('button', { name: 'Menu', exact: true });
    const help = page.getByRole('button', { name: 'Help for this page' });
    if (!(await help.isVisible().catch(() => false))) {
      await expect.poll(async () => {
        if (await eye.getAttribute('aria-expanded') !== 'true') await eye.click();
        return eye.getAttribute('aria-expanded');
      }).toBe('true');
      await page.getByRole('button', { name: 'Help & Display', exact: true }).click();
      await expect(page.getByRole('complementary', { name: 'Help & Display' })).toBeVisible();
    }
    await help.click();
    const dialog = page.getByRole('dialog', { name: /filter, then narrow/i });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('aria-modal', 'false');
    await expect(page.locator('[data-scoutit-guide="scoutit-discover-search"]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(eye).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  });

  test('a server-selected owner journey resumes after reload', async ({ page }) => {
    await page.route('**/api/profile/me/role', (route) => route.fulfill({ status: 200, json: { role: 'owner' } }));
    await gotoAndSettle(page, '/discover');
    const declineCookies = page.getByRole('dialog', { name: 'Cookie consent' }).getByRole('button', { name: 'DECLINE' });
    if (await declineCookies.isVisible().catch(() => false)) await declineCookies.click();
    const menu = page.getByRole('button', { name: 'Menu', exact: true });
    const openHelp = async () => {
      await expect.poll(async () => {
        if (await menu.getAttribute('aria-expanded') !== 'true') await menu.click();
        return menu.getAttribute('aria-expanded');
      }).toBe('true');
      await page.getByRole('button', { name: 'Help & Display', exact: true }).click();
    };
    await openHelp();
    await page.getByRole('button', { name: 'Start guided journey' }).click();
    let dialog = page.getByRole('dialog', { name: /owner workspace/i });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: /next/i }).click();
    await expect(page.getByRole('dialog', { name: /create property listing/i })).toBeVisible();
    await page.getByRole('button', { name: 'Dismiss guide' }).click();

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    await openHelp();
    await page.getByRole('button', { name: 'Resume guided journey' }).click();
    dialog = page.getByRole('dialog', { name: /create property listing/i });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Restart journey' }).click();
    await expect(page.getByRole('dialog', { name: /owner workspace/i })).toBeVisible();
    await page.getByRole('button', { name: 'Dismiss guide' }).click();
  });
});

test('a pending broker request shows its timing and delegation terms before acceptance', async ({ page }) => {
  await signInAsMock(page, MOCK_OWNER_EMPTY);
  const request = {
    id: 'pending-broker-e2e',
    propertyTitle: 'Connect request fixture',
    status: 'pending',
    myRole: 'owner',
    otherPartyRole: 'Broker',
    connectsSpent: 1,
    pendingClockResetAt: new Date().toISOString(),
  };
  await page.route('**/api/deals', (route) => route.fulfill({ json: { deals: [request] } }));
  await gotoAndSettle(page, `/dashboard/inbox?dealId=${request.id}`);
  await expect(page.getByRole('button', { name: 'Accept request' })).toBeVisible();
  await expect(page.getByText(/Moves to the archive in/)).toBeVisible();
  await expect(page.getByText(/Their spent Connect is not returned/)).toHaveCount(1);
  await expect(page.getByText(/remove this broker/i)).toBeVisible();
});

test.describe('Calendar viewing lifecycle (fully mocked)', () => {
  test('host can confirm a pending viewing', async ({ page }) => {
    await signInAsMock(page, { ...MOCK_OWNER_EMPTY, id: 'master-dev-e2e-calendar-host' });
    await mockAvailability(page);

    let patchBody = null;
    await page.route('**/api/viewing-appointments', async (route) => {
      await route.fulfill({
        status: 200,
        json: {
          appointments: [
            { ...PENDING_APPOINTMENT, status: patchBody?.status || PENDING_APPOINTMENT.status },
          ],
        },
      });
    });
    await page.route('**/api/viewing-appointments/*', async (route) => {
      patchBody = route.request().postDataJSON();
      await route.fulfill({
        status: 200,
        json: { success: true, appointment: { status: patchBody.status, updated_at: '2026-11-13T02:00:00+00:00' } },
      });
    });

    expect((await gotoAndSettle(page, '/dashboard/calendar?view=agenda'))?.status()).toBe(200);
    await openAgenda(page);
    await expect(page.getByText('The Paragon Tower')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Jordan Buyer')).toBeVisible();
    await expect(page.getByText('Loading…', { exact: true })).toBeHidden();

    await page.getByRole('button', { name: 'Confirm' }).click();
    await expect.poll(() => patchBody, { timeout: 10000 }).toEqual({
      status: 'confirmed', expectedUpdatedAt: PENDING_APPOINTMENT.updatedAt,
    });
    await expect(page.getByText('confirmed', { exact: false })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('button', { name: 'Confirm' })).toHaveCount(0);
  });

  test('a failed schedule read preserves the viewing and Retry fetches the latest version', async ({ page }) => {
    await signInAsMock(page, { ...MOCK_OWNER_EMPTY, id: 'master-dev-e2e-calendar-host' });
    await mockAvailability(page);
    let unavailable = false;
    await page.route('**/api/viewing-appointments', async (route) => {
      await route.fulfill(unavailable
        ? { status: 503, json: { error: "Couldn't load your viewings." } }
        : { status: 200, json: { appointments: [PENDING_APPOINTMENT] } });
    });
    await page.route('**/api/calendar/events**', (route) => route.fulfill({ status: 200, json: { events: [] } }));
    expect((await gotoAndSettle(page, '/dashboard/calendar?view=agenda'))?.status()).toBe(200);
    await openAgenda(page);
    const viewing = page.getByText('The Paragon Tower');
    await expect(viewing).toBeVisible({ timeout: 15000 });

    unavailable = true;
    await page.evaluate(() => window.dispatchEvent(new Event('calendar:refresh')));
    const notice = page.getByRole('alert').filter({ hasText: "Couldn't load your viewings" });
    await expect(notice).toBeVisible();
    await expect(viewing).toBeVisible();

    unavailable = false;
    await notice.getByRole('button', { name: 'Retry' }).click();
    await expect(notice).toBeHidden();
    await expect(viewing).toBeVisible();
  });

  test('guest sees a confirmed viewing without host controls', async ({ page }) => {
    await signInAsMock(page, { ...MOCK_OWNER_EMPTY, id: 'master-dev-e2e-calendar-guest' });
    await mockAvailability(page);
    await page.route('**/api/viewing-appointments', async (route) => {
      await route.fulfill({
        status: 200,
        json: {
          appointments: [
            { ...PENDING_APPOINTMENT, status: 'confirmed', isHost: false },
          ],
        },
      });
    });

    expect((await gotoAndSettle(page, '/dashboard/calendar?view=agenda'))?.status()).toBe(200);
    await openAgenda(page);
    await expect(page.getByText('The Paragon Tower')).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('button', { name: 'Confirm' })).toHaveCount(0);
    await expect(page.getByText('confirmed', { exact: false })).toBeVisible();
  });
});

test.describe('master-dev (isolated local preview)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('owner dashboard renders the live roster without errors', async ({ page }) => {
    const errors = trackErrors(page);
    await signInAsMock(page, MASTER_DEV_READONLY);
    await gotoAndSettle(page, '/dashboard');
    await expectRealContent(page, 100);

    // Either a roster of property files or the welcome header must render.
    await expect(
      page
        .locator('h1')
        .filter({ hasText: /Active Listings|Welcome back/i })
        .first()
    ).toBeVisible({ timeout: 30000 });

    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('dashboard home signals what needs the user across all three workspaces', async ({ page }) => {
    const errors = trackErrors(page);
    await signInAsMock(page, MASTER_DEV_READONLY);

    // A fixed payload, so the rail's severity rules are what is under test —
    // not whatever the local preview database happens to hold today.
    await page.route('**/api/dashboard/attention**', (route) => route.fulfill({
      status: 200,
      json: {
        severity: 'urgent',
        urgentCount: 1,
        attentionCount: 1,
        totalCount: 4,
        summary: '1 thing needs you now',
        unavailable: [],
        signals: [
          {
            id: 'inbox',
            label: 'Inbox',
            href: '/dashboard/inbox',
            severity: 'attention',
            count: 2,
            headline: '2 unread messages',
            detail: null,
          },
          {
            id: 'crm',
            label: 'CRM',
            href: '/dashboard/crm',
            severity: 'urgent',
            count: 2,
            headline: '2 overdue tasks',
            detail: 'Send the term sheet',
          },
          {
            id: 'calendar',
            label: 'Calendar',
            href: '/dashboard/calendar',
            severity: 'clear',
            count: 0,
            headline: 'No viewings in the next 24 hours',
            detail: null,
          },
        ],
      },
    }));

    await gotoAndSettle(page, '/dashboard');
    const rail = page.getByRole('region', { name: 'What needs you' });
    await expect(rail).toBeVisible({ timeout: 30_000 });
    await expect(rail.getByText('1 thing needs you now')).toBeVisible();
    await expect(rail.getByRole('link', { name: /CRM/ })).toHaveAttribute('href', '/dashboard/crm');
    await expect(rail.getByText('2 overdue tasks')).toBeVisible();
    await expect(rail.getByText('Send the term sheet')).toBeVisible();
    await expect(rail.getByText('2 unread messages')).toBeVisible();
    await expect(rail.getByText('No viewings in the next 24 hours')).toBeVisible();

    // A quiet workspace must not wear an urgency badge.
    const calendarCard = rail.getByRole('link', { name: /Calendar/ });
    await expect(calendarCard).not.toContainText(/^0$/);

    await expect(rail.getByText('2 overdue tasks', { exact: true })).toBeVisible();
    const type = await page.evaluate(() => {
      const region = document.querySelector('section[aria-label="What needs you"]');
      const headline = [...region.querySelectorAll('span')]
        .find((element) => element.textContent.trim() === '2 overdue tasks');
      const label = [...region.querySelectorAll('span')]
        .find((element) => element.textContent.trim() === 'CRM');
      return {
        headlineFamily: getComputedStyle(headline).fontFamily,
        headlineSize: Number.parseFloat(getComputedStyle(headline).fontSize),
        labelFamily: getComputedStyle(label).fontFamily,
      };
    });
    expect(type.headlineFamily).toMatch(/Geist/i);
    expect(type.headlineFamily).not.toMatch(/Mono/i);
    expect(type.headlineSize).toBeGreaterThanOrEqual(16);
    expect(type.labelFamily).toMatch(/Geist Mono/i);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(rail).toBeVisible();
    const hasPageOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(hasPageOverflow).toBe(false);

    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('CRM pipeline does not wait for workspace data it never renders', async ({ page }) => {
    // The CRM gated its whole page on DashboardContext's general isLoading
    // flag, which stays true until inventory, the Airtable CMS proxy, deals
    // and saved intel have all resolved -- in series. None of that appears on
    // this page. Measured 2026-08-29 on an empty local database: CRM 2,217ms
    // to first paint against Inbox 546ms and dashboard home 500ms, with
    // /api/cms alone taking 2.5s cold in production.
    await signInAsMock(page, MASTER_DEV_READONLY);

    await page.route('**/api/cms**', async (route) => {
      // Far longer than the budget below: if the CRM still blocks on this
      // request, the assertion that follows cannot pass by luck.
      await new Promise((resolve) => setTimeout(resolve, 8000));
      await route.fulfill({ status: 200, json: { properties: [] } });
    });

    // Armed before navigating, so proving the stalled route was exercised
    // does not race the assertion that the page rendered without it.
    const cmsRequest = page.waitForRequest('**/api/cms**', { timeout: 20000 });

    const startedAt = Date.now();
    await page.goto('/dashboard/crm');
    await expect(page.getByRole('heading', { name: 'Deal pipeline' }))
      .toBeVisible({ timeout: 6000 });
    const visibleAfter = Date.now() - startedAt;

    // The pipeline must be on screen well before the stalled CMS call could
    // possibly have returned.
    expect(visibleAfter).toBeLessThan(6000);
    await cmsRequest;
  });

  test('each dashboard surface asks for the deal list once', async ({ page }) => {
    // DashboardContext loads deals for the role panels and the page loads them
    // for its own view. A trace on 2026-08-29 caught both on all three
    // surfaces, so every dashboard load asked the database for the same rows
    // twice. They now share one in-flight request.
    await signInAsMock(page, MASTER_DEV_READONLY);

    for (const [path, ready] of [
      ['/dashboard', 'h1'],
      ['/dashboard/crm', 'h1'],
      ['/dashboard/inbox', 'body'],
    ]) {
      let dealListRequests = 0;
      const count = (request) => {
        const { pathname } = new URL(request.url());
        if (pathname === '/api/deals') dealListRequests += 1;
      };
      page.on('request', count);
      await page.goto(path);
      await page.locator(ready).first().waitFor({ timeout: 30000 });
      // Let any straggling mount effect fire before counting.
      await page.waitForTimeout(2500);
      page.off('request', count);

      expect(dealListRequests, `${path} requested /api/deals ${dealListRequests} times`)
        .toBeLessThanOrEqual(1);
    }
  });

  test('inbox renders threads or a clean empty state', async ({ page }) => {
    const errors = trackErrors(page);
    await signInAsMock(page, MASTER_DEV_READONLY);
    await gotoAndSettle(page, '/dashboard/inbox');
    await expectRealContent(page);
    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('CRM cockpit renders pipeline surfaces', async ({ page }) => {
    const errors = trackErrors(page);
    await signInAsMock(page, MASTER_DEV_READONLY);
    await page.route('**/api/deals**', (route) => route.fulfill({ status: 200, json: { deals: [] } }));
    await page.route('**/api/viewing-appointments**', (route) => route.fulfill({ status: 200, json: { appointments: [] } }));
    await page.route('**/api/crm/tasks**', (route) => route.fulfill({ status: 200, json: { tasks: [] } }));
    await page.route('**/api/crm/contacts**', (route) => route.fulfill({ status: 200, json: { contacts: [] } }));
    await gotoAndSettle(page, '/dashboard/crm');
    await expectRealContent(page);
    await expect(page.getByRole('heading', { name: 'Deal pipeline' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('No priced listings in your active pipeline yet', { exact: true })).toBeVisible({ timeout: 20_000 });
    const type = await page.evaluate(() => {
      const styleFor = (selector) => getComputedStyle(document.querySelector(selector));
      const heading = styleFor('h1');
      const label = styleFor('[class*="text-label-caps"]');
      const helper = [...document.querySelectorAll('div')]
        .find((element) => element.textContent.trim() === 'No priced listings in your active pipeline yet');
      const helperStyle = getComputedStyle(helper);
      const search = styleFor('input[aria-label="Search deals"]');
      return {
        headingFamily: heading.fontFamily,
        headingWeight: Number(heading.fontWeight),
        helperFamily: helperStyle.fontFamily,
        labelFamily: label.fontFamily,
        labelSize: Number.parseFloat(label.fontSize),
        helperSize: Number.parseFloat(helperStyle.fontSize),
        searchPaddingLeft: Number.parseFloat(search.paddingLeft),
        searchRadius: Number.parseFloat(search.borderRadius),
      };
    });
    expect(type.headingFamily).toMatch(/Geist/i);
    expect(type.helperFamily).toMatch(/Geist/i);
    expect(type.headingWeight).toBeGreaterThanOrEqual(600);
    expect(type.helperSize).toBeGreaterThanOrEqual(16);
    expect(type.labelFamily).toMatch(/Geist Mono/i);
    expect(type.labelFamily).not.toBe(type.helperFamily);
    expect(type.labelSize).toBeGreaterThanOrEqual(12);
    expect(type.searchPaddingLeft).toBeGreaterThanOrEqual(44);
    expect(type.searchRadius).toBeGreaterThanOrEqual(9999);

    const work = page.getByRole('button', { name: 'Pipeline', exact: true });
    const metrics = page.getByRole('region', { name: 'Pipeline metrics' });
    if (page.viewportSize().width >= 768) {
      expect((await metrics.boundingBox()).y).toBeLessThan((await work.boundingBox()).y);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole('heading', { name: 'Deal pipeline' })).toBeVisible();
    const hasPageOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(hasPageOverflow).toBe(false);
    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('calendar renders', async ({ page }) => {
    const errors = trackErrors(page);
    await signInAsMock(page, MASTER_DEV_READONLY);
    await gotoAndSettle(page, '/dashboard/calendar');
    await expectRealContent(page);
    expect(errors, errors.join('\n')).toEqual([]);
  });
});
