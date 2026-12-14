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

test('broker feed uses unique market listings and resolves a pitch target before sending', async ({ page, isMobile }) => {
  const broker = { ...MOCK_OWNER_EMPTY, role: 'broker', primaryMode: 'broker', tags: ['broker', 'owner'], active_roles: ['broker', 'owner'] };
  await signInAsMock(page, broker);
  await page.route(url => url.pathname.startsWith('/api/'), route => route.fulfill({ json: {} }));
  await page.route('**/api/wallet?**', route => route.fulfill({ json: { balance: 5 } }));
  const publicListing = (id, slug, title) => ({ id, slug, title, city: 'Makati' });
  const properties = [
    publicListing('recOwn', 'owned-published-space', 'Owned published space'),
    publicListing('recPrior', 'already-pitched-space', 'Already pitched space'),
    publicListing('recMissing', 'unavailable-pitch-space', 'Unavailable pitch space'),
    { ...publicListing('recReady', 'ready-pitch-space', 'Ready pitch space'), lat: 14.5547, lng: 121.0215 },
    publicListing('recRepeated', 'ready-pitch-space', 'Ready pitch space'),
    publicListing('recRetry', 'retry-pitch-space', 'Retry pitch space'),
  ];
  let catalogueReads = 0;
  await page.route(url => url.pathname === '/api/cms', route => {
    catalogueReads += 1;
    return route.fulfill({ json: { properties } });
  });
  await page.route('**/api/dashboard/inventory*', route => route.fulfill({ json: { properties: [
    { id: 'owned-uuid', slug: 'older-owner-slug', canonical_slug: 'owned-published-space', title: 'Owner only row', owner_id: broker.id },
    { id: 'private-uuid', slug: 'private-draft', title: 'Private draft', owner_id: broker.id },
  ] } }));
  await page.route('**/api/deals', route => route.fulfill({ json: { deals: [{
    id: 'prior-deal', propertyId: 'prior-db-uuid', propertySlug: 'already-pitched-space',
    propertyTitle: 'Prior deal', status: 'pending', myRole: 'broker', createdAt: '2026-12-01',
  }] } }));
  await page.route('**/api/property/unavailable-pitch-space/brokers', route => route.fulfill({
    json: { property: { id: null, slug: 'unavailable-pitch-space' }, contactable: false, rosterStatus: 'not_configured' },
  }));
  const targetId = '54000000-0000-4000-8000-000000000001';
  await page.route('**/api/property/ready-pitch-space/brokers', route => route.fulfill({
    json: { property: { id: targetId, slug: 'ready-pitch-space' }, contactable: true, rosterStatus: 'unrepresented' },
  }));
  const retryTargetId = '54000000-0000-4000-8000-000000000002';
  await page.route('**/api/property/retry-pitch-space/brokers', route => route.fulfill({
    json: { property: { id: retryTargetId, slug: 'retry-pitch-space' }, contactable: true, rosterStatus: 'unrepresented' },
  }));
  const pitchRequests = [];
  await page.route('**/api/deals/pitch', route => {
    const request = route.request().postDataJSON();
    pitchRequests.push(request);
    const response = request.listingId === retryTargetId
      ? { success: true, dealId: 'fixture-existing-pitch', deduped: true, connects_spent: 0 }
      : { success: true, dealId: 'fixture-pitch', newBalance: 4 };
    return route.fulfill({ json: response });
  });

  await gotoAndSettle(page, '/dashboard?role=broker');
  const feed = page.locator('#broker-feed');
  await expect(feed.getByText('3 Targets', { exact: true })).toBeVisible({ timeout: 30000 });
  await expect(feed.getByRole('link', { name: 'Ready pitch space', exact: true })).toHaveCount(1);
  await expect(feed.getByRole('link', { name: /owned published|already pitched|private draft/i })).toHaveCount(0);

  if (!isMobile) {
    const readsBeforeMap = catalogueReads;
    await page.getByRole('button', { name: 'Quick Map', exact: true }).click();
    await expect(feed.getByText('1 Target', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Hide Quick Map', exact: true }).click();
    await expect(feed.getByText('3 Targets', { exact: true })).toBeVisible();
    expect(catalogueReads).toBe(readsBeforeMap);
  }

  const pitchButton = (title) => feed.locator('.hov-card')
    .filter({ has: page.getByRole('heading', { name: title, exact: true }) })
    .getByRole('button', { name: /Open Deal File/i });
  await pitchButton('Unavailable pitch space').click({ timeout: 18000 });
  await expect(page.getByText('Pitches are unavailable for this property.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send Pitch', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();

  await pitchButton('Ready pitch space').click({ timeout: 18000 });
  const sendPitch = page.getByRole('button', { name: 'Send Pitch', exact: true });
  await expect(sendPitch).toBeEnabled();
  await sendPitch.click();
  await expect.poll(() => pitchRequests.map(({ listingId }) => listingId)).toEqual([targetId]);
  await expect(feed.getByRole('link', { name: 'Ready pitch space', exact: true })).toHaveCount(0);

  await pitchButton('Retry pitch space').click({ timeout: 18000 });
  await expect(page.getByText(/Cost: 1 Connect · You have 4/)).toBeVisible();
  await expect(sendPitch).toBeEnabled();
  await sendPitch.click();
  await expect.poll(() => pitchRequests.map(({ listingId }) => listingId)).toEqual([targetId, retryTargetId]);
  await expect(page.getByText('A pitch for this property is already pending.')).toBeVisible();
  await expect(feed.getByRole('link', { name: 'Retry pitch space', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'View Connects Breakdown', exact: true })).toContainText('4');

  if (!isMobile) {
    await page.getByRole('button', { name: 'Switch Workspace', exact: true }).click();
    await page.getByRole('button', { name: /Property Owner & Developer/ }).click();
    await expect(page.getByRole('heading', { name: 'Active Listings', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'All (2)', exact: true })).toBeVisible();
  }
});

test('buyer Compare Board keeps explicit selections and returns focus to its trigger', async ({ page }) => {
  const buyer = { ...MOCK_OWNER_EMPTY, role: 'buyer', primaryMode: 'buyer', tags: ['buyer'], active_roles: ['buyer'] };
  await signInAsMock(page, buyer);
  const properties = ['Atlas', 'Beacon', 'Cedar'].map(title => ({
    id: `board-${title}`, slug: `board-${title.toLowerCase()}`, title, listed_price: 'PRICE FIXTURE', floor_sqm: 650,
    spaceCategory: 'Commercial', location: 'Makati',
  }));
  await page.addInitScript(ids => {
    localStorage.setItem('scoutit_reactions', JSON.stringify(ids.map(property_id => ({ property_id }))));
  }, properties.map(property => property.id));
  await page.route(url => url.pathname.startsWith('/api/'), route => route.fulfill({ json: {} }));
  await page.route(url => url.pathname === '/api/cms', route => route.fulfill({ json: { properties } }));
  await page.route('**/api/dashboard/inventory', route => route.fulfill({ json: { properties: [] } }));
  await gotoAndSettle(page, '/dashboard?role=buyer');

  const first = page.getByRole('button', { name: 'Compare Atlas', exact: true });
  const board = page.getByRole('button', { name: /Compare Board/ });
  await expect(board).toContainText('(3)', { timeout: 25000 });
  await first.press('Enter');
  await expect(first).toBeFocused();
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await expect(board).toBeDisabled();
  await page.getByRole('button', { name: 'Compare Beacon', exact: true }).click();
  await expect(board).toBeEnabled();
  await expect(board).toContainText('(2)');
  await board.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Asset Comparison' });
  await expect(dialog.getByRole('button', { name: 'Close comparison' })).toBeFocused();
  await expect(dialog.getByRole('heading', { level: 3 })).toHaveText(['Atlas', 'Beacon']);
  await expect(dialog.getByRole('row', { name: /Area & capacity/ })).toContainText('650 m²');
  await expect(dialog).not.toContainText('PRICE FIXTURE');
  await page.keyboard.press('Escape');
  await expect(board).toBeFocused();
});

test('owner portfolio reports inventory failure and retries while the public catalogue is pending', async ({ page }) => {
  await signInAsMock(page, MOCK_OWNER_EMPTY);
  await page.route(url => url.pathname.startsWith('/api/'), route => route.fulfill({ json: {} }));
  let finishCatalogue;
  const cataloguePending = new Promise(resolve => { finishCatalogue = resolve; });
  let catalogueReads = 0;
  await page.route(url => url.pathname === '/api/cms', async route => {
    catalogueReads += 1;
    await cataloguePending;
    await route.fulfill({ json: { properties: [] } });
  });

  let failInventory;
  const firstInventory = new Promise(resolve => { failInventory = resolve; });
  let reads = 0;
  await page.route('**/api/dashboard/inventory', async route => {
    reads += 1;
    if (reads === 1) {
      await firstInventory;
      return route.fulfill({ status: 503, json: { error: 'unavailable' } });
    }
    return route.fulfill({ json: { properties: ['Office suite', 'Retail space'].map((title, index) => ({
      id: `portfolio-fixture-${index}`, title, owner_id: MOCK_OWNER_EMPTY.id, pipeline_status: 'draft',
    })) } });
  });

  try {
    await gotoAndSettle(page, '/dashboard?role=owner');
    const firstProperty = page.getByRole('heading', { name: 'Add your first property' });
    await expect(page.getByText('Loading your listings…')).toBeVisible({ timeout: 25000 });
    await expect(firstProperty).toBeHidden();

    failInventory();
    await expect(page.getByRole('heading', { name: 'Unable to load your portfolio' })).toBeVisible();
    await expect(firstProperty).toBeHidden();
    await expect.poll(() => catalogueReads).toBe(1);
    await page.getByRole('button', { name: /Retry Loading Portfolio/i }).click({ timeout: 8000 });
    await expect(page.getByRole('button', { name: 'All (2)', exact: true })).toBeVisible();
    await expect(firstProperty).toBeHidden();
    expect(reads).toBe(2);
    expect(catalogueReads).toBe(1);
  } finally {
    failInventory();
    finishCatalogue();
  }
});

test('owner CSV exit returns to the workspace without navigating home', async ({ page }) => {
  await signInAsMock(page, MOCK_OWNER_EMPTY);
  await page.route(url => url.pathname.startsWith('/api/'), route => route.fulfill({ json: {} }));
  await page.route(url => url.pathname === '/api/cms', route => route.fulfill({ json: { properties: [] } }));
  await page.route('**/api/dashboard/inventory*', route => route.fulfill({ json: { properties: [] } }));
  await gotoAndSettle(page, '/dashboard?role=owner');
  const addProperty = page.getByRole('button', { name: /^Add Property/i }).first();
  await addProperty.click({ timeout: 25000 });
  await page.getByRole('button', { name: /More options/i }).click();
  await page.getByRole('button', { name: /Spreadsheet \(CSV\)/i }).click();
  await expect(page.getByRole('heading', { name: 'Upload CSV Portfolio' })).toBeVisible();

  const dialog = page.getByRole('dialog', { name: 'Upload CSV Portfolio' });
  const browse = dialog.getByRole('button', { name: 'Browse CSV File' });
  await expect(browse).toBeFocused();
  const choose = async csv => {
    const picking = page.waitForEvent('filechooser');
    await browse.press('Enter');
    const chooser = await picking;
    await chooser.setFiles({ name: 'owner.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  };
  await choose('Title,Location\nOffice,Makati,Extra');
  await expect(dialog.getByRole('alert')).toContainText('missing or extra cells');
  await expect(dialog.locator('#csv-upload')).toHaveValue('');
  await choose('Title,Location\nOffice,Makati');
  await expect(dialog.getByText('1 row loaded')).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: 'Row 1 Title' })).toHaveValue('Office');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  const exit = dialog.getByRole('button', { name: /Exit Importer/i });
  const save = dialog.getByRole('button', { name: 'Save drafts' });
  await exit.press('Shift+Tab');
  await expect(save).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(exit).toBeFocused();
  await exit.click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/);
  await expect(addProperty).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Upload CSV Portfolio' })).toBeHidden();
});

test('owner CSV shows row errors, accepts corrections and retries an unconfirmed batch', async ({ page, isMobile }, testInfo) => {
  await page.route('**/api/**', route => route.fulfill({ json: {} }));
  const ownerId = await signInOwnerFixture(page);
  await page.route('**/api/dashboard/inventory*', route => route.fulfill({ json: { properties: [] } }));
  const requests = [];
  await page.route('**/api/dashboard/bulk-insert', route => {
    const body = route.request().postDataJSON();
    requests.push(body);
    if (requests.length === 1) {
      return route.fulfill({ status: 400, json: { error: 'Check location on row 2.' } });
    }
    if (requests.length === 2) {
      return route.fulfill({ status: 409, json: { error: "Couldn't confirm all drafts for this import." } });
    }
    if (requests.length === 3) {
      return route.fulfill({ json: { success: true, count: 1, inserted: [{ id: 'only-one' }] } });
    }
    return route.fulfill({ json: {
      success: true, count: 2,
      inserted: body.properties.map((row, index) => ({
        ...row, id: `10000000-0000-4000-8000-00000000000${index}`, owner_id: ownerId,
        pipeline_status: 'draft', lifecycle_state: 'draft', creation_source: 'csv',
      })),
    } });
  });
  await gotoAndSettle(page, '/dashboard?role=owner');
  await page.getByRole('button', { name: /Add Property/i }).first().click({ timeout: 30000 });
  await page.getByRole('button', { name: /More options/i }).click();
  await page.getByRole('button', { name: /Spreadsheet \(CSV\)/i }).click();
  await page.getByRole('heading', { name: 'Upload CSV Portfolio' }).waitFor();
  const picker = page.locator('#csv-upload');
  const save = page.getByRole('button', { name: 'Save drafts', exact: true });
  await picker.setInputFiles({
    name: 'owner.csv', mimeType: 'text/csv',
    buffer: Buffer.from('Title,Location,Category\nNorth Office,Makati,Commercial\nSouth Office,,Commercial'),
  });
  await expect(page.getByText('2 rows loaded')).toBeVisible();
  await save.click({ timeout: 6000 });
  await expect.poll(() => requests.length).toBe(1);
  await page.getByText('Check location on row 2.', { exact: true }).first().waitFor();
  await page.screenshot({ path: testInfo.outputPath('validation.png'), scale: 'css' });
  const importer = page.getByRole('dialog', { name: /Upload CSV Portfolio/i });
  await expect(importer.getByRole('alert')).toContainText('Check location on row 2.');
  await expect(importer.getByRole('alert')).toBeInViewport({ ratio: 0.99 });
  await expect(save).toBeFocused();
  const location = importer.getByRole('textbox', { name: 'Row 2 Location', exact: true });
  await location.fill('Taguig');
  await expect(location).toBeInViewport({ ratio: 0.9 });
  if (isMobile) await expect.poll(() => importer.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);
  await save.click();
  await expect(importer.getByRole('alert')).toContainText("Couldn't confirm all drafts");
  expect(requests[1].properties[1].location).toBe('Taguig');
  expect(requests[1].importId).not.toBe(requests[0].importId);
  await expect(location).not.toBeEditable();
  await expect(picker).toBeDisabled();
  await save.click();
  await expect.poll(() => requests.length).toBe(3);
  await expect(save).toBeEnabled();
  await expect(importer.getByRole('alert')).toContainText("Couldn't confirm all drafts");
  await expect(location).not.toBeEditable();
  expect(requests[2]).toEqual(requests[1]);
  await save.click();
  await expect(importer).toBeHidden();
  expect(requests[3]).toEqual(requests[1]);
  await expect(page.getByText('South Office', { exact: true }).first()).toBeVisible();
});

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

const INBOX_THREAD = {
  id: 'inbox-recovery-e2e', propertyTitle: 'Harbor Office', status: 'accepted',
  myRole: 'owner', otherParty: 'Example Buyer', unreadCount: 2,
  lastMessage: 'Can we visit on Tuesday?', createdAt: '2026-12-11T10:30:00Z',
};

async function mockOwnerInbox(page, handleMessages) {
  await signInAsMock(page, MOCK_OWNER_EMPTY);
  await page.route('**/api/**', route => route.fulfill({ json: {} }));
  await page.route('**/api/dashboard/inventory*', route => route.fulfill({ json: { properties: [] } }));
  await page.route('**/api/deals', route => route.fulfill({ json: { deals: [INBOX_THREAD] } }));
  await page.route('**/api/viewing-appointments*', route => route.fulfill({ json: { appointments: [] } }));
  await page.route(`**/api/deals/${INBOX_THREAD.id}/messages*`, handleMessages);
}

test('Inbox return path matches the visible thread after switching, reload and Back', async ({ page, isMobile }, testInfo) => {
  const other = { ...INBOX_THREAD, id: 'second-thread', propertyTitle: 'Market Office', otherParty: 'Second Buyer' };
  const traffic = [];
  const respond = route => {
    const method = route.request().method();
    if (method === 'GET') traffic.push(new URL(route.request().url()).pathname);
    return route.fulfill({ json: method === 'GET' ? { messages: [] } : { success: true } });
  };
  await mockOwnerInbox(page, respond);
  await page.route('**/api/deals', route => route.fulfill({ json: { deals: [INBOX_THREAD, other] } }));
  await page.route(`**/api/deals/${other.id}/messages*`, respond);
  await gotoAndSettle(page, `/dashboard/inbox?source=qa&dealId=${INBOX_THREAD.id}#messages`);
  const firstHeading = page.getByRole('heading', { name: INBOX_THREAD.otherParty, exact: true });
  const secondHeading = page.getByRole('heading', { name: other.otherParty, exact: true });
  await expect(firstHeading).toBeVisible({ timeout: 20000 });
  const back = page.getByRole('button', { name: 'Back to leads' });
  if (isMobile) {
    await back.click();
    await expect(page).toHaveURL(url => !url.searchParams.has('dealId'));
  }
  const secondRow = page.getByRole('button', { name: /Market Office/ });
  await secondRow.click({ timeout: 7000 });
  await expect(secondHeading).toBeVisible();
  await expect(page.getByText('No messages to display.')).toBeVisible();
  const selected = new URL(page.url());
  expect(selected.searchParams.get('dealId')).toBe(other.id);
  expect(selected.searchParams.get('source')).toBe('qa');
  expect(selected.hash).toBe('#messages');
  await page.goBack();
  await expect(isMobile ? secondRow : firstHeading).toBeVisible();
  await expect(secondHeading).toBeHidden();
  await page.goForward();
  await expect(secondHeading).toBeVisible();
  await expect(page).toHaveURL(selected.href);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByText('No messages to display.')).toBeVisible({ timeout: 18000 });
  await page.screenshot({ path: testInfo.outputPath('reloaded-thread.png'), scale: 'css' });
  expect(traffic.at(-1)).toBe(`/api/deals/${other.id}/messages`);
  await expect(secondHeading).toBeVisible();
  if (isMobile) {
    await back.click();
    await expect(secondRow).toBeVisible();
    expect(new URL(page.url()).searchParams.has('dealId')).toBe(false);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(secondRow).toBeVisible({ timeout: 15000 });
  }
});

test('Inbox return path dismisses an unavailable link without opening another thread', async ({ page, isMobile }) => {
  const requests = [];
  await mockOwnerInbox(page, route => {
    requests.push(route.request().url());
    return route.fulfill({ json: { messages: [] } });
  });
  await gotoAndSettle(page, '/dashboard/inbox?source=qa&dealId=missing#messages');
  const notice = page.getByText('This conversation is unavailable.');
  await expect(notice).toBeVisible({ timeout: 20000 });
  await notice.getByRole('button', { name: 'Dismiss' }).click();
  await expect(notice).toBeHidden();
  await expect(page).toHaveURL(/\/dashboard\/inbox\?source=qa#messages$/);
  await expect(page.getByRole('button', { name: /Harbor Office/ })).toBeVisible();
  if (isMobile) {
    const drawer = page.getByRole('region', { name: 'Bottom Navigation Drawer' });
    const collapse = drawer.getByRole('button', { name: 'Collapse navigation bar' });
    const expand = drawer.getByRole('button', { name: 'Expand navigation bar' });
    await collapse.click();
    await expand.click();
    await expect(collapse).toBeVisible();
    await page.goBack();
    await expect(expand).toBeVisible();
    await expect(page).toHaveURL(/\/dashboard\/inbox\?source=qa#messages$/);
  }
  expect(requests).toEqual([]);
});

test('Workspace return path restores appointments after visiting Calendar', async ({ page, isMobile }, testInfo) => {
  await mockOwnerInbox(page, route => route.fulfill({ json: { messages: [] } }));
  await page.route('**/api/deals', route => route.fulfill({ json: { deals: [] } }));
  await page.route('**/api/crm/tasks*', route => route.fulfill({ json: { tasks: [] } }));
  await page.route('**/api/crm/contacts*', route => route.fulfill({ json: { contacts: [] } }));
  await page.route('**/api/calendar/events*', route => route.fulfill({ json: { events: [] } }));
  await mockAvailability(page);
  await gotoAndSettle(page, '/dashboard/inbox');
  const nav = page.getByRole('navigation', { name: 'Deal workspace' });
  await nav.getByRole('link', { name: 'CRM', exact: true }).click({ timeout: 20000 });
  const appointments = page.getByRole('button', { name: 'Appointments', exact: true });
  await appointments.click({ timeout: 30000 });
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('Appointments');
  const initial = page.viewportSize();
  for (const size of [isMobile ? { width: 320, height: 568 } : { width: 820, height: 780 }, initial]) {
    await page.setViewportSize(size);
    const views = page.getByRole('group', { name: 'CRM view' });
    const fits = await views.evaluate(group => {
      const buttons = [...group.querySelectorAll('button')];
      return buttons.length === 3 && buttons.every(button => {
        const rect = button.getBoundingClientRect();
        return rect.left >= 0 && rect.right <= innerWidth && rect.height >= 44
          && rect.y === buttons[0].getBoundingClientRect().y && button.scrollWidth <= button.clientWidth + 1;
      });
    });
    expect(fits, `CRM labels at ${size.width}px`).toBe(true);
  }
  const schedule = page.getByRole('heading', { name: 'Schedule', exact: true });
  await expect(schedule).toBeVisible();
  expect(new URL(page.url()).searchParams.get('tab')).toBe('appointments');
  await nav.getByRole('link', { name: 'Calendar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Calendar', exact: true })).toBeVisible({ timeout: 30000 });
  await expect(nav.getByRole('link', { name: 'Calendar', exact: true })).toHaveAttribute('aria-current', 'page');
  await page.goBack();
  await expect(page).toHaveURL(/\/dashboard\/crm\?tab=appointments$/);
  await expect(appointments).toHaveAttribute('aria-pressed', 'true', { timeout: 15000 });
  await expect(schedule).toBeVisible({ timeout: 15000 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(appointments).toHaveAttribute('aria-pressed', 'true', { timeout: 15000 });
  await expect(schedule).toBeVisible({ timeout: 15000 });
  await expect(heading).toHaveText('Appointments');
  await page.screenshot({ path: testInfo.outputPath('crm-reload.png'), scale: 'css', style: 'nextjs-portal { visibility: hidden !important; }' });
  const documentStart = await page.evaluate(() => performance.timeOrigin);
  await page.getByRole('button', { name: 'Tasks', exact: true }).click();
  await expect(page).toHaveURL(url => url.searchParams.get('tab') === 'tasks');
  await expect(page.getByRole('button', { name: 'Tasks', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.goBack();
  await expect(schedule).toBeVisible();
  await expect(appointments).toHaveAttribute('aria-pressed', 'true');
  await page.goForward();
  await expect(page.getByRole('button', { name: 'Tasks', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(heading).toHaveText('Tasks');
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStart);
  await page.getByRole('button', { name: 'Pipeline', exact: true }).click();
  await expect(heading).toHaveText('Deal pipeline');
  await expect(page).toHaveURL(/\/dashboard\/crm$/);
});

test.describe('CRM read recovery', () => {
  const unavailable = { status: 503, json: { error: 'Fixture temporarily offline' } };
  const task = { id: 'qa-task', title: 'Follow up with Harbor Office', status: 'todo', priority: 'normal' };

  test.beforeEach(async ({ page }) => {
    await mockOwnerInbox(page, route => route.fulfill({ json: { messages: [] } }));
    await mockAvailability(page);
    await page.route('**/api/crm/contacts*', route => route.fulfill({ json: { contacts: [] } }));
    await page.route('**/api/crm/tasks*', route => route.fulfill({ json: { tasks: [] } }));
    await page.route('**/api/calendar/events*', route => route.fulfill({ json: { events: [] } }));
  });

  test('failed deals and viewings do not report zero totals or an empty schedule', async ({ page }, info) => {
    let offline = true;
    await page.route('**/api/deals', route => route.fulfill(offline ? unavailable : { json: { deals: [INBOX_THREAD] } }));
    await page.route('**/api/viewing-appointments*', route => route.fulfill(offline ? unavailable : { json: { appointments: [
      { id: 'qa-viewing', propertyTitle: 'Harbor viewing', scheduledAt: new Date(Date.now() + 3600000).toISOString(), status: 'confirmed' },
    ] } }));
    await gotoAndSettle(page, '/dashboard/crm?tab=appointments');
    await expect(page.getByRole('heading', { name: 'Schedule', exact: true })).toBeVisible({ timeout: 20000 });
    const metrics = page.getByRole('region', { name: 'Pipeline metrics' });
    await page.screenshot({ path: info.outputPath('failed-reads.png'), fullPage: true, scale: 'css' });
    await expect(metrics.getByText('0', { exact: true })).toHaveCount(0);
    await expect(metrics.getByText(/No closed deals|No priced listings/)).toHaveCount(0);
    await expect(page.getByText('Nothing scheduled yet.')).toHaveCount(0);
    await expect(page.getByRole('alert').filter({ hasText: /deals.*viewings/i })).toBeVisible();
    offline = false;
    await page.getByRole('button', { name: 'Retry CRM' }).click();
    await expect(page.getByText('Harbor viewing', { exact: true })).toBeVisible();
    await expect(metrics.getByText('1', { exact: true })).toHaveCount(2);
  });

  test('partial contacts keep known deals and prevent an incomplete export', async ({ page }, info) => {
    let offline = true;
    await page.route('**/api/crm/contacts*', route => route.fulfill(offline ? unavailable : { json: { contacts: [] } }));
    await gotoAndSettle(page, '/dashboard/crm');
    await expect(page.getByText('Harbor Office', { exact: true }).first()).toBeVisible({ timeout: 20000 });
    await page.locator('summary').filter({ hasText: 'More' }).click();
    const download = page.getByRole('button', { name: 'Export CSV' });
    await page.screenshot({ path: info.outputPath('partial-contacts.png'), scale: 'css' });
    await expect(download).toBeDisabled();
    await page.locator('summary').filter({ hasText: 'More' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'imported leads' })).toBeVisible();
    const firstStage = page.getByRole('heading', { name: 'New Inquiry', exact: true }).locator('..');
    await expect(firstStage.getByText('0', { exact: true })).toHaveCount(0);
    offline = false;
    await page.getByRole('button', { name: 'Retry CRM' }).click();
    await expect(firstStage.getByText('0', { exact: true })).toBeVisible();
    await page.locator('summary').filter({ hasText: 'More' }).click();
    await expect(download).toBeEnabled();
  });

  test('task errors preserve the draft and do not claim there are no tasks', async ({ page, isMobile }, info) => {
    let offline = true;
    await page.route('**/api/crm/tasks*', route => route.fulfill(offline ? unavailable : { json: { tasks: [task] } }));
    await gotoAndSettle(page, '/dashboard/crm?tab=tasks');
    await expect(page.getByText("Couldn't load your tasks.")).toBeVisible({ timeout: 20000 });
    await page.screenshot({ path: info.outputPath('task-error.png'), scale: 'css', style: 'nextjs-portal { visibility: hidden !important; }' });
    await expect(page.getByText(/0 open|Nothing on your list/)).toHaveCount(0);
    const retry = page.getByRole('button', { name: 'Retry tasks' });
    await expect(retry).toBeInViewport({ ratio: 0.99 });
    expect(await retry.evaluate(button => {
      const box = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    })).toBe(true);
    const input = page.getByRole('textbox', { name: 'Task title' });
    await input.fill('Keep this draft');
    await expect(page.getByRole('button', { name: 'Add task' })).toBeDisabled();
    offline = false;
    if (isMobile) await retry.tap({ timeout: 5000 });
    else await retry.press('Enter');
    await expect(page.getByText(task.title)).toBeVisible();
    await expect(input).toHaveValue('Keep this draft');
    await expect(page.getByText('1 open')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add task' })).toBeEnabled();
  });

  test('a pending or failed event feed cannot appear as an empty schedule', async ({ page }, info) => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    let offline = true;
    await page.route('**/api/calendar/events*', async route => {
      await gate;
      await route.fulfill(offline ? unavailable : { json: { events: [] } });
    });
    await gotoAndSettle(page, '/dashboard/crm?tab=appointments');
    await expect(page.getByRole('heading', { name: 'Schedule', exact: true })).toBeVisible({ timeout: 20000 });
    await page.screenshot({ path: info.outputPath('pending-events.png'), fullPage: true, scale: 'css' });
    const empty = page.getByText('Nothing scheduled yet.');
    const showedEmpty = await empty.isVisible();
    release();
    expect(showedEmpty).toBe(false);
    await expect(page.getByRole('alert').filter({ hasText: 'events' })).toBeVisible();
    await expect(empty).toHaveCount(0);
    offline = false;
    await page.getByRole('button', { name: 'Retry schedule' }).click();
    await expect(empty).toBeVisible();
  });
});

test('Inbox list retry preserves the requested conversation', async ({ page }) => {
  let available = false;
  await mockOwnerInbox(page, route => route.fulfill({
    json: route.request().method() === 'GET' ? { messages: [] } : { success: true },
  }));
  await page.route('**/api/deals', route => available
    ? route.fulfill({ json: { deals: [INBOX_THREAD] } })
    : route.fulfill({ status: 503, json: { error: 'Unavailable' } }));
  await gotoAndSettle(page, `/dashboard/inbox?dealId=${INBOX_THREAD.id}`);
  const retry = page.getByRole('button', { name: 'Retry inbox' });
  await expect(retry).toBeInViewport({ timeout: 9000 });
  await expect(page.getByText('No active conversations.')).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Inbox view' })).not.toContainText('(0)');
  available = true;
  await retry.click();
  await expect(page.getByText('No messages to display.')).toBeInViewport();
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeEditable();
});

test('Inbox keeps a failed thread unread and supports keyboard recovery', async ({ page, isMobile }, testInfo) => {
  let available = false;
  const receipts = [];
  await mockOwnerInbox(page, route => {
    if (route.request().method() === 'PATCH') {
      receipts.push(available);
      return route.fulfill({ json: { success: true } });
    }
    if (!available) return route.fulfill({ status: 503, json: { error: 'Conversation unavailable.' } });
    return route.fulfill({ json: { messages: [
      { id: 'msg-1', sender_role: 'buyer', body: 'Tuesday at noon works.', created_at: INBOX_THREAD.createdAt },
    ] } });
  });
  await gotoAndSettle(page, '/dashboard/inbox');
  const count = page.getByText('2 unread', { exact: true });
  const row = page.getByRole('button', { name: /Harbor Office/i });
  await expect(count).toBeVisible({ timeout: 20000 });
  await row.press('Enter');
  await expect(page.getByText('Conversation unavailable.')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('unavailable.png'), scale: 'css' });
  await expect(count).toBeAttached();
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeDisabled();
  expect(receipts).toEqual([]);
  const retry = page.getByRole('button', { name: 'Retry conversation' });
  await expect(retry).toBeInViewport({ ratio: 0.9, timeout: 3000 });
  available = true;
  await retry.press('Enter');
  await expect(page.getByText('Tuesday at noon works.')).toBeInViewport();
  await expect.poll(() => receipts.length).toBe(1);
  await expect(count).toHaveCount(0);
  if (isMobile) {
    await page.getByRole('button', { name: /Back to leads/i }).click();
    await expect(row).toBeFocused();
  }
});

test('Inbox deep link waits for the read receipt and retains a rejected message', async ({ page }, testInfo) => {
  const attempts = [];
  let receipt;
  await mockOwnerInbox(page, route => {
    const method = route.request().method();
    if (method === 'GET') return route.fulfill({ json: { messages: [
      { id: 'msg-2', sender_role: 'buyer', body: 'Is parking available?', created_at: INBOX_THREAD.createdAt },
    ] } });
    if (method === 'PATCH') {
      receipt = route;
      return;
    }
    const { body } = route.request().postDataJSON();
    attempts.push(body);
    if (attempts.length === 1) return route.fulfill({ status: 503, json: { error: 'Unavailable' } });
    return route.fulfill({ json: { message: {
      id: 'msg-3', sender_id: MOCK_OWNER_EMPTY.id, body, created_at: INBOX_THREAD.createdAt,
    } } });
  });
  await gotoAndSettle(page, `/dashboard/inbox?dealId=${INBOX_THREAD.id}`);
  await expect(page.getByText('Is parking available?')).toBeVisible({ timeout: 20000 });
  await expect.poll(() => Boolean(receipt)).toBe(true);
  await expect(page.getByText('2 unread', { exact: true })).toBeAttached();
  await receipt.fulfill({ status: 503, json: { error: 'Unavailable' } });
  const input = page.getByRole('textbox', { name: 'Message', exact: true });
  const draft = 'Yes, there is visitor parking.';
  await input.fill(draft);
  await input.press('Enter');
  await expect.poll(() => attempts.length).toBe(1);
  await expect(input).toBeEditable();
  await expect(input).toHaveValue(draft);
  await page.screenshot({ path: testInfo.outputPath('rejected.png'), scale: 'css' });
  await expect(page.getByText('2 unread', { exact: true })).toBeAttached();
  await expect(page.getByRole('alert').filter({ hasText: /message/i })).toBeInViewport({ timeout: 3000 });
  await expect(input).toBeFocused();
  const send = page.getByRole('button', { name: 'Send', exact: true });
  await expect(send).toBeInViewport({ ratio: 0.99 });
  await send.click({ timeout: 4000 });
  await expect(page.getByText(draft, { exact: true })).toBeVisible();
  await expect(input).toHaveValue('');
  expect(attempts).toEqual([draft, draft]);
});

test('Inbox leaving a slow thread avoids a read receipt and keeps actions reachable', async ({ page, isMobile }, testInfo) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 568 });
  const other = { ...INBOX_THREAD, id: 'second-inbox-e2e', propertyTitle: 'Central Office', unreadCount: 0 };
  let firstRequest;
  const receipts = [];
  await mockOwnerInbox(page, route => {
    if (route.request().method() === 'GET') {
      firstRequest = route;
      return;
    }
    receipts.push(route.request().method());
    return route.fulfill({ json: { success: true } });
  });
  await page.route('**/api/deals', route => route.fulfill({ json: { deals: [INBOX_THREAD, other] } }));
  await page.route(`**/api/deals/${other.id}/messages*`, route => route.fulfill({
    json: route.request().method() === 'GET' ? { messages: [] } : { success: true },
  }));
  await gotoAndSettle(page, '/dashboard/inbox');
  const first = page.getByRole('button', { name: /Harbor Office/i });
  await first.press('Space', { timeout: 20000 });
  await expect.poll(() => Boolean(firstRequest)).toBe(true);
  await expect(page.getByText('Loading conversation…')).toBeInViewport();
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeDisabled();
  if (isMobile) await page.getByRole('button', { name: /Back to leads/i }).click();
  await page.getByRole('button', { name: /Central Office/i }).click();
  await expect(page.getByText('No messages to display.')).toBeInViewport();
  await firstRequest.fulfill({ json: { messages: [] } });
  await expect(page.getByText('Verified Advisor Active')).toHaveCount(0);
  const actions = page.getByRole('button', { name: 'More actions', exact: true });
  await actions.click({ timeout: 5000 });
  await page.getByRole('button', { name: 'Vault availability' }).click({ timeout: 5000 });
  await expect(page.getByText(/Spatial Vault is unavailable/)).toBeVisible();
  await page.getByRole('button', { name: 'Dismiss vault notice' }).click();
  await actions.click();
  await page.getByRole('button', { name: /Exchange contacts/i }).click({ timeout: 5000 });
  await page.getByRole('button', { name: 'Cancel', exact: true }).click({ timeout: 5000 });
  await expect(page.getByRole('heading', { name: 'Example Buyer', exact: true })).toBeInViewport();
  await expect(page.getByTitle(other.propertyTitle, { exact: true })).toBeInViewport({ ratio: 0.95 });
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Local draft');
  const send = page.getByRole('button', { name: 'Send', exact: true });
  await send.click({ trial: true, timeout: 5000 });
  await page.screenshot({ path: testInfo.outputPath('composer.png'), scale: 'css' });
  if (isMobile) {
    const drawer = page.getByRole('region', { name: 'Bottom Navigation Drawer' });
    const aboveDrawer = async () => {
      const button = await send.boundingBox();
      return button.y + button.height <= (await drawer.boundingBox()).y;
    };
    await expect.poll(aboveDrawer).toBe(true);
    await drawer.getByRole('button', { name: 'Collapse navigation bar' }).click();
    await expect.poll(aboveDrawer).toBe(true);
    await send.click({ trial: true, timeout: 5000 });
    await page.getByRole('button', { name: /Back to leads/i }).click();
  }
  await expect(first).toHaveAccessibleName(/2 unread/);
  expect(receipts).toEqual([]);
});

test('Inbox layout centers shortcuts and keeps conversation tools out of the message history', async ({ page, isMobile }, testInfo) => {
  const capture = name => page.screenshot({
    path: testInfo.outputPath(`${name}.png`), scale: 'css', style: 'nextjs-portal { visibility: hidden !important; }',
  });
  const writes = [];
  await mockOwnerInbox(page, route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { messages: [
      { id: 'msg-1', sender_role: 'buyer', body: 'Is Harbor Office available next week?', created_at: '2026-12-11T02:30:00Z' },
      { id: 'msg-2', sender_id: MOCK_OWNER_EMPTY.id, body: 'Yes. Would you like to see it?', created_at: '2026-12-11T02:32:00Z' },
      { id: 'msg-3', sender_role: 'buyer', body: INBOX_THREAD.lastMessage, created_at: '2026-12-11T02:33:00Z' },
    ] } });
    if (route.request().method() !== 'PATCH') writes.push(route.request().method());
    return route.fulfill({ json: { success: true } });
  });
  await page.route('**/api/ai/counter-offer', route => route.fulfill({ json: { suggestion: 'How about Tuesday?' } }));
  await gotoAndSettle(page, '/dashboard/inbox');
  const nav = page.getByRole('navigation', { name: 'Deal workspace' });
  await expect(page.getByText('2 unread', { exact: true })).toBeVisible({ timeout: 20000 });
  await expect(nav.getByRole('link', { name: /Inbox/ })).toHaveAttribute('aria-current', 'page');
  const initial = page.viewportSize();
  for (const size of [isMobile ? { width: 320, height: 568 } : { width: 820, height: 780 }, initial]) {
    await page.setViewportSize(size);
    const labels = await nav.getByRole('link').evaluateAll(links => links.map(link => {
      const box = link.getBoundingClientRect();
      const label = link.querySelector('span');
      const title = label.getBoundingClientRect();
      const icon = link.querySelector('svg').getBoundingClientRect();
      const centered = rect => Math.abs(rect.x + rect.width / 2 - (box.x + box.width / 2)) < 1;
      return {
        name: label.textContent,
        fits: title.x >= box.x && title.right <= box.right && title.height < 20,
        centered: centered(title) && centered(icon),
      };
    }));
    expect(labels).toEqual(['Workspace', 'Inbox', 'CRM', 'Calendar'].map(name => ({ name, fits: true, centered: true })));
  }
  await capture('navigation');
  await page.getByRole('button', { name: /Harbor Office/i }).click();
  const history = page.getByRole('region', { name: 'Messages' });
  await expect(history.getByText(INBOX_THREAD.lastMessage)).toBeInViewport();
  const more = page.getByRole('button', { name: 'More actions' });
  await expect(more).toBeInViewport({ ratio: 0.99 });
  await expect(page.getByRole('heading', { name: 'Inbox', level: 1 })).toHaveCount(1);
  await capture('reading');
  await expect(page.getByRole('button', { name: 'Request live viewing' })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'End conversation' })).toHaveCount(0);
  const input = page.getByRole('textbox', { name: 'Message', exact: true });
  await input.fill('Tuesday works.');
  const send = page.getByRole('button', { name: 'Send', exact: true });
  await send.click({ trial: true });
  await expect(more).toBeInViewport({ ratio: 0.99 });
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  expect(Math.abs((await send.boundingBox()).y - (await input.boundingBox()).y)).toBeLessThan(4);
  await expect(input).toHaveCSS('border-top-width', '0px');
  await capture('thread');
  await more.click();
  const menu = page.getByRole('dialog', { name: 'More actions' });
  await expect(menu.getByRole('button', { name: 'Download copy' })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Block account' })).toBeVisible();
  await capture('actions');
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  const plus = page.getByRole('button', { name: 'Add to message' });
  await plus.click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Attach file' }).click();
  await (await chooser).setFiles([]);
  await plus.click();
  await page.getByRole('button', { name: 'Draft counter-offer' }).click();
  await expect(input).toHaveValue('Tuesday works. How about Tuesday?');
  expect(writes).toEqual([]);
});

for (const role of ['buyer', 'broker']) {
  test(`Inbox layout shows ${role} shortcuts and keeps withdrawn conversations read-only`, async ({ page, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 320, height: 568 });
    await signInAsMock(page, { ...MOCK_OWNER_EMPTY, role, tags: [role], primaryMode: role, active_roles: [role] });
    await page.route('**/api/**', route => route.fulfill({ json: {} }));
    await page.route('**/api/dashboard/inventory*', route => route.fulfill({ json: { properties: [] } }));
    const deal = { ...INBOX_THREAD, status: 'withdrawn', myRole: role, unreadCount: 0 };
    await page.route('**/api/deals', route => route.fulfill({ json: { deals: [deal] } }));
    await page.route(`**/api/deals/${deal.id}/messages*`, route => route.fulfill({
      json: route.request().method() === 'GET' ? { messages: [] } : { success: true },
    }));
    await gotoAndSettle(page, '/dashboard/inbox');
    const nav = page.getByRole('navigation', { name: 'Deal workspace' });
    const destinations = role === 'buyer' ? ['Workspace', 'Inbox', 'Calendar'] : ['Workspace', 'Inbox', 'CRM', 'Calendar'];
    await expect(nav.getByRole('link')).toHaveText(destinations, { timeout: 15000 });
    await page.getByRole('button', { name: /^History \(/i }).click();
    await page.getByRole('button', { name: /^Closed \(/i }).click();
    await page.getByRole('button', { name: /Harbor Office/ }).click({ timeout: 6000 });
    await expect(page.getByText('No messages to display.')).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeDisabled({ timeout: 1500 });
    await expect(page.getByRole('button', { name: 'Request live viewing' })).toHaveCount(0);
    await page.getByRole('button', { name: 'More actions' }).click();
    const menu = page.getByRole('dialog', { name: 'More actions' });
    await expect(menu.getByRole('button', { name: 'Download copy' })).toBeVisible();
    await expect(menu.getByRole('button', { name: 'Report a problem' })).toBeVisible();
    await expect(menu.getByRole('button', { name: 'Exchange contacts' })).toHaveCount(0);
  });
}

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
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/calendar/events**', route => route.fulfill({ json: { events: [] } }));
  });

  test('calendar day and hour keyboard entry preserves date, time and focus', async ({ page }) => {
    await signInAsMock(page, MOCK_OWNER_EMPTY);
    await mockAvailability(page);
    await page.route('**/api/viewing-appointments', route => route.fulfill({ json: { appointments: [] } }));
    let savedEvent;
    await page.route('**/api/calendar/events**', route => {
      if (route.request().method() === 'POST') {
        savedEvent = { ...route.request().postDataJSON(), id: 'event-fixture', kind: 'event' };
        return route.fulfill({ json: { event: savedEvent } });
      }
      return route.fulfill({ json: { events: savedEvent ? [savedEvent] : [] } });
    });
    await gotoAndSettle(page, '/dashboard/calendar?view=month&date=2026-12-08');
    const day = page.getByRole('button', { name: 'New event on Tuesday, December 8', exact: true });
    await expect(day).toHaveAttribute('tabindex', '0', { timeout: 25000 });
    const otherDay = page.getByRole('button', { name: 'New event on Wednesday, December 9', exact: true });
    await day.press('ArrowRight');
    await expect(otherDay).toBeFocused();
    await otherDay.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'New event' });
    const title = dialog.getByRole('textbox', { name: 'Event title' });
    await expect(title).toBeFocused();
    await expect(dialog.getByLabel('Date', { exact: true })).toHaveValue('2026-12-09');
    await expect(dialog.getByLabel('Start', { exact: true })).toHaveValue('09:00');
    await title.press('Escape');
    await expect(otherDay).toBeFocused();

    const week = page.getByRole('button', { name: 'Week', exact: true });
    await week.click();
    await expect(week).toHaveAttribute('aria-pressed', 'true');
    const hours = page.getByRole('group', { name: /^Calendar hours/ });
    await expect(hours.getByRole('button', { name: /^New event on/ })).toHaveCount(168);
    await expect(hours.locator('button[tabindex="0"]')).toHaveCount(1);
    const initialSlot = hours.locator('button[tabindex="0"]');
    await initialSlot.press('ArrowDown');
    await initialSlot.press('ArrowRight');
    const slot = hours.getByRole('button', { name: 'New event on Wednesday, December 9 at 10:00 AM', exact: true });
    await expect(slot).toBeFocused();
    await slot.press('Enter');
    await expect(title).toBeFocused();
    await expect(dialog.getByLabel('Date', { exact: true })).toHaveValue('2026-12-09');
    await expect(dialog.getByLabel('Start', { exact: true })).toHaveValue('10:00');
    await expect(dialog.getByLabel('End', { exact: true })).toHaveValue('11:00');
    await title.fill('Calendar fixture visit');
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(slot).toBeFocused();
    await expect(hours.getByRole('button', { name: /Calendar fixture visit/ })).toBeVisible();
    expect(savedEvent.title).toBe('Calendar fixture visit');

    await page.getByRole('button', { name: 'Month', exact: true }).click();
    await page.getByRole('button', { name: /Calendar fixture visit/ }).click();
    await expect(page.getByRole('dialog', { name: 'Edit event' })).toBeVisible();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByRole('button', { name: /Calendar fixture visit/ })).toBeFocused();
  });

  test('midnight boundaries keep the final hour and all-day entries on the correct days', async ({ page }) => {
    await signInAsMock(page, MOCK_OWNER_EMPTY);
    await mockAvailability(page);
    await page.route('**/api/viewing-appointments', route => route.fulfill({ json: { appointments: [] } }));
    const events = [
      { id: 'one', title: 'One day', allDay: true, startsAt: '2026-12-07T00:00:00', endsAt: '2026-12-08T00:00:00' },
      { id: 'two', title: 'Two days', allDay: true, startsAt: '2026-12-09T00:00:00', endsAt: '2026-12-11T00:00:00' },
      { id: 'zero', title: 'Midnight reminder', startsAt: '2026-12-08T00:00:00', endsAt: '2026-12-08T00:00:00' },
      { id: 'prior', title: 'Previous range', startsAt: '2026-11-28T23:00:00', endsAt: '2026-11-29T00:00:00' },
    ];
    await page.route('**/api/calendar/events**', route => {
      if (route.request().method() === 'POST') {
        const event = { ...route.request().postDataJSON(), kind: 'event', id: 'late' };
        events.push(event);
        return route.fulfill({ json: { event } });
      }
      if (route.request().method() === 'PATCH') {
        const id = new URL(route.request().url()).pathname.split('/').pop();
        const event = events.find(item => item.id === id);
        Object.assign(event, route.request().postDataJSON());
        return route.fulfill({ json: { event } });
      }
      return route.fulfill({ json: { events } });
    });
    await gotoAndSettle(page, '/dashboard/calendar?view=month&date=2026-12-08');
    const button = name => page.getByRole('button', { name, exact: true });
    await expect(button('Month')).toHaveAttribute('aria-pressed', 'true', { timeout: 45000 });
    await expect(page.getByText('One day', { exact: true }).first()).toBeVisible();
    for (const view of ['Month', 'Week']) {
      if (view === 'Week') await button(view).click();
      await expect(page.getByText('Loading…', { exact: true })).toBeHidden();
      await expect.soft(page.getByText('One day', { exact: true }), view).toHaveCount(1, { timeout: 1500 });
      await expect.soft(page.getByText('Two days', { exact: true }), view).toHaveCount(2, { timeout: 1500 });
      await expect(page.getByText('Midnight reminder', { exact: true })).toHaveCount(1);
    }
    await button('New event on Tuesday, December 8 at 11:00 PM').press('Enter');
    const dialog = page.getByRole('dialog', { name: 'New event' });
    await dialog.getByRole('textbox', { name: 'Event title' }).fill('Late visit');
    await expect(dialog.getByLabel('Start', { exact: true })).toHaveValue('23:00');
    await expect(dialog.getByLabel('End', { exact: true })).toHaveValue('00:00');
    await expect(dialog.getByLabel('End date', { exact: true })).toHaveValue('2026-12-09');
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(dialog).toBeHidden();
    const late = events.find(event => event.id === 'late');
    expect(Date.parse(late.endsAt) - Date.parse(late.startsAt)).toBe(3600000);
    const lateVisit = page.getByRole('button', { name: '11:00 PM Late visit', exact: true });
    await expect(lateVisit).toHaveCount(1);
    await lateVisit.click();
    const editor = page.getByRole('dialog', { name: 'Edit event' });
    const allDay = editor.getByRole('checkbox', { name: 'All day' });
    await allDay.check();
    await expect(editor.getByLabel('Last day', { exact: true })).toHaveCount(0);
    await allDay.uncheck();
    await expect(editor.getByLabel('End date', { exact: true })).toHaveValue('2026-12-09');
    await editor.getByRole('textbox', { name: 'Event title' }).fill('Updated late visit');
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(editor).toBeHidden();
    expect(Date.parse(late.endsAt) - Date.parse(late.startsAt)).toBe(3600000);
    await button('Agenda').click();
    await expect(page.getByText('Updated late visit', { exact: true })).toBeVisible();
    await expect(page.getByText('Previous range', { exact: true })).toHaveCount(0);
    await page.getByText('Two days', { exact: true }).click();
    await expect(editor.getByLabel('Last day', { exact: true })).toHaveValue('2026-12-10');
    await allDay.uncheck();
    await allDay.check();
    await editor.getByRole('textbox', { name: 'Event title' }).fill('Updated two days');
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(editor).toBeHidden();
    await button('Month').click();
    await expect(page.getByText('Updated two days', { exact: true })).toHaveCount(2);
  });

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

  test('Agenda shows an empty range only after both schedule reads succeed', async ({ page }) => {
    await signInAsMock(page, MOCK_OWNER_EMPTY);
    await mockAvailability(page);
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    let fail = true;
    await page.route('**/api/viewing-appointments', route => route.fulfill({ json: { appointments: [] } }));
    await page.route('**/api/calendar/events**', async route => {
      await gate;
      return route.fulfill(fail
        ? { status: 503, json: { error: 'Unavailable' } }
        : { json: { events: [] } });
    });
    const pending = page.getByRole('status').filter({ hasText: 'Loading…' });
    const empty = page.getByText('Nothing scheduled in this range.', { exact: true });
    try {
      await gotoAndSettle(page, '/dashboard/calendar?view=agenda');
      await expect(page.getByRole('button', { name: 'Agenda', pressed: true })).toBeVisible({ timeout: 25000 });
      await expect(pending).toBeVisible();
      await expect(empty).toBeHidden();
    } finally {
      release();
    }
    const notice = page.getByRole('alert').filter({ hasText: "Couldn't load your events" });
    await expect(notice).toBeVisible();
    await expect(empty).toBeHidden();
    fail = false;
    await notice.getByRole('button', { name: 'Retry' }).click();
    await expect(empty).toBeVisible();
    await expect(pending).toBeHidden();
    await expect(notice).toBeHidden();

    let releaseViewings;
    const nextRangeGate = new Promise(resolve => { releaseViewings = resolve; });
    await page.route('**/api/viewing-appointments', async route => {
      await nextRangeGate;
      return route.fulfill({ json: { appointments: [] } });
    });
    try {
      await page.getByRole('button', { name: 'Next', exact: true }).click();
      await expect(pending).toBeVisible();
      await expect(empty).toBeHidden();
    } finally {
      releaseViewings();
    }
    await expect(empty).toBeVisible();
    await expect(pending).toBeHidden();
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
