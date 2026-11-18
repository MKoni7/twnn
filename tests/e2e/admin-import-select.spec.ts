import "../support/load-env";
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { createTestAdmin, deleteTestAdmin, type TestUser } from "../support/supabase";
import { testSql } from "../support/db";
import { SEED_SUPPLIER } from "../fixtures/imports/generate";

// Import review: ticking a row (and select all / clear) shows at once, even while the server is slow;
// the other checkboxes stay usable and the publish count follows immediately.
const P = `E2esel${randomUUID().slice(0, 6)}`;
let admin: TestUser;
let batchId: string | undefined;

test.beforeAll(async () => {
  admin = await createTestAdmin("e2e-import-select-admin");
});

test.afterAll(async () => {
  if (admin) await deleteTestAdmin(admin.id);
  if (!batchId) return;
  const sql = testSql();
  try {
    await sql`delete from import_batches where id = ${batchId}`;
  } finally {
    await sql.end();
  }
});

test("row selection is instant while the server is slow", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "one browser is enough for this flow");
  test.setTimeout(120_000);

  await page.goto("/admin/login");
  await page.getByLabel(/email/i).fill(admin.email);
  await page.getByLabel(/password/i).fill(admin.password);
  await expect
    .poll(async () => page.locator('input[name="cf-turnstile-response"]').inputValue().catch(() => ""), { timeout: 30_000 })
    .not.toBe("");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await expect(page).toHaveURL(/\/admin(?!\/login)/, { timeout: 30_000 });

  const csv = ["product_name,category,cny_cost,supplier,weight_g", ...[1, 2, 3].map((n) => `${P} Tee ${n},t-shirts,30,${SEED_SUPPLIER},250`)].join("\n");
  await page.goto("/admin/imports");
  await page.locator('input[type="file"][name="file"]').setInputFiles({ name: "select.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: "Upload and review" }).click();
  await expect(page).toHaveURL(/\/admin\/imports\/[0-9a-f-]{36}/, { timeout: 30_000 });
  batchId = /\/admin\/imports\/([0-9a-f-]{36})/.exec(page.url())![1];
  await expect(page.getByText("0 of 3 valid or warning rows selected")).toBeVisible();

  // Slow every server action down by 3 s: anything that waits for the server would miss the short timeouts below.
  // Next.js sends server actions one at a time, so count the finished ones before reloading.
  let actionsDone = 0;
  page.on("response", (res) => {
    if (res.request().method() === "POST" && res.request().headers()["next-action"]) actionsDone++;
  });
  await page.route("**/admin/imports/**", async (route) => {
    if (route.request().method() === "POST" && route.request().headers()["next-action"]) await new Promise((r) => setTimeout(r, 3000));
    await route.continue();
  });

  const box = (n: number) => page.getByRole("checkbox", { name: `Select row ${n}` });
  await box(2).check();
  await expect(box(2)).toBeChecked({ timeout: 500 });
  await expect(page.getByText("1 of 3 valid or warning rows selected")).toBeVisible({ timeout: 500 });
  await expect(page.getByRole("button", { name: "Publish 1 selected" })).toBeEnabled({ timeout: 500 });
  await expect(box(3)).toBeEnabled();
  await box(3).check();
  await expect(box(3)).toBeChecked({ timeout: 500 });
  await expect(page.getByText("2 of 3 valid or warning rows selected")).toBeVisible({ timeout: 500 });

  await page.getByRole("button", { name: "Clear selection" }).click();
  await expect(page.getByText("0 of 3 valid or warning rows selected")).toBeVisible({ timeout: 500 });
  await expect(box(2)).not.toBeChecked({ timeout: 500 });
  await page.getByRole("button", { name: "Select all valid" }).click();
  await expect(page.getByText("3 of 3 valid or warning rows selected")).toBeVisible({ timeout: 500 });
  await expect(box(4)).toBeChecked({ timeout: 500 });

  // Once the four slow calls (two ticks, clear, select all) finish, the server agrees after a reload.
  await expect.poll(() => actionsDone, { timeout: 40_000 }).toBeGreaterThanOrEqual(4);
  await page.unrouteAll({ behavior: "wait" });
  await page.reload();
  await expect(page.getByText("3 of 3 valid or warning rows selected")).toBeVisible();
  for (const n of [2, 3, 4]) await expect(box(n)).toBeChecked();
});
