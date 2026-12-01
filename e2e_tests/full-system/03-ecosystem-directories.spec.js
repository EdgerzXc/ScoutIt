// The verified-ecosystem directories: brokers, photographers, researchers,
// event planners. Each directory must render provider cards and click
// through to a working public profile.
import { test, expect } from '@playwright/test';
import { trackErrors, expectRealContent, gotoAndSettle } from './helpers';

// Broker cards open dedicated /brokers/[slug] pages; provider cards
// (photographers / researchers / event planners) open shared /profile/[name]
// pages. The empty branch must see an EXPLICIT roster message — a directory
// silently rendering nothing is a failure.
const DIRECTORIES = [
  { path: '/brokers', profilePrefix: '/brokers/' },
  { path: '/photographers', profilePrefix: '/profile/' },
  { path: '/researchers', profilePrefix: '/profile/' },
  { path: '/event-planners', profilePrefix: '/profile/' },
];

for (const { path, profilePrefix } of DIRECTORIES) {
  test(`${path} directory renders and opens a profile`, async ({ page }) => {
    const errors = trackErrors(page);
    await gotoAndSettle(page, path);
    await expectRealContent(page);

    // Card grids are client-fetched; wait for either cards or the explicit
    // empty-roster state before judging.
    const profileLinks = page.locator(`main a[href^="${profilePrefix}"]`);
    const emptyState = page.locator('.roster-state, .coming-soon-banner');
    await expect(profileLinks.first().or(emptyState.first())).toBeVisible({ timeout: 20000 });

    const count = await profileLinks.count();
    if (count === 0) {
      // Legitimate only when the page says so out loud (small live network /
      // founding-member GTM state) — never as a silent blank grid.
      const bodyText = await page.locator('body').innerText();
      expect(bodyText).toMatch(
        /no .{0,20}(roster|match|found)|coming soon|founding (member|lens|designer|analyst)/i
      );
    } else {
      await profileLinks.first().focus();
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL((url) => (
        url.pathname.startsWith(profilePrefix) && url.pathname.length > profilePrefix.length
      ), {
        timeout: 20000,
      });
      await expectRealContent(page, 100);
      const bodyText = await page.locator('body').innerText();
      expect(bodyText).not.toMatch(/Application error|not be found/i);
    }

    expect(errors, errors.join('\n')).toEqual([]);
  });
}

test('intel hub lists briefings and opens an article', async ({ page }) => {
  const errors = trackErrors(page);
  await gotoAndSettle(page, '/intel');
  await expectRealContent(page);

  // The rotating OSINT ticker also contains an /intel link. Use the stable
  // featured briefing card so its six-second headline rotation cannot replace
  // the click target during Playwright's actionability checks.
  const featuredBriefing = page.locator('a.featured-card-new').first();
  await expect(featuredBriefing).toBeVisible({ timeout: 20000 });
  await featuredBriefing.click();
  await expect(page).toHaveURL(/\/intel\/.+/, { timeout: 20000 });
  await expectRealContent(page, 150);

  expect(errors, errors.join('\n')).toEqual([]);
});

test('mobile Intel retains the map radius between views', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Mobile-only view switcher');
  await page.setViewportSize({ width: 320, height: 740 });
  await gotoAndSettle(page, '/intel');

  const switcher = page.getByRole('group', { name: 'Intel view' });
  const map = page.getByRole('region', { name: 'Intel map' });
  const sectors = page.getByRole('region', { name: 'Briefing sectors' });
  const briefings = switcher.getByRole('button', { name: 'Briefings' });
  await expect(briefings).toHaveAttribute('aria-pressed', 'true');
  await expect(sectors).toBeVisible();
  await expect(map).toBeHidden();

  await switcher.getByRole('button', { name: 'Map' }).click();
  await expect(sectors).toBeHidden();
  await map.getByRole('button', { name: 'Drop a radar' }).click();
  const radius = map.getByRole('slider');
  await radius.fill('20');
  await briefings.click();
  await expect(sectors).toBeVisible();
  await switcher.getByRole('button', { name: 'Map' }).click();
  await expect(radius).toHaveValue('20');
  await map.getByRole('button', { name: 'Clear radar' }).click();
  await expect(radius).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
