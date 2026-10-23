import "../support/load-env";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import { testSql } from "../support/db";
import { stubTurnstile } from "../support/turnstile-stub";
import { createTestAdmin, deleteTestAdmin, type TestUser } from "../support/supabase";

// M5 AC3 through the UI: submit /request-item with two small photos, then the admin finds the request, opens
// a private photo through the admin-only route and an anonymous visitor cannot.

const email = `e2e-request-${randomUUID().slice(0, 8)}@example.test`;
let admin: TestUser;

test.beforeAll(async () => {
  admin = await createTestAdmin("e2e-request-admin");
});
test.afterAll(async () => {
  const sql = testSql();
  try {
    const reqs = await sql`select r.id from custom_requests r join customers c on c.id = r.customer_id where c.email = ${email}`;
    const ids = reqs.map((r) => r.id as string);
    if (ids.length) {
      await sql`delete from email_log where custom_request_id = any(${ids})`;
      await sql`delete from custom_request_images where custom_request_id = any(${ids})`;
      await sql`delete from custom_requests where id = any(${ids})`;
    }
    await sql`delete from customers where email = ${email}`;
  } finally {
    await sql.end();
  }
  await deleteTestAdmin(admin.id);
});

async function adminLogin(page: Page, user: TestUser) {
  await page.goto("/admin/login");
  await page.getByLabel(/email/i).fill(user.email);
  await page.getByLabel(/password/i).fill(user.password);
  await expect
    .poll(async () => page.locator('input[name="cf-turnstile-response"]').inputValue().catch(() => ""), { timeout: 30_000 })
    .not.toBe("");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await expect(page).toHaveURL(/\/admin(?!\/login)/, { timeout: 30_000 });
}

test("customer sends an item request with two photos; admin sees it and its private photos", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "one browser is enough for this flow");
  test.setTimeout(180_000);
  await stubTurnstile(page);

  const photos = await Promise.all(
    ["#c44", "#48c"].map(async (bg, i) => ({
      name: `photo-${i + 1}.png`,
      mimeType: "image/png",
      buffer: await sharp({ create: { width: 320, height: 240, channels: 3, background: bg } }).png().toBuffer(),
    })),
  );

  await page.goto("/request-item");
  await page.getByLabel("What are you looking for?").fill("E2E wool overcoat");
  await page.locator("#r-files").setInputFiles(photos);
  await expect(page.getByRole("status").filter({ hasText: /2/ }).first()).toBeVisible({ timeout: 30_000 });
  await page.getByLabel("Link to the item (optional)").fill("https://example.com/overcoat");
  await page.getByLabel("Size (optional)").fill("M");
  await page.getByLabel("Colour (optional)").fill("Camel");
  await page.getByLabel(/Under \$50/).check();
  await page.getByLabel("Notes (optional)").fill("E2E request notes");
  await page.getByLabel("First name").fill("Rita");
  await page.getByLabel("Last name").fill("Requester");
  await page.getByLabel("Email (required)").fill(email);
  await expect
    .poll(async () => page.locator('input[name="turnstileToken"]').inputValue().catch(() => "x"), { timeout: 30_000 })
    .not.toBe("");
  // Wait for both uploads to finish (the submit button reads "Uploading images…" meanwhile).
  await expect(page.getByRole("button", { name: "Send request" })).toBeEnabled({ timeout: 60_000 });
  // Re-check the Turnstile token right before submitting: under a full parallel run the widget
  // can be reset (error/expired callback) while uploads are in flight.
  await expect
    .poll(async () => page.locator('input[name="turnstileToken"]').inputValue().catch(() => ""), { timeout: 90_000 })
    .not.toBe("");
  await page.getByRole("button", { name: "Send request" }).click();

  const reference = page.getByText(/R-[A-Z0-9]{6}/).first();
  await expect(reference).toBeVisible({ timeout: 60_000 });
  const ref = (await reference.textContent())!.match(/R-[A-Z0-9]{6}/)![0];

  const sql = testSql();
  let requestId = "";
  try {
    const [row] = await sql`select r.id, (select count(*)::int from custom_request_images i where i.custom_request_id = r.id) as images from custom_requests r where r.reference = ${ref}`;
    requestId = row!.id as string;
    expect(row!.images).toBe(2);
    await expect.poll(async () => (await sql`select status from email_log where custom_request_id = ${requestId}`)[0]?.status).toBeDefined();
  } finally {
    await sql.end();
  }

  // An anonymous visitor gets nothing from the private file route.
  const anon = await browser.newContext();
  const anonRes = await anon.request.get(`/api/files/private/request/${randomUUID()}/400.webp`);
  expect([401, 404]).toContain(anonRes.status());
  await anon.close();

  // Admin: list -> detail -> photos load through the admin-only route.
  await adminLogin(page, admin);
  await page.goto("/admin/custom-requests?status=new");
  await page.getByRole("link", { name: ref }).click();
  await expect(page.getByRole("heading", { name: ref })).toBeVisible();
  await expect(page.getByText("E2E wool overcoat").first()).toBeVisible();
  await expect(page.getByText(email).first()).toBeVisible();
  const imgs = page.getByRole("img", { name: /Customer photo/ });
  await expect(imgs).toHaveCount(2);
  for (let i = 0; i < 2; i++) {
    await expect.poll(async () => imgs.nth(i).evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  }

  // Status change is persisted.
  await page.locator('select[name="status"]').selectOption("reviewing");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.reload();
  await expect(page.locator('select[name="status"]')).toHaveValue("reviewing");
});
