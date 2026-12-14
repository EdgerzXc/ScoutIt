import { expect, test } from '@playwright/test';

const gaId = process.env.NEXT_PUBLIC_GA_ID;

test.beforeEach(({ baseURL }) => {
  test.skip(!['localhost', '127.0.0.1'].includes(new URL(baseURL).hostname), 'Requires the local offline build fixture');
});

async function watchTelemetry(context) {
  const gaRequests = [];
  const speedInsightsRequests = [];
  const deviceTelemetryPayloads = [];

  await context.route('https://www.googletagmanager.com/gtag/js?**', (route) => {
    gaRequests.push(route.request().url());
    return route.fulfill({ contentType: 'application/javascript', body: 'window.scoutitGaFixtureLoaded = true;' });
  });

  await context.route(/\/_vercel\/speed-insights\/|va\.vercel-scripts\.com\/v1\/speed-insights\//, (route) => {
    speedInsightsRequests.push(route.request().url());
    return route.fulfill({ contentType: 'application/javascript', body: 'window.scoutitSpeedInsightsLoaded = true;' });
  });

  await context.route('**/api/telemetry/device', (route) => {
    try {
      deviceTelemetryPayloads.push(route.request().postDataJSON());
    } catch {
      deviceTelemetryPayloads.push(null);
    }
    return route.fulfill({ status: 200, json: { success: true } });
  });

  return { gaRequests, speedInsightsRequests, deviceTelemetryPayloads };
}

test('Optional analytics and telemetry stay unloaded before choice and after decline, and clear legacy scout_did', async ({ context, page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('scoutit-consent-test-started')) {
      localStorage.removeItem('scoutit_cookie_consent');
      localStorage.setItem('scout_did', 'dev_legacyfixture');
      document.cookie = 'scout_did=dev_legacyfixture; path=/; max-age=3600; SameSite=Lax';
      sessionStorage.setItem('scoutit-consent-test-started', '1');
    }
  });

  const { gaRequests, speedInsightsRequests, deviceTelemetryPayloads } = await watchTelemetry(context);
  await page.goto('/about');

  const dialog = page.getByRole('dialog', { name: 'Cookie consent' });
  await expect(dialog).toBeVisible();
  if (gaId) {
    await expect.poll(() => page.evaluate((id) => window[`ga-disable-${id}`], gaId)).toBe(true);
  }
  expect(gaRequests).toHaveLength(0);
  expect(speedInsightsRequests).toHaveLength(0);
  expect(deviceTelemetryPayloads).toHaveLength(0);
  expect(await page.evaluate(() => localStorage.getItem('scout_did'))).toBeNull();
  expect(await page.evaluate(() => document.cookie.includes('scout_did='))).toBe(false);

  await dialog.getByRole('button', { name: 'Decline' }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect(dialog).toHaveCount(0);
  if (gaId) {
    await expect.poll(() => page.evaluate((id) => window[`ga-disable-${id}`], gaId)).toBe(true);
    expect(await page.evaluate(() => typeof window.gtag)).toBe('undefined');
  }
  expect(gaRequests).toHaveLength(0);
  expect(speedInsightsRequests).toHaveLength(0);
  expect(deviceTelemetryPayloads).toHaveLength(0);
  expect(await page.evaluate(() => typeof window.si)).toBe('undefined');
});

test('Optional analytics load after grant, classify private paths client-side, and stop after cross-tab withdrawal', async ({ context, page, baseURL }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('scoutit-consent-test-started')) {
      localStorage.removeItem('scoutit_cookie_consent');
      sessionStorage.setItem('scoutit-consent-test-started', '1');
    }
  });

  const { gaRequests, speedInsightsRequests, deviceTelemetryPayloads } = await watchTelemetry(context);
  await page.goto('/about?reference=synthetic#private-marker');

  expect(gaRequests).toHaveLength(0);
  expect(speedInsightsRequests).toHaveLength(0);
  expect(deviceTelemetryPayloads).toHaveLength(0);

  await page.getByRole('dialog', { name: 'Cookie consent' }).getByRole('button', { name: 'Accept' }).click();

  await expect.poll(() => speedInsightsRequests.length).toBe(1);
  await expect.poll(() => deviceTelemetryPayloads.length).toBe(1);
  expect(deviceTelemetryPayloads[0]).toMatchObject({ eventType: 'pageview', path: '/about' });

  const commands = () => page.evaluate(() => (window.dataLayer ?? []).map((entry) => Array.from(entry)));
  const getPageViews = async () => (await commands()).filter(([operation]) => operation === 'config');

  if (gaId) {
    await expect.poll(() => page.evaluate(() => window.scoutitGaFixtureLoaded)).toBe(true);
    expect(gaRequests).toHaveLength(1);
    await expect.poll(getPageViews).toEqual([['config', gaId, { page_path: '/about', page_location: new URL('/about', baseURL).href }]]);
    const consent = (await commands()).filter(([operation]) => operation === 'consent');
    expect(consent).toEqual([
      ['consent', 'default', { analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' }],
      ['consent', 'update', { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' }],
    ]);
  }

  await page.evaluate(() => history.pushState(null, '', '/wishlist/shared/synthetic-share-token?ref=marker#other'));
  await expect.poll(() => deviceTelemetryPayloads.at(-1)).toMatchObject({ eventType: 'pageview', path: '/wishlist/:state' });
  expect(JSON.stringify(deviceTelemetryPayloads)).not.toContain('synthetic-share-token');

  if (gaId) {
    await expect.poll(async () => (await getPageViews()).at(-1)).toEqual([
      'config', gaId, { page_path: '/wishlist/shared', page_location: new URL('/wishlist/shared', baseURL).href },
    ]);
  }

  await page.evaluate(() => history.pushState(null, '', '/property/listing/via/fixture-contact'));
  await expect.poll(() => deviceTelemetryPayloads.at(-1)).toMatchObject({ eventType: 'pageview', path: '/property/:item' });
  if (gaId) {
    await expect.poll(async () => (await getPageViews()).at(-1)).toEqual([
      'config', gaId, { page_path: '/property/via', page_location: new URL('/property/via', baseURL).href },
    ]);
  }

  await page.evaluate(() => history.replaceState(null, '', '/about'));
  await page.reload();
  await expect.poll(() => speedInsightsRequests.length).toBeGreaterThanOrEqual(2);
  await expect.poll(() => deviceTelemetryPayloads.at(-1)).toMatchObject({ eventType: 'pageview', path: '/about' });
  if (gaId) {
    await expect.poll(() => page.evaluate(() => window.scoutitGaFixtureLoaded)).toBe(true);
    await expect.poll(async () => (await getPageViews()).length).toBeGreaterThan(0);
  }

  const other = await context.newPage();
  await other.goto('/about');
  await other.getByRole('button', { name: 'Cookie settings' }).click();
  await other.getByRole('button', { name: 'Turn off Analytics' }).click();

  if (gaId) {
    await expect.poll(() => page.evaluate((id) => window[`ga-disable-${id}`], gaId)).toBe(true);
  }
  await expect.poll(() => page.evaluate(() => {
    const entries = (window.siq || []).filter((args) => args[0] === 'beforeSend');
    const last = entries.at(-1)?.[1];
    return entries.length >= 2 && typeof last === 'function' && last({ url: 'https://www.scoutit.space/about' }) === null;
  })).toBe(true);

  const viewsAfterDenial = gaId ? await getPageViews() : [];
  const telemetryAfterDenial = deviceTelemetryPayloads.length;
  const speedInsightsAfterDenial = speedInsightsRequests.length;

  await page.evaluate(() => history.pushState(null, '', '/privacy'));
  await expect(page).toHaveURL(/\/privacy$/);
  await page.waitForTimeout(200);
  expect(deviceTelemetryPayloads).toHaveLength(telemetryAfterDenial);
  if (gaId) {
    expect(await getPageViews()).toEqual(viewsAfterDenial);
  }

  await page.reload();
  await expect(page).toHaveURL(/\/privacy$/);
  await page.waitForTimeout(200);
  expect(deviceTelemetryPayloads).toHaveLength(telemetryAfterDenial);
  expect(speedInsightsRequests).toHaveLength(speedInsightsAfterDenial);
});
