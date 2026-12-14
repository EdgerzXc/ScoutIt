import { test, expect } from '@playwright/test';
import { gotoAndSettle, openYourMove, signInWithSessionFixture } from './helpers';

const dealId = 'pending-inquiry';
const listing = '/property/directory-home-fixture';
const unit = '/property/directory-unit-fixture/unit/west';

test.beforeEach(async ({ page, baseURL }) => {
  const origin = new URL(baseURL).origin;
  test.skip(!['localhost', '127.0.0.1'].includes(new URL(origin).hostname), 'Only run with local fixtures');
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith('/api/')) {
      if (url.pathname === '/api/deals') return route.fulfill({ json: { deals: [
        { id: 'different', propertyTitle: 'Other property', status: 'accepted', myRole: 'buyer' },
        { id: dealId, propertyTitle: 'Test Residence', status: 'pending', myRole: 'buyer', otherPartyRole: 'Owner', otherParty: 'Owner' },
      ] } });
      if (url.pathname.endsWith('/open-gate')) return route.fulfill({ json: { freeContact: false } });
      return route.fulfill({ json: {} });
    }
    return route.request().method() === 'GET' ? route.continue() : route.abort();
  });
});

async function openInquiry(page, path = listing) {
  await gotoAndSettle(page, path);
  const panel = await openYourMove(page);
  if (path === listing) await panel.getByRole('button', { name: /Tier 3 Interested/i }).click({ timeout: 8000 });
  const trigger = panel.locator('.move-cta').last();
  await trigger.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await trigger.focus();
  await trigger.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('textbox', { name: 'First Message' })).toBeVisible({ timeout: 10000 });
  return { dialog, trigger };
}

async function seeker(page) {
  await signInWithSessionFixture(page, { id: '00000000-0000-4000-8000-000000000050', displayName: 'Test Seeker', role: 'buyer' });
}

test('guest can cancel a property inquiry and return by keyboard', async ({ page }) => {
  let sends = 0;
  await page.route('**/api/deals/initiate', route => { sends++; return route.abort(); });
  const { dialog, trigger } = await openInquiry(page);
  for (const method of ['escape', 'button']) {
    const before = page.url();
    await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();
    const scroll = await page.evaluate(() => window.scrollY);
    if (method === 'escape') await page.keyboard.press('Escape');
    else await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(trigger).toBeInViewport();
    expect(await page.evaluate(() => window.scrollY)).toBeCloseTo(scroll, 0);
    expect(page.url()).toBe(before);
    await expect(page.getByRole('tab', { name: /Your Move/ })).toHaveAttribute('aria-selected', 'true');
    if (method === 'escape') await trigger.press('Enter');
  }
  expect(sends).toBe(0);
});

for (const path of [listing, unit]) {
  test('an explicit privacy choice survives a slow profile on ' + path, async ({ page }) => {
    await seeker(page);
    let respond;
    const waiting = new Promise(resolve => { respond = resolve; });
    await page.route('**/api/user/privacy-settings', async route => {
      await waiting;
      await route.fulfill({ json: { settings: { isProfilePublic: true } } });
    });
    const { dialog } = await openInquiry(page, path);
    const choice = dialog.getByRole('checkbox');
    await expect(choice).toBeChecked();
    await choice.uncheck();
    await choice.check();
    const received = page.waitForResponse('**/api/user/privacy-settings', { timeout: 6000 });
    respond();
    await (await received).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(choice).toBeChecked();
  });
}

test('retry sends once and opens the matching pending conversation', async ({ page }) => {
  await seeker(page);
  const sends = [];
  await page.route('**/api/deals/initiate', route => {
    sends.push(route.request().postDataJSON());
    return sends.length === 1
      ? route.fulfill({ status: 503, json: { error: 'Please try again.' } })
      : route.fulfill({ json: { success: true, dealId, connects_spent: 1, connects_remaining: 4, status: 'pending' } });
  });
  const { dialog } = await openInquiry(page);
  const input = dialog.getByRole('textbox');
  await input.fill('May I see the floor plan?');
  const submit = dialog.locator('button[type=submit]');
  await submit.click();
  await expect(dialog.getByRole('status')).toContainText('Please try again.');
  await expect(input).toHaveValue('May I see the floor plan?');
  await submit.evaluate(el => { el.form.requestSubmit(); el.form.requestSubmit(); });
  const link = dialog.getByRole('link', { name: /View pending conversation/i });
  await expect(link).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Request sent' })).toBeFocused();
  await expect(dialog).toContainText('4 Connects');
  expect(sends).toHaveLength(2);
  expect(sends[1]).toEqual(sends[0]);
  expect(sends[1]).toMatchObject({ anonymous: true, message: 'May I see the floor plan?' });
  await expect(link).toHaveAttribute('href', '/dashboard/inbox?dealId=' + dealId);
  await link.click();
  await expect(page.getByRole('button', { name: 'Withdraw request' })).toBeVisible({ timeout: 12000 });
  await expect(page).toHaveURL(/inbox\?dealId=pending-inquiry/);
});

test('a fresh inquiry defaults to anonymous when the new profile lookup fails', async ({ page }) => {
  await seeker(page);
  let publicProfile = true;
  await page.route('**/api/user/privacy-settings', route => publicProfile
    ? route.fulfill({ json: { settings: { isProfilePublic: true } } })
    : route.fulfill({ status: 503, json: {} }));
  const { dialog, trigger } = await openInquiry(page);
  const choice = dialog.getByRole('checkbox');
  await expect(choice).not.toBeChecked();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  publicProfile = false;
  const failed = page.waitForResponse(r => r.url().endsWith('/privacy-settings') && r.status() === 503);
  await trigger.press('Enter');
  await failed;
  await expect(choice).toBeChecked();
});

test('an incomplete reply cannot create a receipt or clear the message', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await seeker(page);
  await page.route('**/api/deals/initiate', route => route.fulfill({ status: 200, body: 'not JSON' }));
  const { dialog } = await openInquiry(page);
  const field = dialog.getByRole('textbox');
  await field.fill('Please confirm the rent.');
  await dialog.locator('button[type=submit]').click();
  await expect(dialog.getByRole('status')).toContainText("couldn't confirm delivery");
  await expect(dialog.getByRole('heading', { name: 'Request sent' })).toHaveCount(0);
  await expect(field).toHaveValue('Please confirm the rent.');
});

test('guest sign-in keeps the original draft and never sends on return', async ({ page, context, baseURL }) => {
  const sends = [];
  await page.route('**/api/deals/initiate', route => {
    sends.push(route.request().postDataJSON());
    return route.fulfill({ json: { success: true, dealId, connects_spent: 1, status: 'pending' } });
  });
  const { dialog } = await openInquiry(page);
  const field = dialog.getByRole('textbox');
  await field.fill('Can I visit tomorrow?');
  await dialog.locator('button[type=submit]').click();
  const signIn = dialog.getByRole('link', { name: /Sign in/ });
  await expect(signIn).toHaveAttribute('href', '/onboarding');
  await context.route(new URL('/onboarding', baseURL).href, route => route.fulfill({
    contentType: 'text/html', body: '<title>Local sign-in fixture</title>',
  }));
  const popup = page.waitForEvent('popup');
  await signIn.click();
  const tab = await popup;
  await expect(tab).toHaveTitle('Local sign-in fixture');
  await seeker(tab);
  await tab.reload();
  await tab.close();
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(field).toHaveValue('Can I visit tomorrow?');
  await expect(signIn).toBeHidden();
  await expect(dialog.getByRole('status')).toContainText('Signed in. Review your message before sending.');
  expect(sends).toEqual([]);
  await dialog.locator('button[type=submit]').click();
  await expect(dialog.getByRole('heading', { name: 'Request sent' })).toBeFocused();
  expect(sends).toEqual([expect.objectContaining({ message: 'Can I visit tomorrow?', propertySlug: 'directory-home-fixture' })]);
});

test('free unit receipt stays open and links to its own inquiry at 320px', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await seeker(page);
  await page.route('**/open-gate?unitId=west', route => route.fulfill({ json: { freeContact: true } }));
  await page.route('**/api/deals/initiate', route => route.fulfill({
    json: { success: true, dealId: 'west-unit', connects_spent: 0, status: 'pending' },
  }));
  const { dialog, trigger } = await openInquiry(page, unit);
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  await dialog.getByRole('textbox').fill('Is the west unit available?');
  await dialog.getByRole('button', { name: /Send free request/i }).click();
  const heading = dialog.getByRole('heading', { name: 'Request sent' });
  await expect(heading).toBeFocused();
  await expect(dialog).toContainText('West Wing');
  await expect(dialog).not.toContainText('Balance left');
  await expect(dialog).not.toContainText('Spent Connects');
  const link = dialog.getByRole('link', { name: /View pending conversation/ });
  await expect(link).toHaveAttribute('href', '/dashboard/inbox?dealId=west-unit');
  if (browserName === 'webkit') {
    await link.focus();
  } else {
    await page.keyboard.press('Tab');
  }
  await expect(link).toBeFocused();
  await expect(link).toBeInViewport();
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
});
