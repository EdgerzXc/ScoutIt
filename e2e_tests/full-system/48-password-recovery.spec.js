import { expect, test } from "@playwright/test";

test("sign-in methods focus the next field and distinguish a new password", async ({ page }) => {
  const next = "/dashboard/crm?view=appointments";
  await page.route("https://accounts.google.com/**", route => route.abort());
  await page.goto(`/onboarding?next=${encodeURIComponent(next)}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText(/Google sign-in is temporarily unavailable. Use email/)).toBeVisible({ timeout: 20000 });
  const email = page.getByLabel("Email address");
  const password = page.getByLabel("Password", { exact: true });
  await page.getByRole("button", { name: "Sign in with a code" }).press("Enter");
  await expect(email).toBeFocused();
  await email.fill("reader@example.test");
  await page.getByRole("button", { name: "Sign in with a password" }).press("Enter");
  await expect(password).toBeFocused();
  await expect(password).toHaveAttribute("autocomplete", "current-password");
  await password.fill("test fixture password");
  await page.getByRole("button", { name: "Create a new ScoutIt account" }).press("Enter");
  await expect(password).toBeFocused();
  await expect(password).toHaveAttribute("autocomplete", "new-password");
  await expect(password).toHaveValue("");
  await page.getByRole("button", { name: "I already have an account" }).click();
  await expect(password).toHaveAttribute("autocomplete", "current-password");
  await expect(email).toHaveValue("reader@example.test");
  expect(new URL(page.url()).searchParams.get("next")).toBe(next);
});

test("email code stays with the requesting address and offers a retry or password", async ({ page, baseURL }) => {
  test.skip(!["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname), "Local provider fixtures only");
  const sent = [];
  const verified = [];
  const passwordAttempts = [];
  let finishDelivery;
  const delivery = new Promise(resolve => { finishDelivery = resolve; });
  const origin = new URL(baseURL).origin;
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === origin && !url.pathname.startsWith("/auth/v1/")) return route.continue();
    if (url.hostname === "challenges.cloudflare.com" && url.pathname.endsWith("/api.js")) {
      return route.fulfill({ contentType: "application/javascript", body: `
        let widget;
        window.turnstile = {
          ready(fn) { fn(); },
          render(_, options) { widget = options; queueMicrotask(() => widget.callback("fixture")); return "local"; },
          reset() { queueMicrotask(() => widget.callback("fixture")); },
          remove() {}
        };
        const onload = new URL(document.currentScript.src).searchParams.get("onload");
        if (onload) window[onload]?.();
      ` });
    }
    if (!url.pathname.startsWith("/auth/v1/")) return route.abort();
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
      "access-control-expose-headers": "x-supabase-api-version",
      "x-supabase-api-version": "2024-01-01",
    };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (url.pathname.endsWith("/otp")) {
      sent.push(request.postDataJSON().email);
      await delivery;
      return route.fulfill({ headers, json: {} });
    }
    if (url.pathname.endsWith("/verify")) {
      verified.push(request.postDataJSON().email);
      return route.fulfill({ status: 403, headers, json: { code: "otp_expired", message: "Code expired" } });
    }
    if (url.pathname.endsWith("/token") && url.searchParams.get("grant_type") === "password") {
      passwordAttempts.push(request.postDataJSON().email);
      return route.fulfill({ status: 400, headers, json: { code: "invalid_credentials", message: "Invalid login credentials" } });
    }
    return route.abort();
  });
  await page.goto("/onboarding", { waitUntil: "domcontentloaded" });
  await expect(page.getByText(/Google sign-in is temporarily unavailable. Use email/)).toBeVisible({ timeout: 20000 });
  const email = page.getByLabel("Email address");
  const code = page.getByLabel("Verification code", { exact: true });
  const send = page.getByRole("button", { name: /Send verification code/ });
  await page.getByRole("button", { name: "Sign in with a code" }).click();
  await email.fill("first@example.test");
  await send.click({ timeout: 10000 });
  try {
    await expect(page.getByRole("button", { name: /Sending code/ })).toBeDisabled();
    await expect(email).not.toBeEditable();
    await expect(page.getByRole("button", { name: "Sign in with a password" })).toBeDisabled();
  } finally {
    finishDelivery();
  }
  await expect(code).toBeFocused();
  await code.fill("123456");
  await email.fill("corrected@example.test");
  await expect(code).toHaveCount(0);
  await expect(send).toBeEnabled();
  await email.press("Enter");
  await expect(code).toBeFocused();
  await expect(code).toHaveValue("");
  await expect(code).toHaveAttribute("autocomplete", "one-time-code");
  await code.fill("654321");
  await code.press("Enter");
  await expect.poll(() => verified).toEqual(["corrected@example.test"]);
  await expect(page.getByText(/This sign-in code is invalid or expired/)).toBeVisible();
  await expect(code).toBeFocused();
  await page.getByRole("button", { name: "Request a new code" }).click();
  await expect(email).toHaveValue("corrected@example.test");
  await expect(send).toBeEnabled();
  await send.click();
  await expect(code).toBeFocused();
  await page.getByRole("button", { name: "Sign in with a password" }).click();
  const password = page.getByLabel("Password", { exact: true });
  await expect(password).toBeFocused();
  await password.fill("test fixture password");
  const signIn = page.getByRole("button", { name: /Sign in with email/ });
  await expect(signIn).toBeEnabled();
  await password.press("Enter");
  await expect.poll(() => passwordAttempts).toEqual(["corrected@example.test"]);
  await expect(signIn).toBeEnabled();
  await expect(page.getByRole("link", { name: "Forgot password?" })).toBeVisible();
  expect(sent).toEqual(["first@example.test", "corrected@example.test", "corrected@example.test"]);
});

test("recovery preserves the workspace destination and moves focus through its code fields", async ({ page }) => {
  const next = "/dashboard/inbox?view=active#threads";
  await page.goto(`/login?next=${encodeURIComponent(next)}`);
  await expect(page.getByRole("heading", { name: "Sign in or create an account" })).toBeVisible();
  const recoveryDocument = page.waitForResponse(response => response.request().isNavigationRequest()
    && new URL(response.url()).pathname === "/reset-password");
  await page.getByRole("link", { name: "Forgot password?" }).click();
  const response = await recoveryDocument;
  expect(response.status()).toBe(200);
  expect(new URL(response.url()).searchParams.get("next")).toBe(next);
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");

  const email = page.getByLabel("Email address");
  await email.fill("tester@example.test");
  const haveCode = page.getByRole("button", { name: "I have a code" });
  const code = page.getByLabel("Reset code");
  await expect.poll(async () => {
    if (await haveCode.isVisible()) await haveCode.press("Enter");
    return code.isVisible();
  }, { timeout: 15000 }).toBe(true);
  await expect(code).toBeFocused();
  await expect(email).toHaveValue("tester@example.test");
  await email.fill("updated@example.test");
  await page.getByRole("button", { name: "Request a new code" }).press("Enter");
  await expect(email).toBeFocused();
  await expect(email).toHaveValue("updated@example.test");
  await page.getByRole("link", { name: "Back to sign-in" }).click();
  await expect(page.getByRole("heading", { name: "Sign in or create an account" })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("next")).toBe(next);
});

test("accepts a valid recovery code after an expired attempt without persisting a session", async ({ page }) => {
  const email = "recovery@example.com";
  const password = "A fresh password 38!";
  const user = { id: "00000000-0000-4000-8000-000000000001", email, aud: "authenticated" };
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const claims = Buffer.from(JSON.stringify({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url");
  const requests = [];
  let verifyAttempts = 0;

  await page.route("**/auth/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
      "access-control-allow-methods": "POST, PUT, OPTIONS",
      "access-control-expose-headers": "x-supabase-api-version",
      "x-supabase-api-version": "2024-01-01",
    };
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers });

    if (path.endsWith("/verify") && method === "POST") {
      requests.push({ path, body: request.postDataJSON() });
      verifyAttempts += 1;
      if (verifyAttempts === 1) {
        return route.fulfill({ status: 403, headers, json: { code: "otp_expired", message: "expired" } });
      }
      return route.fulfill({ headers, json: {
        access_token: `${header}.${claims}.fixture`,
        refresh_token: "fixture-refresh-token",
        token_type: "bearer",
        expires_in: 3600,
        user,
      } });
    }
    if (path.endsWith("/user") && method === "PUT") {
      requests.push({ path, body: request.postDataJSON() });
      return route.fulfill({ headers, json: user });
    }
    if (path.endsWith("/logout") && method === "POST") {
      requests.push({ path });
      return route.fulfill({ status: 204, headers });
    }
    return route.fulfill({ status: 401, headers, json: { code: "session_not_found" } });
  });

  await page.goto("/reset-password?step=code&next=%2Fdashboard%2Finbox");
  await expect(page.getByRole("heading", { name: "Reset your password" })).toBeVisible();
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Reset code").fill("123456");
  await page.getByLabel("New password", { exact: true }).fill(password);
  await page.getByLabel("Confirm new password").fill(password);
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByText("This code is invalid or has expired. Request a new code and try again.", { exact: true })).toBeVisible();

  await page.getByLabel("Reset code").fill("654321");
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByRole("heading", { name: "Password updated" })).toBeFocused();
  await expect(page.getByRole("link", { name: "Back to sign-in" })).toHaveAttribute("href", "/onboarding?next=%2Fdashboard%2Finbox");
  expect(requests).toEqual([
    { path: "/auth/v1/verify", body: expect.objectContaining({ email, token: "123456", type: "recovery" }) },
    { path: "/auth/v1/verify", body: expect.objectContaining({ email, token: "654321", type: "recovery" }) },
    { path: "/auth/v1/user", body: expect.objectContaining({ password }) },
    { path: "/auth/v1/logout" },
  ]);
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.includes("auth-token") || key.includes("password-recovery")))).toEqual([]);
});
