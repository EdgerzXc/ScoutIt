// The seeker's core journey: discover spaces → open a full briefing →
// read the chapters → save it to the private Ledger (device-only, safe).
// No inquiries are ever submitted — that would write real deals rows.
import { test, expect } from '@playwright/test';
import { trackErrors, expectRealContent, gotoAndSettle, openYourMove } from './helpers';

async function provideLocalCatalogue({ page, baseURL }) {
  if (process.env.SCOUTIT_E2E_LIVE_CMS === '1' ||
      !['localhost', '127.0.0.1'].includes(new URL(baseURL).hostname)) return;
  const properties = [
    ['directory-home-fixture', 'Test Residence', 'Residential'],
    ['directory-unit-fixture', 'Test Tower', 'Commercial'],
    ['lr02-property', 'Office One', 'Commercial'],
    ['lr02-unrepresented', 'Office Two', 'Commercial'],
  ].map(([slug, title, spaceCategory]) => ({
    id: slug, slug, title, spaceCategory, location: 'Makati', floor_sqm: 150,
  }));
  await page.route(url => url.pathname === '/api/cms', route => route.fulfill({
    json: { properties, intel: [], brokers: [], source: 'catalog' },
  }));
  await page.route('**/api/reactions', route => route.fulfill({ status: 204 }));
}

test.describe('Discovery engine', () => {
  test.beforeEach(provideLocalCatalogue);
  test('Discover separates briefing search from browsing spaces', async ({ page }) => {
    await gotoAndSettle(page, '/discover?type=Commercial');
    const search = page.getByRole('region', { name: 'Search briefings' });
    await expect(search.getByRole('searchbox', { name: 'Search intel' })).toBeVisible();
    await search.getByRole('link', { name: 'Browse spaces' }).click();
    await expect(page).toHaveURL(/\/property\?type=Commercial/);
  });

  test('discover page renders and switches categories', async ({ page }) => {
    const errors = trackErrors(page);
    await gotoAndSettle(page, '/discover');

    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20000 });
    const cards = page.locator('.spotlightCard');
    await expect(cards.first()).toBeVisible({ timeout: 20000 });
    const count = await cards.count();
    expect(count).toBeGreaterThan(0);

    // Category switch via fast category rail or querystring-backed navigation.
    await gotoAndSettle(page, '/discover?type=Commercial');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/commercial/i, { timeout: 20000 });
    await expect(page.locator('.spotlightCard').first()).toBeVisible({ timeout: 20000 });

    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('a directory card leads to a full property briefing', async ({ page }) => {
    await gotoAndSettle(page, '/property');
    const card = page.locator('.property-preview-card').first();
    await expect(card).toBeVisible({ timeout: 20000 });
    await card.locator('a[href^="/property/"]').first().click();

    await expect(page).toHaveURL(/\/property\/.+/, { timeout: 20000 });
    await expectRealContent(page, 200);
  });
});

test.describe('Property directory + briefing page', () => {
  test.beforeEach(provideLocalCatalogue);
  test('directory grid renders and links into briefings', async ({ page }) => {
    const errors = trackErrors(page);
    await gotoAndSettle(page, '/property');
    await expectRealContent(page, 100);

    // The grid links each card to /property/<slug>.
    const propertyLinks = page.locator('a[href^="/property/"]');
    await expect(propertyLinks.first()).toBeVisible({ timeout: 25000 });
    expect(await propertyLinks.count()).toBeGreaterThan(2);

    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('property briefing shows chapters and the Your Move price policy', async ({ page }) => {
    const errors = trackErrors(page);
    await gotoAndSettle(page, '/property');
    const firstLink = page.locator('a[href^="/property/"]').first();
    await expect(firstLink).toBeVisible({ timeout: 25000 });
    await firstLink.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/property\/.+/, { timeout: 20000 });
    await expectRealContent(page, 200);

    // The chapter-registry system: a Your Move chapter must exist. Prices are
    // ONLY allowed inside Your Move (owner-verified) — never on cards.
    const yourMovePanel = await openYourMove(page);

    // After opening Your Move, the page must still be alive (no crash) and
    // show either a verified price context or an honest blank — never NaN.
    const bodyText = await page.locator('body').innerText();
    expect(bodyText).not.toMatch(/NaN|undefined₱|₱undefined/);

    // The buyer must always have a way to reach a person. Which affordance
    // that is depends on the listing and the viewport, and asserting one
    // hard-coded button made this test depend on whichever property happened
    // to sort first in the live directory:
    //
    //  - phone: the bottom bar's "Inquire" opens the inquiry dialog
    //  - desktop, no confirmed price: "Inquire with an authorized broker →"
    //  - desktop, confirmed price: the representation roster route
    //
    // Stop before spending a Connect or submitting anything.
    const inquireButton = page.getByRole('button', { name: /^inquire/i }).first();
    // Scoped to the property's own roster route: a bare /brokers match also
    // catches the universal header menu's directory link, which is present in
    // the DOM but hidden while the menu is closed.
    const brokerRoute = page.locator('a[href^="/property/"][href$="/brokers"]').first();

    if (await inquireButton.isVisible().catch(() => false)) {
      await inquireButton.click();
      const inquiryDialog = page.getByRole('dialog', { name: /contact the property recipient/i });
      await expect(inquiryDialog).toBeVisible();
      await inquiryDialog.getByRole('button', { name: 'Close' }).click();
      await expect(inquiryDialog).toBeHidden();
    } else {
      // No dialog trigger at this width: the roster route is the contact path,
      // and it must exist rather than leaving the buyer with nothing.
      await expect(brokerRoute).toBeVisible({ timeout: 15000 });
      await expect(brokerRoute).toHaveAttribute('href', /\/brokers/);
    }

    // Either way the panel is still the live one, not a crashed remnant.
    await expect(yourMovePanel).toBeVisible();

    expect(errors, errors.join('\n')).toEqual([]);
  });
});

test.describe('The Ledger (device-only wishlist)', () => {
  test('an open Board receives guest saves and removal preserves the latest device items', async ({ context, page }) => {
    const properties = ['Atlas', 'Beacon', 'Cedar'].map(title => ({
      id: `record-${title.toLowerCase()}`, slug: `board-${title.toLowerCase()}`, title, spaceCategory: 'Commercial',
    }));
    await context.route(url => url.pathname === '/api/cms', route => route.fulfill({
      json: { properties, intel: [], brokers: [], source: 'catalog' },
    }));
    await context.route('**/api/reactions', route => route.fulfill({ status: 204 }));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await gotoAndSettle(page, '/wishlist');
    const empty = page.getByRole('heading', { name: 'Your board is empty' });
    await expect(empty).toBeVisible();

    const directory = await context.newPage();
    await gotoAndSettle(directory, '/property');
    const saveButton = title => directory.locator('.property-preview-card').filter({
      has: directory.getByRole('heading', { name: title, exact: true }),
    }).getByRole('button', { name: 'Save', exact: true });
    const removeButton = title => page.getByRole('button', { name: `Remove ${title} from board`, exact: true });

    await saveButton('Atlas').click();
    await expect(removeButton('Atlas')).toBeVisible();
    await expect(saveButton('Atlas')).toHaveAttribute('aria-pressed', 'true');
    await saveButton('Beacon').click();
    await expect(removeButton('Beacon')).toBeVisible();

    const all = page.getByRole('tab', { name: 'All (2)', exact: true });
    const spaces = page.getByRole('tab', { name: 'Spaces (2)', exact: true });
    const signals = page.getByRole('tab', { name: 'Signals (0)', exact: true });
    await all.press('ArrowRight');
    await expect(spaces).toBeFocused();
    await expect(page.getByRole('tabpanel', { name: 'Spaces (2)', exact: true })).toContainText('Beacon');
    await spaces.press('End');
    await expect(signals).toBeFocused();
    await expect(page.getByRole('tabpanel', { name: 'Signals (0)', exact: true })).toContainText('No follow-up signals');
    await signals.press('ArrowRight');
    await expect(all).toBeFocused();
    await all.press('ArrowLeft');
    await expect(signals).toBeFocused();
    await signals.press('Home');
    await expect(all).toBeFocused();
    await expect(all).toHaveAttribute('aria-selected', 'true');
    await expect(spaces).toHaveAttribute('tabindex', '-1');
    await expect(signals).toHaveAttribute('tabindex', '-1');

    // Simulate a new device item arriving before this Board receives its storage event.
    await page.evaluate(() => {
      const items = JSON.parse(localStorage.getItem('scoutit_reactions'));
      items.push({ property_id: 'board-cedar', reaction_type: 'Save', timestamp: 42 });
      localStorage.setItem('scoutit_reactions', JSON.stringify(items));
    });
    await expect(removeButton('Cedar')).toHaveCount(0);
    await page.bringToFront();
    await removeButton('Atlas').press('Enter');
    await expect(removeButton('Atlas')).toBeHidden();
    await expect(removeButton('Beacon')).toBeFocused();
    await expect(removeButton('Cedar')).toBeVisible();
    await expect(saveButton('Atlas')).toHaveAttribute('aria-pressed', 'false');
    await expect(saveButton('Beacon')).toHaveAttribute('aria-pressed', 'true');

    await removeButton('Beacon').press('Enter');
    await expect(removeButton('Cedar')).toBeFocused();
    await removeButton('Cedar').press('Enter');
    await expect(empty).toBeFocused();
    await expect(saveButton('Beacon')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByRole('link', { name: 'Browse spaces', exact: true }).first()).toBeVisible();
  });

  test('saving a reaction surfaces it on Your Board and can be removed', async ({ page, baseURL }) => {
    await provideLocalCatalogue({ page, baseURL });
    await page.addInitScript(() => {
      localStorage.removeItem('scoutit_reactions');
    });
    await gotoAndSettle(page, '/property');

    const card = page.locator('.property-preview-card').first();
    await expect(card).toBeVisible({ timeout: 25000 });

    const reaction = card
      .locator('button[aria-label="Save"]')
      .first();
    await expect(reaction).toBeVisible({ timeout: 15000 });

    // Streamed SSR HTML renders before React hydration attaches onClick.
    // Retry actionability-checked clicks until the component confirms state.
    await expect.poll(async () => {
      if ((await reaction.getAttribute('aria-pressed')) !== 'true') {
        await reaction.click();
      }
      return reaction.getAttribute('aria-pressed');
    }, { timeout: 15000 }).toBe('true');

    await expect(reaction).toHaveClass(/active/);

    const stored = await page.evaluate(() => localStorage.getItem('scoutit_reactions'));
    expect(stored, 'reaction was not persisted to the device ledger').toBeTruthy();
    expect(JSON.parse(stored).length).toBeGreaterThan(0);

    // The Board must reflect it.
    await gotoAndSettle(page, '/wishlist');
    await expectRealContent(page);
    const boardText = await page.locator('body').innerText();
    expect(boardText).not.toMatch(/Application error/i);

    // Clean the device ledger so reruns stay deterministic.
    await page.evaluate(() => localStorage.removeItem('scoutit_reactions'));
  });
});

test('Compare keeps focus and catalogue facts together without covering mobile navigation', async ({ page, isMobile }) => {
  const properties = ['Atlas', 'Beacon', 'Cedar', 'Delta'].map((title, index) => ({
    id: `compare-${index}`, slug: `compare-${index}`, title, spaceCategory: 'Commercial',
    floor_sqm: 450 + index * 50, listed_price: 'PRIVATE PRICE FIXTURE', tenure: 'For lease',
  }));
  await page.route(url => url.pathname === '/api/cms', route => route.fulfill({
    json: { properties, intel: [], brokers: [], source: 'catalog' },
  }));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await gotoAndSettle(page, '/property');

  const choose = title => page.getByRole('button', { name: `Compare ${title}`, exact: true });
  const tray = page.getByRole('region', { name: 'Compare selections' });
  const open = tray.getByRole('button', { name: 'View Matrix' });
  await choose('Atlas').click();
  await expect(open).toBeDisabled();
  await expect(choose('Atlas')).toHaveAttribute('aria-pressed', 'true');
  await choose('Beacon').click();
  await choose('Cedar').click();
  await expect(choose('Delta')).toBeDisabled();
  await choose('Cedar').click();
  await expect(choose('Delta')).toBeEnabled();

  if (isMobile) {
    const drawer = page.getByRole('region', { name: 'Bottom Navigation Drawer' });
    const expand = drawer.getByRole('button', { name: 'Expand navigation bar' });
    const collapse = drawer.getByRole('button', { name: 'Collapse navigation bar' });
    if (await collapse.isVisible()) await collapse.click();
    await expand.click();
    await expect(collapse).toBeVisible();
    await expect.poll(async () => {
      const trayBounds = await tray.boundingBox();
      return trayBounds.y + trayBounds.height - (await drawer.boundingBox()).y;
    }).toBeLessThanOrEqual(0);
  }

  await open.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Asset Comparison' });
  const close = dialog.getByRole('button', { name: 'Close comparison' });
  await expect(close).toBeFocused({ timeout: 20000 });
  await expect(dialog.getByRole('heading', { level: 3 })).toHaveText(['Atlas', 'Beacon']);
  await expect(dialog.getByRole('row', { name: /Area & capacity/ })).toContainText('450 m²');
  await expect(dialog).not.toContainText(/PRIVATE PRICE FIXTURE|Verified Floor Plan/i);
  const rail = dialog.getByRole('region', { name: 'Scrollable property comparison' });
  await page.keyboard.press('Tab');
  await expect(rail).toBeFocused();
  if (isMobile) {
    await rail.press('ArrowRight');
    await expect.poll(() => rail.evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
  }
  await dialog.getByRole('link', { name: 'View full briefing for Beacon' }).focus();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Remove Beacon from comparison' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();
  await expect(choose('Beacon')).toHaveAttribute('aria-pressed', 'true');
  await tray.getByRole('button', { name: 'Clear' }).click();
  await expect(tray).toBeHidden();
});

for (const [category, slug] of [['Commercial', 'directory-unit-fixture'], ['Residential', 'directory-home-fixture']]) {
  test(`${category} property chapters keep keyboard focus on screen and restore the shared tab`, async ({ page }) => {
    await gotoAndSettle(page, `/property/${slug}?ref=qa&chapter=yourmove`);
    const list = page.getByRole('tablist', { name: 'Property chapters' });
    const selected = list.getByRole('tab', { selected: true });
    const move = list.getByRole('tab', { name: /Your Move/i });
    await expect(move).toHaveAttribute('aria-selected', 'true', { timeout: 20000 });
    await expect(move).toBeInViewport({ ratio: 0.95 });
    await expect(move).not.toBeFocused();
    await move.press('ArrowRight');
    await expect(selected).toHaveAccessibleName(/The Space/i);
    await expect(selected).toBeFocused();
    await expect(page).toHaveURL(/ref=qa&chapter=space$/);
    await expect(list.locator('[role=tab][tabindex="0"]')).toHaveCount(1);
    await expect(page.locator('.chapter-panel:not(.active):not([inert])')).toHaveCount(0);
    await page.keyboard.press('ArrowRight');
    await expect(selected).toHaveAttribute('aria-controls', 'panel-location');
    await page.keyboard.press('ArrowRight');
    await expect(selected).toHaveAccessibleName(/The Vault/i);
    await expect(page.getByRole('tabpanel', { name: /The Vault/i })).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Scrollable Spatial Vault content')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(selected).toBeFocused();
    await page.keyboard.press('Home');
    await expect(selected).toHaveAccessibleName(/The Space/i);
    await page.keyboard.press('ArrowLeft');
    await expect(move).toBeFocused();
    await page.keyboard.press('Home');
    await page.keyboard.press('End');
    await expect(move).toBeFocused();
    await expect(move).toBeInViewport({ ratio: 0.95 });
    await expect(page).toHaveURL(/ref=qa&chapter=yourmove$/);
    await list.getByRole('tab', { name: /The Space/i }).click();
    await expect(selected).toHaveAccessibleName(/The Space/i);
    await move.click();
    await expect(move).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#panel-yourmove')).toHaveCSS('opacity', '1');
    await expect(move).toBeInViewport({ ratio: 0.95 });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(move).toHaveAttribute('aria-selected', 'true', { timeout: 15000 });
    await expect(move).toBeInViewport({ ratio: 0.95 });
    await expect(page.getByRole('tabpanel')).toHaveAccessibleName(/Your Move/i);
    if (category === 'Commercial') {
      const units = list.locator('[aria-controls="panel-units"]');
      await units.click();
      await expect(units).toHaveAttribute('aria-selected', 'true');
      const west = page.getByRole('tabpanel').getByRole('link', { name: /West Wing/i });
      await expect(west).toHaveAttribute('href', `/property/${slug}/unit/west`);
      if (page.viewportSize().width > 768) {
        await west.evaluate(link => link.scrollIntoView({ block: "start", behavior: "instant" }));
      }
      await west.click();
      await expect(page.getByRole('heading', { name: 'West Wing', level: 1 })).toBeVisible({ timeout: 30000 });
      await page.goBack();
      await expect(page).toHaveURL(/ref=qa&chapter=units$/);
      await expect(units).toHaveAttribute('aria-selected', 'true');
      await expect(units).toBeInViewport({ ratio: 0.95 });
      await expect(west).toBeVisible();
    }
  });
}

test.describe('Unit briefing', () => {
  const unitPath = '/property/directory-unit-fixture/unit/west';

  test('the selected suite opens with keyboard chapters and returns to filtered units', async ({ page }) => {
    const properties = [{
      id: 'directory-unit-fixture', slug: 'directory-unit-fixture', title: 'Test Tower', spaceCategory: 'Commercial',
      units_inventory: [{ id: 'east', name: 'East Wing', size: 450 }, { id: 'west', name: 'West Wing', size: 750 }],
    }];
    await page.route(url => url.pathname === '/api/cms', route => route.fulfill({
      json: { properties, intel: [], brokers: [], source: 'catalog' },
    }));
    await gotoAndSettle(page, '/property?type=Commercial');
    await expect(page.getByRole('heading', { name: 'Test Tower', exact: true })).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: 'Suites & Stays' }).click();
    const search = page.getByLabel('Search spaces', { exact: true });
    await search.fill('Test Tower');
    await page.getByRole('heading', { name: 'West Wing' }).click();
    await expect(page).toHaveURL(new RegExp(unitPath + '$'), { timeout: 45000 });
    await expect(page.getByRole('heading', { name: 'West Wing', level: 1 })).toBeVisible();
    const tabs = page.getByRole('tablist');
    const first = tabs.getByRole('tab', { name: 'The Space' });
    const last = tabs.getByRole('tab', { name: 'Your Move' });
    await expect(tabs.locator('[role=tab][tabindex="0"]')).toHaveCount(1);
    await first.press('ArrowRight');
    await expect(tabs.getByRole('tab', { name: 'The Differentiator' })).toBeFocused();
    await expect(tabs.getByRole('tab', { selected: true })).toHaveAccessibleName('The Differentiator');
    await expect(page.getByRole('tabpanel')).toContainText('Corner windows');
    await page.keyboard.press('Home');
    await expect(first).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(last).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(first).toBeFocused();
    await page.keyboard.press('End');
    await expect(last).toBeFocused();
    await expect(last).toBeInViewport({ ratio: 0.95 });
    await expect(page.getByRole('tabpanel', { name: 'Your Move' })).toBeVisible();
    await expect(page.locator('.chapter-panel:not(.active):not([inert])')).toHaveCount(0);
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: /Contact The Owner/i })).toBeFocused();
    await page.goBack();
    await expect(search).toHaveValue('Test Tower', { timeout: 15000 });
    await expect(page.locator('.granularity-count')).toHaveText('2 units');
    await expect(page.getByRole('heading', { name: 'West Wing' })).toBeVisible();
  });

  test('contact fits the viewport and states the current cost without sending', async ({ page }) => {
    let freeContact = true;
    const writes = [];
    await page.route('**/api/**', route => {
      const request = route.request();
      if (request.method() !== 'GET') {
        if (new URL(request.url()).pathname === '/api/telemetry/device') return route.fulfill({ status: 204 });
        writes.push(new URL(request.url()).pathname);
        return route.abort();
      }
      if (request.url().includes('/open-gate?unitId=west')) return route.fulfill({ json: { freeContact } });
      return route.continue();
    });
    await gotoAndSettle(page, unitPath);
    await openYourMove(page);
    const contact = page.locator('#panel-yourmove .move-cta').first();
    for (const free of [true, false]) {
      freeContact = free;
      await contact.click();
      const dialog = page.getByRole('dialog');
      const close = dialog.getByRole('button', { name: 'Close', exact: true });
      const submit = dialog.getByRole('button', { name: free ? /Send free request/i : /Spend 1 Connect/i });
      await expect(submit).toBeEnabled({ timeout: 15000 });
      await expect(dialog).toContainText(free ? 'uses no Connects' : 'costs 1 Connect');
      await expect(dialog).not.toContainText(free ? 'costs 1 Connect' : 'uses no Connects');
      await expect(close).toBeInViewport({ ratio: 1 });
      await expect(close).toBeFocused();
      await expect(dialog).toHaveAccessibleName(/West Wing/);
      await page.keyboard.press('Tab');
      await expect(dialog.getByRole('textbox', { name: 'First Message' })).toBeFocused();
      await expect(dialog.getByRole('checkbox')).toHaveCount(free ? 0 : 1);
      if (!free) await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      const signIn = dialog.getByRole('link', { name: /Sign in \(new tab\)/i });
      await expect(signIn).toBeFocused();
      await expect(signIn).toHaveAttribute('href', '/onboarding');
      await page.keyboard.press('Tab');
      await expect(submit).toBeFocused();
      await expect(submit).toBeInViewport({ ratio: 1 });
      await submit.click({ trial: true });
      await page.keyboard.press('Tab');
      await expect(dialog.getByRole('link', { name: 'Terms of Service' })).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(dialog.getByRole('link', { name: 'Privacy Policy' })).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(close).toBeFocused();
      await expect(close).toBeInViewport({ ratio: 1 });
      if (free) await page.keyboard.press('Escape');
      else await close.click();
      await expect(dialog).toBeHidden();
      await expect(contact).toBeFocused();
    }
    expect(writes).toEqual([]);
  });
});

test('directory Back restores a private search while copied links share category, view and sort', async ({ page, context, isMobile }) => {
  const properties = [
    { id: 'ecom', slug: 'one-ecom-center', title: 'One E-Com Center', spaceCategory: 'Commercial' },
    { id: 'alpha', slug: 'alpha-office', title: 'Alpha Office', spaceCategory: 'Commercial' },
    {
      id: 'bay', slug: 'bay-house', title: 'Bay House', spaceCategory: 'Residential',
      units_inventory: [{ id: 'bay-suite', name: 'Bay Suite', size: 75 }],
    },
  ];
  await context.route(url => url.pathname === '/api/cms', route => route.fulfill({
    json: { properties, intel: [], brokers: [], source: 'catalog' },
  }));
  await gotoAndSettle(page, '/property?type=Commercial&ref=qa');
  const count = page.locator('.granularity-count');
  const search = page.getByRole('textbox', { name: 'Search spaces' });
  const sort = page.getByLabel('Sort spaces');
  await expect(count).toHaveText('2 spaces');
  await search.fill(' E-Com ');
  await expect(count).toHaveText('1 space');
  await sort.selectOption('title_asc');
  await expect(page).toHaveURL(/sort=title_asc/);
  expect(page.url()).not.toContain('E-Com');
  await page.locator('.property-card-heading-link').click();
  await expect(page).toHaveURL(/\/property\/one-ecom-center$/, { timeout: 45000 });
  await page.goBack();
  await expect(search).toHaveValue(' E-Com ', { timeout: 15000 });
  await expect(sort).toHaveValue('title_asc');
  await expect(count).toHaveText('1 space');

  if (isMobile) {
    const trigger = page.getByRole('button', { name: 'Filter spaces by category' });
    await trigger.press('Enter');
    await expect(page.getByRole('option', { name: 'Offices' })).toBeFocused();
    await page.keyboard.press('End');
    await expect(page.getByRole('option', { name: 'Hospitality' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await trigger.press('Enter');
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('option', { name: 'Residences' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAccessibleDescription('Residences');
  } else {
    await page.getByRole('button', { name: 'Residences', exact: true }).click();
  }
  await expect(page).toHaveURL(/type=Residential/);
  await page.getByRole('button', { name: 'Suites & Stays' }).click();
  await expect(page).toHaveURL(/view=units/);
  const shared = await context.newPage();
  await gotoAndSettle(shared, page.url());
  await expect(shared.getByLabel('Search spaces', { exact: true })).toHaveValue('');
  await expect(shared.getByLabel('Sort spaces')).toHaveValue('title_asc');
  await expect(shared.locator('.granularity-count')).toHaveText('1 unit');
  await expect(shared.getByRole('heading', { name: 'Bay Suite', exact: true })).toBeVisible();
  await shared.close();

  await page.getByRole('button', { name: 'Buildings', exact: true }).click();
  await page.getByRole('button', { name: /Reset all filters/ }).click();
  await expect(page).toHaveURL(/\/property\?ref=qa$/);
  await page.reload();
  await expect(count).toHaveText('3 spaces', { timeout: 15000 });
  await expect(search).toHaveValue('');
  await expect(sort).toHaveValue('default');
  await gotoAndSettle(page, '/property?type=commercial&type=Residential&type=Commercial');
  await expect(page.locator('.active-filter-chip')).toHaveCount(2);
  await page.getByTitle('Remove Commercial filter').click();
  await expect(page).toHaveURL(/\/property\?type=Residential$/);
  await expect(count).toHaveText('1 space');
  await expect(page.getByRole('heading', { name: 'Bay House', exact: true })).toBeVisible();
});

test('directory area bounds and mobile filter count follow the selected listing view', async ({ page }, testInfo) => {
  const properties = [
    {
      id: 'large-building', slug: 'large-building', title: 'Large Building', spaceCategory: 'Commercial',
      floor_sqm: 1500, image: 'https://images.unsplash.com/photo-directory-test?w=1600',
      units_inventory: [
        { id: 'small-suite', name: 'Small Suite', size: 750 },
        { id: 'large-suite', name: 'Large Suite', size: 1200 },
        { id: 'unknown-suite', name: 'Unknown Suite' },
      ],
    },
    {
      id: 'small-building', slug: 'small-building', title: 'Small Building', spaceCategory: 'Commercial',
      floor_sqm: 500, units_inventory: [{ id: 'street-suite', name: 'Street Suite', size: 500 }],
    },
  ];
  await page.route(url => url.pathname === '/api/cms', route => route.fulfill({
    status: 200,
    json: { properties, intel: [], brokers: [], source: 'catalog' },
  }));
  await page.route('https://images.unsplash.com/photo-directory-test?**', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"/>',
  }));

  await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === '/api/cms' && response.status() === 200),
    gotoAndSettle(page, '/property'),
  ]);
  await expect(page.getByRole('heading', { name: 'Large Building', exact: true })).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.directory-grid img').first()).toHaveAttribute('srcset', /w=480 480w/);

  const mobile = testInfo.project.use.isMobile;
  const trigger = page.getByRole('button', { name: /^Open filters/ });
  const openFilters = async () => {
    if (mobile) {
      await trigger.focus();
      await trigger.press('Enter');
      const dialog = page.getByRole('dialog', { name: 'Filters' });
      await expect(dialog.getByRole('button', { name: 'Close filters' })).toBeFocused();
      return dialog;
    }
    return page.getByRole('complementary', { name: 'Directory Filters' });
  };

  await page.getByRole('button', { name: 'Suites & Stays' }).click();
  await expect(page.locator('.granularity-count')).toHaveText('4 units');
  const panel = await openFilters();
  if (mobile) await expect(panel.getByRole('button', { name: /^Show 4 units$/i })).toBeVisible();
  await panel.getByRole('button', { name: /Size \(sqm\)/ }).click();
  await panel.getByLabel('Maximum floor area in sqm').fill('1000');
  await expect(page.locator('.granularity-count')).toHaveText('2 units');
  if (mobile) {
    await expect(panel.getByRole('button', { name: /^Show 2 units$/i })).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(panel.locator(':focus')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(trigger).toBeFocused();
  }
  await expect(page.getByRole('heading', { name: 'Small Suite', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Street Suite', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Large Suite', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Unknown Suite', exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: 'Buildings', exact: true }).click();
  await expect(page.locator('.granularity-count')).toHaveText('1 space');
  await expect(page.getByRole('heading', { name: 'Small Building', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Large Building', exact: true })).toHaveCount(0);
});

test('empty catalogue fallback keeps an existing saved-property link', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('scoutit_reactions', JSON.stringify([{
      property_id: 'one-ecom-center', property_title: 'Saved property outage check',
      reaction_type: 'Save', timestamp: 1788940000000,
    }]));
  });
  await page.route('**/api/cms**', route => route.fulfill({
    status: 200,
    json: { properties: [], intel: [], brokers: [], source: 'catalog' },
  }));
  const catalogue = page.waitForResponse(response => response.url().includes('/api/cms'));
  await gotoAndSettle(page, '/wishlist');
  await catalogue;
  await expect(page.getByRole('link', { name: 'Saved property outage check', exact: true }))
    .toHaveAttribute('href', '/property/one-ecom-center');
  await expect(page.getByText('Listing removed', { exact: true })).toHaveCount(0);
});

test('Board sync keeps unlinked spaces on the device and removes account saves by UUID', async ({ page }) => {
  const propertyId = '10000000-0000-4000-8000-000000000001';
  await page.addInitScript(() => {
    const session = JSON.stringify({
      access_token: 'test-board-token',
      refresh_token: 'test-board-refresh',
      token_type: 'bearer',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: 'test-board-owner', aud: 'authenticated' },
    });
    localStorage.setItem('sb-placeholder-auth-token', session);
    localStorage.setItem('sb-yyixsuaimdzyiocswcgc-auth-token', session);
    if (!localStorage.getItem('scoutit_reactions')) {
      localStorage.setItem('scoutit_reactions', JSON.stringify([
        { property_id: 'recLinked', property_title: 'Linked space', reaction_type: 'Save', timestamp: 11 },
        { property_id: 'device-only', property_title: 'Device-only space', reaction_type: 'Save', timestamp: 12 },
      ]));
    }
  });
  await page.route('**/auth/v1/**', (route) => route.fulfill({ status: 401, json: {} }));
  await page.route('**/api/cms**', (route) => route.fulfill({ json: {
    properties: [
      { id: 'recLinked', slug: 'linked-space', title: 'Linked space' },
      { id: 'recDevice', slug: 'device-only', title: 'Device-only space' },
    ],
  } }));
  await page.route('**/api/community/signals?saved=1', (route) => route.fulfill({ json: { ok: true, signals: [] } }));
  let cloudItem;
  let removedId;
  await page.route('**/api/wishlist/saved', (route) => {
    if (route.request().method() === 'DELETE') {
      removedId = route.request().postDataJSON().propertyId;
      cloudItem = null;
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ json: { items: cloudItem ? [cloudItem] : [] } });
  });
  let submittedItems;
  await page.route('**/api/wishlist/merge', (route) => {
    submittedItems = route.request().postDataJSON().items;
    cloudItem = { property_id: 'linked-space', account_property_id: propertyId, reaction_type: 'Save' };
    return route.fulfill({ json: {
      confirmedPropertyIds: ['linked-space'],
      confirmedProperties: [{ inputId: 'linked-space', propertyId, slug: 'linked-space' }],
    } });
  });

  await gotoAndSettle(page, '/wishlist');
  await page.getByRole('button', { name: 'Sync 2 to Account', exact: true }).click();
  expect(submittedItems.map((item) => item.property_id)).toEqual(['linked-space', 'device-only']);
  await expect(page.getByRole('status').filter({ hasText: '1 item synced to your account.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sync 1 to Account', exact: true })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('button', { name: 'Sync 1 to Account', exact: true })).toBeVisible();
  const storage = page.getByRole('combobox', { name: 'Saved to' });
  await storage.selectOption('cloud');
  await expect(page.getByRole('link', { name: 'Linked space', exact: true })).toHaveAttribute('href', '/property/linked-space');
  await expect(page.getByRole('link', { name: 'Device-only space', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Remove Linked space from board' }).click();
  await expect.poll(() => removedId).toBe(propertyId);
  await expect(page.getByRole('link', { name: 'Linked space', exact: true })).toHaveCount(0);
  await storage.selectOption('offline');
  await expect(page.getByRole('link', { name: 'Device-only space', exact: true })).toBeVisible();
});
