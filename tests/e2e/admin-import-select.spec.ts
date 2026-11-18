import "../support/load-env";
import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import sharp from "sharp";
import { createTestAdmin, deleteTestAdmin, type TestUser } from "../support/supabase";
import { testSql } from "../support/db";
import { SEED_SUPPLIER } from "../fixtures/imports/generate";

// Import review: ticking a row (and select all / clear) shows at once, even while the server is slow;
// the other checkboxes stay usable and the publish count follows immediately.
const P = `E2esel${randomUUID().slice(0, 6)}`;
let admin: TestUser;
const batchIds: string[] = [];

test.beforeAll(async () => {
  admin = await createTestAdmin("e2e-import-select-admin");
});

test.afterAll(async () => {
  if (admin) await deleteTestAdmin(admin.id);
  if (batchIds.length === 0) return;
  const sql = testSql();
  try {
    await sql`delete from import_batches where id in ${sql(batchIds)}`;
    await sql`delete from products where slug like ${`${P.toLowerCase()}%`}`;
  } finally {
    await sql.end();
  }
});

async function signIn(page: Page) {
  await page.goto("/admin/login");
  await page.getByLabel(/email/i).fill(admin.email);
  await page.getByLabel(/password/i).fill(admin.password);
  await expect
    .poll(async () => page.locator('input[name="cf-turnstile-response"]').inputValue().catch(() => ""), { timeout: 30_000 })
    .not.toBe("");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await expect(page).toHaveURL(/\/admin(?!\/login)/, { timeout: 30_000 });
}

async function uploadCsv(page: Page, csv: string) {
  await page.goto("/admin/imports");
  await page.locator('input[type="file"][name="file"]').setInputFiles({ name: "select.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: "Upload and review" }).click();
  await expect(page).toHaveURL(/\/admin\/imports\/[0-9a-f-]{36}/, { timeout: 30_000 });
  batchIds.push(/\/admin\/imports\/([0-9a-f-]{36})/.exec(page.url())![1]!);
}

test("row selection is instant while the server is slow", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "one browser is enough for this flow");
  test.setTimeout(120_000);

  await signIn(page);
  await uploadCsv(page, ["product_name,category,cny_cost,supplier,weight_g", ...[1, 2, 3].map((n) => `${P} Tee ${n},t-shirts,30,${SEED_SUPPLIER},250`)].join("\n"));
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

test("each row shows its photo, and a selected row publishes as a draft", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "one browser is enough for this flow");
  test.setTimeout(120_000);
  await signIn(page);
  await uploadCsv(page, ["product_name,category,cny_cost,supplier,weight_g,image_refs", `${P} Photo tee,t-shirts,30,${SEED_SUPPLIER},250,${P}-missing.png|${P}-front.png`, `${P} Bare tee,t-shirts,30,${SEED_SUPPLIER},250,`].join("\n"));

  const png = await sharp({ create: { width: 600, height: 800, channels: 3, background: "#4a6b8a" } }).png().toBuffer();
  await page.locator('input[type="file"][name="files"]').setInputFiles({ name: `${P}-front.png`, mimeType: "image/png", buffer: png });
  await page.getByRole("button", { name: "Upload images" }).click();
  const photoRow = page.getByRole("row").filter({ hasText: `${P} Photo tee` });
  const thumb = photoRow.locator("img");
  await expect(thumb).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => thumb.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0), { timeout: 15_000 }).toBe(true);
  // A table squeezes an image cell to nothing unless the image keeps its size; check it is really 56 px wide,
  // also in a narrow window where every column is pushed to its minimum.
  await page.setViewportSize({ width: 640, height: 900 });
  expect((await thumb.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(50);
  await expect(page.getByRole("row").filter({ hasText: `${P} Bare tee` }).getByText("No photo")).toBeVisible();

  await page.getByRole("checkbox", { name: "Select row 2" }).check();
  await expect(page.getByRole("button", { name: "Publish 1 selected" })).toBeEnabled();
  await page.getByRole("button", { name: "Publish 1 selected" }).click();
  await expect(page.getByText(/1 created, 0 updated.*Done\./)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("link", { name: /published \(1\)/ })).toBeVisible();
  // The thumbnail still shows after publishing (the photo now belongs to the product).
  await expect(photoRow.locator("img")).toBeVisible();
});
