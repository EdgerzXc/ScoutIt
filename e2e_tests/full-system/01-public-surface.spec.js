// Every public route must load, render real content, throw no client-side
// errors, and keep the dark/gold Design DNA. This is the base heartbeat of
// the whole site — if a route breaks, this catches it before anything deeper.
import { test, expect } from '@playwright/test';
import { trackErrors, expectDesignDNA, expectRealContent, gotoAndSettle } from './helpers';

// route → a string that proves the RIGHT page rendered (not just any page).
// Anchors are chosen from copy the page owns (headings, kickers, labels).
const PUBLIC_ROUTES = [
  { path: '/', anchor: /scout/i },
  { path: '/about', anchor: /scout/i },
  { path: '/about-you', anchor: /center|about you/i },
  { path: '/discover', anchor: /director|space|propert/i },
  { path: '/property', anchor: /director|space|propert/i },
  { path: '/intel', anchor: /intel/i },
  { path: '/brokers', anchor: /broker/i },
  { path: '/photographers', anchor: /photograph/i },
  { path: '/researchers', anchor: /research/i },
  { path: '/event-planners', anchor: /planner|event/i },
  { path: '/wishlist', anchor: /board|ledger|wishlist|saved/i },
  { path: '/pricing', anchor: /pricing|tier|cosmic/i },
  { path: '/pricing/seeker', anchor: /seeker/i },
  { path: '/pricing/owner', anchor: /owner/i },
  { path: '/pricing/broker', anchor: /broker/i },
  { path: '/pricing/creator', anchor: /creator|photograph/i },
  { path: '/pricing/bundles', anchor: /bundle/i },
  { path: '/enterprise', anchor: /enterprise/i },
  { path: '/onboarding', anchor: /scout|account|welcome/i },
  { path: '/badges', anchor: /badge/i },
  { path: '/terms', anchor: /terms/i },
  { path: '/privacy', anchor: /privacy/i },
  // /showcase is "The Board" — the ranked most-inquired leaderboard.
  { path: '/showcase', anchor: /most inquired|top rated|board/i },
  { path: '/transit', anchor: /transit/i },
  { path: '/descent', anchor: /descent|layer|orbit/i },
  // The six descent-layer pages.
  { path: '/layer/orbit', anchor: /board|orbit/i },
  { path: '/layer/stratosphere', anchor: /intel|stratosphere/i },
  { path: '/layer/metropolis', anchor: /explore|metropolis|discover/i },
  { path: '/layer/crust', anchor: /network|crust/i },
  { path: '/layer/mantle', anchor: /archive|mantle/i },
  { path: '/layer/core', anchor: /workspace|core/i },
];

for (const { path, anchor } of PUBLIC_ROUTES) {
  test(`public route ${path} renders cleanly`, async ({ page }) => {
    const errors = trackErrors(page);
    const response = await gotoAndSettle(page, path);

    expect(response, `no response for ${path}`).toBeTruthy();
    expect(response.status(), `${path} returned HTTP ${response.status()}`).toBeLessThan(400);

    await expectRealContent(page);
    await expect(page.locator('body')).toContainText(anchor, { timeout: 15000 });
    await expectDesignDNA(page);

    expect(errors, `client errors on ${path}:\n${errors.join('\n')}`).toEqual([]);
  });
}

test('Contact uses direct topic headings and routes', async ({ page }) => {
  for (const [topic, title] of [['general', 'Contact'], ['support', 'Support'], ['enterprise', 'Enterprise']]) {
    await gotoAndSettle(page, `/contact?topic=${topic}`);
    await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Find a listing to enquire about' })).toHaveAttribute('href', '/property');
    await expect(page.getByRole('link', { name: 'Open your Inbox' })).toHaveAttribute('href', '/dashboard/inbox');
  }
});

test('showcase keeps explicit parent and home navigation', async ({ page }) => {
  await gotoAndSettle(page, '/showcase');

  const orbitLink = page.getByRole('link', { name: 'Back to Orbit' });
  await expect(orbitLink).toBeVisible();
  await expect(orbitLink).toHaveAttribute('href', '/layer/orbit');

  const homeLink = page.getByRole('link', { name: 'ScoutIt', exact: true });
  await expect(homeLink).toBeVisible();
  await expect(homeLink).toHaveAttribute('href', '/');
});


test('metropolis category surface stays operable', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.removeItem('scoutit_help_seen_v1'));
  await page.addInitScript(() => window.localStorage.setItem('scoutit_presentation_choice_seen_v1', '1'));
  await gotoAndSettle(page, '/layer/metropolis');

  const helpPanel = page.getByRole('complementary', { name: 'Help & Display' });
  await expect(helpPanel).toBeVisible();
  await helpPanel.getByRole('button', { name: 'Close Help & Display' }).click();
  await expect(helpPanel).toBeHidden();

  const commercialCategory = page.getByRole('button', { name: /Commercial/i });
  await expect(commercialCategory).toBeVisible();
  await commercialCategory.click();
  await expect(commercialCategory).toHaveAttribute('aria-pressed', 'true');

  const categorySearch = page.locator('.metro-search');
  await expect(categorySearch).toBeVisible();
  await expect(categorySearch).toHaveAttribute('aria-label', 'Search Commercial spaces');
  await expect(page.getByRole('heading', { name: /Commercial Spaces/i })).toBeVisible();
  await expect(page.getByRole('link', { name: /Cyber Sigma/i })).toBeVisible();
});
test('unknown route returns the 404 surface, not a crash', async ({ page }) => {
  const response = await page.goto('/definitely-not-a-real-page-e2e', {
    waitUntil: 'domcontentloaded',
  });
  expect(response.status()).toBe(404);
  // Even the 404 should hold the dark canvas, not a white default page.
  await expectDesignDNA(page);
});
