import { test, expect } from "@playwright/test";
import { gotoAndSettle, trackErrors } from "./helpers";

const directories = [
  ["/brokers", /Property Advisors/i],
  ["/photographers", /Space Photographers/i],
  ["/researchers", /Space Researchers/i],
  ["/event-planners", /Space & Concept Designers|Event Professionals/i],
];

for (const [path, heading] of directories) {
  test(`${path} uses the shared truthful professional directory`, async ({ page }) => {
    const errors = trackErrors(page);
    const response = await gotoAndSettle(page, path);
    expect(response.status()).toBeLessThan(400);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    await expect(page.getByText("Loading profiles…")).toHaveCount(0);
    await expect(page.getByText("Profile checks")).toBeVisible();
    await expect(page.getByPlaceholder("Name, place, or specialty")).toBeVisible();
    await expect(page.getByText(/Your saves stay private|Private saves/i)).toBeVisible();
    await expect(page.getByText("What We Verify")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test("professional directory filters stay compact on a phone and preserve sort", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await gotoAndSettle(page, "/researchers");
  const filters = page.getByRole("button", { name: /^Filters/ });
  const sort = page.getByRole("combobox", { name: "Sort" });
  await expect(filters).toBeInViewport();
  await expect(sort).toBeHidden();
  await expect.poll(async () => {
    if (await filters.getAttribute("aria-expanded") !== "true") await filters.click();
    return filters.getAttribute("aria-expanded");
  }, { timeout: 15000 }).toBe("true");
  await sort.selectOption("credential");
  await expect(filters).toHaveText("Filters (1)");
  await filters.click();
  await expect(sort).toBeHidden();
  await filters.click();
  await expect(sort).toHaveValue("credential");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("professional cards expose stable profile and private-interest actions without nesting controls", async ({ page }) => {
  await gotoAndSettle(page, "/brokers");
  const directory = page.getByRole("region", { name: "Property Advisors directory" });
  const firstCard = directory.getByRole("article").first();
  await expect(firstCard.getByRole("link", { name: /View advisor/i })).toHaveAttribute("href", /\/brokers\//);
  await expect(firstCard.locator("a button, button a")).toHaveCount(0);
  const saveButton = firstCard.getByRole("button", { name: /Save interest/i });
  const signedOutMessage = firstCard.getByText(/Sign in to keep this interest private/i);
  // The server-rendered card can become actionable before the client island's
  // handler is attached on a constrained phone. Retry real, actionability-
  // checked clicks until the signed-out state confirms hydration; never force.
  await expect.poll(async () => {
    if (!(await signedOutMessage.isVisible().catch(() => false))) await saveButton.click();
    return signedOutMessage.isVisible().catch(() => false);
  }, { timeout: 15000 }).toBe(true);
  await expect(firstCard.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
});

test("professional directory is contained and motionless when requested", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const viewport of [{ width: 320, height: 720 }, { width: 390, height: 844 }, { width: 1440, height: 1000 }]) {
    await page.setViewportSize(viewport);
    await gotoAndSettle(page, "/photographers");
    const geometry = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
    expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth + 1);
    await expect(page.locator("canvas")).toHaveCount(0);
    const card = page.locator("article").first();
    if (await card.count()) expect(await card.evaluate((node) => getComputedStyle(node).transform)).toBe("none");
  }
});
