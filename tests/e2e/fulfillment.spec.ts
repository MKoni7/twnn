import "../support/load-env";
import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { testSql } from "../support/db";
import { createTestUser, deleteTestUser, type TestUser } from "../support/supabase";

// M6 acceptance end to end (TESTING §5.6): a paid order goes through a purchasing batch -> warehouse receipt -> haul
// (packing, shipped with tracking, arrived) -> order ready -> completed; the customer reviews the item on the tracking
// page, the admin approves it, and the product page shows it with the Verified Purchase badge.

const tag = randomUUID().slice(0, 8);
const email = `e2e-ful-${tag}@example.test`;
const batchCode = `PB-E2E-${tag}`;
const haulCode = `H-E2E-${tag}`;
const trackingNumber = `E2E${tag.toUpperCase()}CN`;
const reviewText = `E2E fulfillment review ${tag}: fabric is thick and the stitching is clean.`;
const PRODUCT = { slug: "oversized-plain-tee", size: "M", colour: "Grey" };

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

async function waitForTurnstile(page: Page) {
  await expect
    .poll(async () => page.locator('input[name="turnstileToken"]').inputValue().catch(() => "x"), { timeout: 30_000 })
    .not.toBe("");
}

/**
 * Clicks an ActionForm's submit button inside `scope` and waits for its success message, or, for transitions that
 * unmount the form (and its message), for a locator showing the new state.
 */
async function submit(scope: Locator, label: string | RegExp, done: string | Locator) {
  await scope.getByRole("button", { name: label, exact: true }).click();
  const target = typeof done === "string" ? scope.page().getByText(done, { exact: true }).first() : done;
  await expect(target).toBeVisible({ timeout: 30_000 });
}

async function rate(page: Page, legend: string, n: number) {
  await page
    .locator("fieldset")
    .filter({ has: page.locator("legend", { hasText: legend }) })
    .locator("label")
    .filter({ hasText: `${n} out of 5` })
    .click();
}

// Own admin account, as in order-flow.spec.ts: other specs sign the seeded admin out (Supabase global scope).
let admin: TestUser;
let productId = "";
let originalWeight: number | null = null;
test.beforeAll(async () => {
  admin = await createTestUser("e2e-ful-admin");
  const sql = testSql();
  try {
    await sql`insert into admins (auth_user_id, email, display_name, active) values (${admin.id}, ${admin.email}, 'E2E fulfillment admin', true)`;
    const [p] = await sql`select p.id, pi.actual_warehouse_weight_g from products p left join product_internal pi on pi.product_id = p.id where p.slug = ${PRODUCT.slug}`;
    productId = p!.id as string;
    originalWeight = (p!.actual_warehouse_weight_g as number | null) ?? null;
  } finally {
    await sql.end();
  }
});
test.afterAll(async () => {
  const sql = testSql();
  try {
    await sql`update admins set active = false where auth_user_id = ${admin.id}`;
  } finally {
    await sql.end();
  }
  await deleteTestUser(admin.id);
});

test("paid order -> batch -> warehouse -> haul -> ready -> complete -> review -> Verified Purchase", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "one browser is enough for this flow");
  test.setTimeout(300_000);
  const sql = testSql();

  try {
    // 1. Customer submits a one-line request.
    await page.goto(`/product/${PRODUCT.slug}`);
    for (const [legend, value] of [
      ["Size", PRODUCT.size],
      ["Colour", PRODUCT.colour],
    ] as const) {
      await page
        .locator("fieldset")
        .filter({ has: page.locator("legend", { hasText: legend }) })
        .locator("label")
        .filter({ hasText: new RegExp(`^${value}$`) })
        .click();
    }
    await page.getByRole("button", { name: "Add to request" }).click();
    await expect(page.getByText("Added to request").or(page.getByText("Updated in your request")).first()).toBeVisible();
    await page.goto("/cart");
    await page.getByLabel("First name").fill("Rami");
    await page.getByLabel("Last name").fill("Tester");
    await page.getByLabel("Email (required)").fill(email);
    await waitForTurnstile(page);
    await page.getByRole("button", { name: "Submit Order Request" }).click();
    await expect(page).toHaveURL(/\/order\/\d+\?t=[A-Za-z0-9_-]{43}$/, { timeout: 60_000 });
    const trackingPath = new URL(page.url());
    const orderNumber = Number(trackingPath.pathname.split("/").pop());
    const trackingHref = `${trackingPath.pathname}${trackingPath.search}`;

    // 2. Admin quotes, records acceptance and payment.
    const adminContext = await browser.newContext();
    const a = await adminContext.newPage();
    await adminLogin(a, admin);
    await a.goto(`/admin/orders/${orderNumber}`);
    await expect(a.getByRole("heading", { name: `Order #${orderNumber}` })).toBeVisible();
    await a.getByLabel("Customer logistics (CAD)").fill("20.00");
    await submit(a.locator("main"), "Save draft", "Draft saved.");
    await a.getByRole("button", { name: "Confirm quote" }).click();
    await expect(a.getByText("Quote Confirmed", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
    await a.getByLabel("How and when (internal)").fill("E2E phone call");
    await submit(a.locator("main"), "Record acceptance", a.getByText(/Accepted revision 1/));
    await submit(a.locator("main"), "Record payment", "Payment recorded.");
    const [order] = await sql`select id, status from orders where number = ${orderNumber}`;
    expect(order!.status).toBe("paid");

    // 3. Purchasing batch: create, add the item, start purchasing, record costs and order from the supplier.
    await a.goto("/admin/batches");
    await a.getByLabel("Code (optional)").fill(batchCode);
    // Creating a batch opens its page.
    await submit(a.locator("main"), "Create batch", a.getByRole("heading", { name: batchCode }));
    const batchUrl = a.url();
    await a.goto("/admin/batches");
    const batchValue = await a.locator('select[name="batchId"] option', { hasText: batchCode }).getAttribute("value");
    await a.locator('select[name="batchId"]').selectOption(batchValue!);
    await a.getByLabel(new RegExp(`^Add .+ from order ${orderNumber}$`)).check();
    // The form (and its message) disappears once nothing is left unbatched, so check the database instead.
    await a.getByRole("button", { name: "Add selected items to batch" }).click();
    await expect.poll(async () => (await sql`select count(*)::int as n from purchasing_batch_items b join purchasing_batches pb on pb.id = b.batch_id where pb.code = ${batchCode}`)[0]!.n, { timeout: 30_000 }).toBe(1);
    await a.goto(batchUrl);
    await expect(a.getByRole("heading", { name: batchCode })).toBeVisible();
    await submit(a.locator("main"), "Start purchasing", a.getByRole("button", { name: "Mark purchased", exact: true }));
    await a.getByLabel("Actual CNY to CAD rate").fill("0.19");
    await submit(a.locator("main"), "Save batch", "Batch saved.");
    await a.getByLabel("Platform order ref").fill(`E2E-${tag}`);
    await a.getByLabel("Actual domestic freight (CNY)").fill("5.00");
    await a.getByLabel(new RegExp(`^Actual unit cost for .+, order ${orderNumber}$`)).fill("28.50");
    await a.locator('select[name="status"]').selectOption("ordered");
    await submit(a.locator("main"), "Save supplier order", "Supplier order saved.");
    await expect.poll(async () => (await sql`select fulfillment_status from order_items where order_id = ${order!.id}`)[0]!.fulfillment_status).toBe("purchased");
    await page.goto(trackingHref);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    // 4. Warehouse: receive the unit, weigh it and clear it for consolidation.
    await a.goto("/admin/warehouse");
    const unit = a.locator("li").filter({ has: a.getByRole("link", { name: `#${orderNumber}`, exact: true }) }).first();
    await unit.getByText("Receive this unit").click();
    await unit.getByLabel("Weight (g)").fill("410");
    await unit.getByLabel("Condition").selectOption("ready");
    await unit.getByLabel("Box removed").check();
    await unit.getByRole("button", { name: "Save receipt" }).click();
    // The unit moves to "Ready for consolidation" on refresh, taking the form's message with it.
    await expect.poll(async () => (await sql`select w.status from warehouse_items w join order_items i on i.id = w.order_item_id where i.order_id = ${order!.id}`)[0]!.status, { timeout: 30_000 }).toBe("ready");

    // 5. Haul: create from the ready unit, enter costs and tracking, pack, ship, arrive.
    await a.goto("/admin/hauls");
    await a.getByLabel("Code (optional)").fill(haulCode);
    await a
      .locator("fieldset div")
      .filter({ has: a.getByText(`Order #${orderNumber}`, { exact: true }) })
      .getByRole("checkbox")
      .check();
    // Creating a haul opens its page.
    await submit(a.locator("main"), "Create haul", a.getByRole("heading", { name: haulCode }));
    await a.getByLabel("Initial freight (CNY)").fill("60.00");
    await a.getByLabel("Actual FX rate to CAD").fill("0.19");
    await a.getByLabel("Final parcel weight (g)").fill("410");
    await a.getByLabel("Chargeable weight (g)").fill("500");
    await a.getByLabel("Tracking number").fill(trackingNumber);
    await submit(a.locator("main"), "Save haul", "Haul saved.");
    await submit(a.locator("main"), "Start packing", a.getByRole("button", { name: "Mark shipped", exact: true }));
    await submit(a.locator("main"), "Mark shipped", a.getByRole("button", { name: "Mark in transit", exact: true }));

    // The customer sees the shipment and its tracking number.
    await page.reload();
    await expect(page.getByRole("heading", { name: "Shipment tracking" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Shipment tracking" }).getByText(trackingNumber, { exact: true })).toBeVisible();
    await expect.poll(async () => (await sql`select count(*)::int as n from email_log where order_id = ${order!.id} and template = 'haul_shipped'`)[0]!.n, { timeout: 30_000 }).toBe(1);

    await a.getByRole("button", { name: "Mark in transit", exact: true }).click();
    await expect(a.getByRole("button", { name: "Mark in transit", exact: true })).toHaveCount(0);
    await submit(a.locator("main"), "Mark arrived", a.getByRole("button", { name: "Close haul (lock costs)", exact: true }));
    await expect.poll(async () => (await sql`select fulfillment_status from order_items where order_id = ${order!.id}`)[0]!.fulfillment_status).toBe("arrived");

    // 6. Order ready, then completed (actual profit frozen).
    await a.goto(`/admin/orders/${orderNumber}`);
    await submit(a.locator("main"), "Mark ready", a.getByRole("button", { name: "Complete order", exact: true }));
    const allowIncomplete = a.getByLabel("Complete anyway (figures stored as incomplete)");
    if (await allowIncomplete.isVisible()) await allowIncomplete.check();
    await submit(a.locator("main"), "Complete order", a.getByText("Completed", { exact: true }).first());
    const [done] = await sql`select status, actual_gross_profit_cents, actual_acquisition_cents from orders where id = ${order!.id}`;
    expect(done!.status).toBe("completed");
    expect(done!.actual_acquisition_cents).not.toBeNull();
    expect(done!.actual_gross_profit_cents).not.toBeNull();

    // 7. The customer reviews the item on the tracking page.
    await page.reload();
    await page.getByText("Leave a review").first().click();
    await rate(page, "Overall rating", 5);
    await rate(page, "Quality", 4);
    await rate(page, "Value for money", 5);
    await page.getByLabel("True to size").check();
    await page.getByLabel("Your review (optional)").fill(reviewText);
    await page.getByRole("button", { name: "Submit review" }).click();
    await expect(page.getByText("Thanks — your review will appear after approval.")).toBeVisible({ timeout: 30_000 });

    // Pending reviews are not public.
    await page.goto(`/product/${PRODUCT.slug}`);
    await expect(page.getByText(reviewText)).toHaveCount(0);

    // 8. The admin approves it; the product page shows it with the Verified Purchase badge.
    await a.goto("/admin/reviews");
    const card = a.locator("li").filter({ hasText: reviewText });
    await card.getByRole("button", { name: "Approve", exact: true }).click();
    await expect.poll(async () => (await sql`select r.status from reviews r join order_items oi on oi.id = r.order_item_id where oi.order_id = ${order!.id}`)[0]?.status, { timeout: 30_000 }).toBe("approved");
    await expect.poll(
      async () => {
        await page.goto(`/product/${PRODUCT.slug}`);
        return page.locator("li, article").filter({ hasText: reviewText }).filter({ hasText: "Verified Purchase" }).count();
      },
      { timeout: 30_000 },
    ).toBeGreaterThan(0);
    await adminContext.close();
  } finally {
    // Test data cleanup, children first (closed hauls are locked by trigger; reset status before deleting).
    const ids = (await sql`select o.id from orders o join customers c on c.id = o.customer_id where c.email_normalized = ${email}`).map((r) => r.id as string);
    const hauls = (await sql`select id from hauls where code = ${haulCode}`).map((r) => r.id as string);
    if (hauls.length) {
      await sql`update hauls set status = 'arrived' where id = any(${hauls})`;
      await sql`delete from haul_items where haul_id = any(${hauls})`;
      await sql`delete from hauls where id = any(${hauls})`;
    }
    if (ids.length) {
      await sql`delete from review_images where review_id in (select r.id from reviews r join order_items oi on oi.id = r.order_item_id where oi.order_id = any(${ids}))`;
      await sql`delete from reviews where order_item_id in (select id from order_items where order_id = any(${ids}))`;
      await sql`delete from warehouse_items where order_item_id in (select id from order_items where order_id = any(${ids}))`;
      await sql`delete from purchasing_batch_items where order_item_id in (select id from order_items where order_id = any(${ids}))`;
    }
    const batches = (await sql`select id from purchasing_batches where code = ${batchCode}`).map((r) => r.id as string);
    if (batches.length) {
      await sql`delete from purchasing_batch_items where batch_id = any(${batches})`;
      await sql`delete from supplier_orders where batch_id = any(${batches})`;
      await sql`delete from purchasing_batches where id = any(${batches})`;
    }
    if (ids.length) {
      await sql`update orders set status = 'request_submitted', paid_at = null where id = any(${ids})`;
      await sql`delete from email_log where order_id = any(${ids})`;
      await sql`delete from order_events where order_id = any(${ids})`;
      await sql`delete from order_adjustments where order_id = any(${ids})`;
      await sql`delete from payments where order_id = any(${ids})`;
      await sql`delete from order_access_tokens where order_id = any(${ids})`;
      await sql`delete from order_items where order_id = any(${ids})`;
      await sql`delete from orders where id = any(${ids})`;
    }
    await sql`delete from customers where email_normalized = ${email}`;
    if (productId) await sql`update product_internal set actual_warehouse_weight_g = ${originalWeight} where product_id = ${productId}`;
    await sql.end();
  }
});
