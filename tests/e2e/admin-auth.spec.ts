import "../support/load-env";
import { expect, test, type Page } from "@playwright/test";
import { requireEnv } from "../support/load-env";
import { createTestAdmin, createTestUser, deleteTestAdmin, deleteTestUser, type TestUser } from "../support/supabase";

// M1 AC: admin auth end to end. Credentials come from .env.local / env and are never printed.
const GENERIC_ERROR = "Invalid email or password.";

async function fillLogin(page: Page, email: string, password: string) {
  await page.goto("/admin/login");
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/password/i).fill(password);
  // Turnstile test site key auto-passes; wait for the widget to write its token before submitting.
  await expect
    .poll(async () => page.locator('input[name="cf-turnstile-response"]').inputValue().catch(() => ""), {
      timeout: 30_000,
      message: "Turnstile test widget did not produce a token",
    })
    .not.toBe("");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
}

test.describe("platform basics", () => {
  test("GET /api/health returns 200 {ok:true}", async ({ request }) => {
    const res = await request.get("/api/health");
    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true });
  });

  test("baseline security headers are present", async ({ request }) => {
    const res = await request.get("/api/health");
    const h = res.headers();
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["x-frame-options"]?.toUpperCase()).toBe("DENY");
    expect(h["referrer-policy"]).toBeTruthy();
  });

  test("security headers are also set on the login page", async ({ request }) => {
    const res = await request.get("/admin/login");
    expect(res.status()).toBe(200);
    expect(res.headers()["x-content-type-options"]).toBe("nosniff");
    expect(res.headers()["x-frame-options"]?.toUpperCase()).toBe("DENY");
  });
});

test.describe("admin authentication", () => {
  let nonAdmin: TestUser;
  let admin: TestUser; // own admin: logout signs out globally, so never share a session with other specs

  test.beforeAll(async () => {
    nonAdmin = await createTestUser("e2e-nonadmin");
    admin = await createTestAdmin("e2e-auth-admin");
  });
  test.afterAll(async () => {
    if (nonAdmin) await deleteTestUser(nonAdmin.id);
    if (admin) await deleteTestAdmin(admin.id);
  });

  test("unauthenticated /admin redirects to /admin/login with next", async ({ page }) => {
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/admin\/login/);
    expect(new URL(page.url()).searchParams.get("next")).toBeTruthy();
  });

  test("unauthenticated nested admin path redirects to login", async ({ page }) => {
    await page.goto("/admin/orders");
    await expect(page).toHaveURL(/\/admin\/login/);
  });

  test("wrong password shows the single generic error", async ({ page }) => {
    await fillLogin(page, requireEnv("SEED_ADMIN_EMAIL"), "definitely-wrong-password-xyz");
    await expect(page.getByText(GENERIC_ERROR)).toBeVisible();
    await expect(page).toHaveURL(/\/admin\/login/);
  });

  test("unknown email shows the same generic error (no account enumeration)", async ({ page }) => {
    await fillLogin(page, "nobody-here@example.test", "definitely-wrong-password-xyz");
    await expect(page.getByText(GENERIC_ERROR)).toBeVisible();
  });

  test("admin logs in, sees their email, logs out and is redirected", async ({ page }) => {
    const email = admin.email;
    await fillLogin(page, email, admin.password);
    await expect(page).toHaveURL(/\/admin(?!\/login)/, { timeout: 30_000 });
    await expect(page.getByText(email, { exact: false }).first()).toBeVisible();

    // M-1: the Supabase session cookies are HttpOnly (scripts cannot read them).
    const authCookies = (await page.context().cookies()).filter((c) => /^sb-.*-auth-token/.test(c.name));
    expect(authCookies.length).toBeGreaterThan(0);
    for (const c of authCookies) {
      expect(c.httpOnly).toBe(true);
      expect(c.sameSite).toBe("Lax");
      expect(c.path).toBe("/");
    }
    expect(await page.evaluate(() => document.cookie)).not.toContain("auth-token");

    // Session persists across navigation.
    await page.goto("/admin");
    await expect(page).not.toHaveURL(/\/admin\/login/);

    await page.getByRole("button", { name: /log ?out|sign out/i }).click();
    await expect(page).toHaveURL(/\/admin\/login/);

    // After logout the shell is no longer reachable.
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/admin\/login/);
  });

  test("a non-admin auth user cannot reach the admin shell", async ({ page }) => {
    await fillLogin(page, nonAdmin.email, nonAdmin.password);
    // Rejected at login with the same generic error as a wrong password (no enumeration).
    // (Not networkidle: the Turnstile widget keeps a connection open.)
    await expect(page.getByText(GENERIC_ERROR)).toBeVisible();
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/admin\/login/);
    await expect(page.getByText(nonAdmin.email)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /log ?out|sign out/i })).toHaveCount(0);
  });
});
