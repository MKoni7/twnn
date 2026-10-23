import "../support/load-env";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import { createTestAdmin, deleteTestAdmin, type TestUser } from "../support/supabase";
import { testSql } from "../support/db";

// M3 admin catalogue, end to end: log in, create a product, add a supplier source (engine prices the
// tier), generate variants, upload an image, publish, and see it on the storefront.
const slug = `e2e-admin-${randomUUID().slice(0, 8)}`;

let admin: TestUser;
test.beforeAll(async () => {
  admin = await createTestAdmin("e2e-catalogue-admin");
});

async function login(page: Page) {
  await page.goto("/admin/login");
  await page.getByLabel(/email/i).fill(admin.email);
  await page.getByLabel(/password/i).fill(admin.password);
  await expect
    .poll(async () => page.locator('input[name="cf-turnstile-response"]').inputValue().catch(() => ""), { timeout: 30_000 })
    .not.toBe("");
  await page.getByRole("button", { name: /sign in|log in/i }).click();
  await expect(page).toHaveURL(/\/admin(?!\/login)/, { timeout: 30_000 });
}

test.afterAll(async () => {
  if (admin) await deleteTestAdmin(admin.id);
  const sql = testSql();
  try {
    await sql`delete from products where slug = ${slug}`;
  } finally {
    await sql.end();
  }
});

test("admin creates, prices and publishes a product that appears on the storefront", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "one browser is enough for this flow");
  test.setTimeout(120_000);
  await login(page);

  await page.goto("/admin/products/new");
  await page.getByLabel("Name", { exact: true }).fill("E2E admin tee");
  await page.getByLabel(/^Slug/).fill(slug);
  await page.getByRole("combobox", { name: /^Category/ }).selectOption({ label: "- T-shirts" });
  await page.getByLabel("Estimated weight (g)").fill("300");
  await page.getByRole("button", { name: "Create product" }).click();
  await expect(page).toHaveURL(/\/admin\/products\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "E2E admin tee" })).toBeVisible();

  // Publish is blocked until the rules are met.
  await expect(page.getByText(/Add at least one product image/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish" })).toBeDisabled();

  // Variants.
  const variants = page.locator("section", { hasText: "Sizes x colours" });
  await variants.getByLabel("Sizes").fill("S, M");
  await variants.getByLabel("Colours").fill("Black");
  await variants.getByRole("button", { name: "Generate variants" }).click();
  await expect(variants.getByText("Variants generated.")).toBeVisible();

  // Primary source: the engine prices the tier (52 + 6 CNY at the default FX = CAD 18.00).
  const tiers = page.locator("section", { hasText: "Quality tiers, sources and pricing" });
  await tiers.getByText("Add source").first().click();
  const sourceForm = tiers.locator("form", { hasText: "Domestic shipping est." }).last();
  await sourceForm.getByLabel("Supplier").selectOption({ label: "Seed Supplier A (synthetic)" });
  await sourceForm.getByLabel("Cost (CNY)").fill("52.00");
  await sourceForm.getByLabel("Domestic shipping est. (CNY)").fill("6.00");
  await sourceForm.getByRole("button", { name: "Add source" }).click();
  await expect(sourceForm.getByText("Source saved and tier repriced.")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/Current CAD 18\.00/)).toBeVisible({ timeout: 15_000 });
  // Live engine panel shows server-computed numbers.
  await expect(tiers.getByText("Recommended price").first()).toBeVisible();
  await expect(tiers.getByText("CAD 18.00").first()).toBeVisible();

  // Image upload (re-encoded server side) and attach.
  const png = await sharp({ create: { width: 800, height: 1000, channels: 3, background: "#998877" } }).png().toBuffer();
  const uploader = page.locator("form", { hasText: "Upload and attach" });
  await uploader.locator('input[type="file"]').setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: png });
  await uploader.getByLabel("Alt text").fill("A plain tee on a hanger");
  await uploader.getByRole("button", { name: "Upload and attach" }).click();
  await expect(page.getByAltText("A plain tee on a hanger")).toBeVisible({ timeout: 30_000 });

  // A non-image is rejected with a clear message and nothing is stored.
  await uploader.locator('input[type="file"]').setInputFiles({ name: "evil.png", mimeType: "image/png", buffer: Buffer.from("<svg onload=alert(1)>") });
  await uploader.getByLabel("Alt text").fill("bad");
  await uploader.getByRole("button", { name: "Upload and attach" }).click();
  await expect(uploader.getByText("Only JPEG, PNG and WebP images are accepted.")).toBeVisible({ timeout: 15_000 });

  // Publish.
  await expect(page.getByText("All publish rules are met.")).toBeVisible();
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.locator("h1 + span, h1 ~ span").filter({ hasText: "active" }).first()).toBeVisible({ timeout: 15_000 });

  // Storefront shows it with the engine price.
  await page.goto(`/product/${slug}`);
  await expect(page.getByRole("heading", { name: "E2E admin tee" })).toBeVisible();
  await expect(page.getByText(/\$18(\.00)?/).first()).toBeVisible();
});
