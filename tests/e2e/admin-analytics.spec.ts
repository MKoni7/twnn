import "../support/load-env";
import { expect, test } from "@playwright/test";
import { createTestAdmin, deleteTestAdmin, type TestUser } from "../support/supabase";

// M7: the admin Analytics page (Postgres reports, ADMIN.md). Own admin account: logout elsewhere signs out globally.

let admin: TestUser;
test.beforeAll(async () => {
  admin = await createTestAdmin("e2e-analytics-page-admin");
});
test.afterAll(async () => {
  if (admin) await deleteTestAdmin(admin.id);
});

test("logged-out visit to /admin/analytics redirects to login and keeps next", async ({ page }) => {
  await page.goto("/admin/analytics");
  await expect(page).toHaveURL(/\/admin\/login/);
  expect(new URL(page.url()).searchParams.get("next")).toContain("/admin/analytics");
  await expect(page.getByRole("heading", { name: "Analytics" })).toHaveCount(0);
});

test("admin opens Analytics from the nav and sees every report section without errors", async ({ page }) => {
  test.setTimeout(120_000);
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));

  await page.goto("/admin/login");
  await page.getByLabel(/email/i).fill(admin.email);
  await page.getByLabel(/password/i).fill(admin.password);
  await expect.poll(async () => page.locator('input[name="cf-turnstile-response"]').inputValue().catch(() => ""), { timeout: 30_000 }).not.toBe("");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await expect(page).toHaveURL(/\/admin(?!\/login)/, { timeout: 30_000 });

  await page.getByRole("navigation", { name: "Admin" }).getByRole("link", { name: "Analytics" }).click();
  await expect(page).toHaveURL(/\/admin\/analytics$/);
  await expect(page.getByRole("heading", { level: 1, name: "Analytics" })).toBeVisible();
  for (const h of ["Orders by status", "Conversion: request to paid", "Revenue by month", "Expected vs actual profit by month", "Logistics margin", "Top products", "Traffic and funnel"]) {
    await expect(page.getByRole("heading", { level: 2, name: h }), h).toBeVisible();
  }
  // No error boundary / failure text, and the orders-by-status table lists the statuses.
  await expect(page.getByText(/something went wrong|application error|unexpected error/i)).toHaveCount(0);
  await expect(page.getByRole("table", { name: "Number of orders in each status" })).toBeVisible();
  expect(pageErrors).toEqual([]);

  // Admin pages are never indexed or cached.
  const res = await page.request.get("/admin/analytics");
  expect(res.status()).toBe(200);
  expect(res.headers()["x-robots-tag"]).toContain("noindex");
  expect(res.headers()["cache-control"]).toContain("no-store");
});
