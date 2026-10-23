import "../support/load-env";
import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { testSql } from "../support/db";
import { createTestUser, deleteTestUser, type TestUser } from "../support/supabase";

// M4 acceptance 1-3 and 7 (IMPLEMENTATION_PLAN): browse -> add 3 lines -> submit -> tracking page "Request Submitted"
// -> admin adjusts and confirms -> customer accepts on the tracking page -> admin records payment -> tracking "Paid".
// Also: forged prices in localStorage and in the action body change nothing; wrong/missing/other-order tokens are
// identical 404s; the tracking page sends no-referrer / no-store / noindex; the Track Order lookup re-sends the current link (D-D18).

const email = `e2e-order-${randomUUID().slice(0, 8)}@example.test`;
const LINES = [
  { slug: "oversized-plain-tee", size: "M", colour: "Grey", qty: 2 },
  { slug: "fleece-pullover-hoodie", size: "L", colour: "Black", qty: 1 },
  { slug: "minimal-leather-sneakers", size: "42", colour: "White", qty: 1 },
];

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

async function addToRequest(page: Page, line: (typeof LINES)[number]) {
  await page.goto(`/product/${line.slug}`);
  // Options are visually hidden radios behind chip labels: click the label.
  for (const [legend, value] of [
    ["Size", line.size],
    ["Colour", line.colour],
  ] as const) {
    await page
      .locator("fieldset")
      .filter({ has: page.locator("legend", { hasText: legend }) })
      .locator("label")
      .filter({ hasText: new RegExp(`^${value}$`) })
      .click();
  }
  await page.getByLabel("Quantity").fill(String(line.qty));
  await page.getByRole("button", { name: "Add to request" }).click();
  await expect(page.getByText("Added to request").or(page.getByText("Updated in your request")).first()).toBeVisible();
}

async function waitForTurnstile(page: Page) {
  // With a site key the widget fills `turnstileToken`; locally without one a placeholder is submitted.
  await expect
    .poll(async () => page.locator('input[name="turnstileToken"]').inputValue().catch(() => "x"), { timeout: 30_000 })
    .not.toBe("");
}

// This flow uses its own admin account: other specs sign the seeded admin out, which (Supabase global scope)
// would end this test's session mid-run when files run in parallel.
let admin: TestUser;
test.beforeAll(async () => {
  admin = await createTestUser("e2e-order-admin");
  const sql = testSql();
  try {
    await sql`insert into admins (auth_user_id, email, display_name, active) values (${admin.id}, ${admin.email}, 'E2E order admin', true)`;
  } finally {
    await sql.end();
  }
});
test.afterAll(async () => {
  // The admins row stays (audit_logs and order_events reference it) but is deactivated.
  const sql = testSql();
  try {
    await sql`update admins set active = false where auth_user_id = ${admin.id}`;
  } finally {
    await sql.end();
  }
  await deleteTestUser(admin.id);
});

test("request -> quote -> accept -> pay -> track, with tampering and token checks", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "one browser is enough for this flow");
  test.setTimeout(240_000);
  const sql = testSql();
  let orderNumber = 0;

  try {
    // 1. Customer browses and builds a three-line request.
    for (const line of LINES) await addToRequest(page, line);
    await page.goto("/cart");
    await expect(page.getByRole("heading", { name: "Send your request" })).toBeVisible();

    // Forged prices in localStorage are dropped on read; the cart only ever holds ids and quantities.
    await page.evaluate(() => {
      const raw = localStorage.getItem("request-cart:v1");
      const lines = JSON.parse(raw ?? "[]") as Record<string, unknown>[];
      localStorage.setItem("request-cart:v1", JSON.stringify(lines.map((l) => ({ ...l, unitPriceCents: 1, totalCents: 1, price: 0.01 }))));
    });
    await page.reload();
    await expect(page.getByRole("heading", { name: "Send your request" })).toBeVisible();

    await page.getByLabel("First name").fill("Ana");
    await page.getByLabel("Last name").fill("Tester");
    await page.getByLabel("Email (required)").fill(email);
    await page.getByLabel("Notes (optional)").fill("E2E order flow");

    // 2. A forged action body is rejected by the schema; nothing is created.
    let forged = 0;
    await page.route("**/cart", async (route) => {
      const req = route.request();
      const body = req.postData() ?? "";
      if (req.method() !== "POST" || !req.headers()["next-action"] || !body.includes("turnstileToken")) return route.continue();
      try {
        const parsed = JSON.parse(body) as Record<string, unknown>[];
        const arg = parsed[0] as { lines: Record<string, unknown>[] } & Record<string, unknown>;
        arg.totalCents = 1;
        arg.lines = arg.lines.map((l) => ({ ...l, unitPriceCents: 1 }));
        forged++;
        return route.continue({ postData: JSON.stringify(parsed) });
      } catch {
        return route.continue();
      }
    });
    await waitForTurnstile(page);
    await page.getByRole("button", { name: "Submit Order Request" }).click();
    await expect(page.getByRole("alert").filter({ hasText: /correct|fix/i }).first()).toBeVisible({ timeout: 30_000 });
    expect(forged).toBe(1);
    await expect(page).toHaveURL(/\/cart$/);
    expect((await sql`select count(*)::int as n from customers where email_normalized = ${email}`)[0]!.n).toBe(0);
    await page.unroute("**/cart");

    // 3. Genuine submission.
    await waitForTurnstile(page);
    await page.getByRole("button", { name: "Submit Order Request" }).click();
    await expect(page).toHaveURL(/\/order\/\d+\?t=[A-Za-z0-9_-]{43}$/, { timeout: 60_000 });
    const trackingUrl = new URL(page.url());
    orderNumber = Number(trackingUrl.pathname.split("/").pop());
    const token = trackingUrl.searchParams.get("t")!;
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Request Submitted");
    await expect(page.getByText("Estimated total")).toBeVisible();

    // Server totals equal the independent SQL sum of materialized tier prices (the forged 1-cent prices had no effect).
    const [order] = await sql`select id, est_subtotal_cents, est_total_cents, status from orders where number = ${orderNumber}`;
    const items = await sql`select oi.quantity, oi.unit_price_cents, t.current_price_cents from order_items oi join product_quality_tiers t on t.id = oi.tier_id where oi.order_id = ${order!.id}`;
    expect(items).toHaveLength(3);
    for (const it of items) expect(Number(it.unit_price_cents)).toBe(Number(it.current_price_cents));
    expect(Number(order!.est_subtotal_cents)).toBe(items.reduce((s, it) => s + Number(it.current_price_cents) * Number(it.quantity), 0));
    expect(Number(order!.est_subtotal_cents)).toBeGreaterThan(100);

    // 4. Token and header checks (AC3, AC7).
    const ok = await page.request.get(`/order/${orderNumber}?t=${token}`);
    expect(ok.status()).toBe(200);
    expect(ok.headers()["referrer-policy"]).toBe("no-referrer");
    expect(ok.headers()["cache-control"]).toContain("no-store");
    expect(ok.headers()["x-robots-tag"]).toContain("noindex");
    const wrong = randomBytes(32).toString("base64url");
    const [other] = await sql`select o.number from orders o where o.number <> ${orderNumber} order by o.number desc limit 1`;
    const probes = [
      `/order/${orderNumber}?t=${wrong}`, // wrong token
      `/order/${orderNumber}`, // missing token
      `/order/${orderNumber}?t=short`, // malformed token
      `/order/${orderNumber + 50000}?t=${token}`, // unknown number, real token
      ...(other ? [`/order/${other.number}?t=${token}`] : []), // another order's number with this token
    ];
    const bodies = new Set<string>();
    for (const p of probes) {
      const res = await page.request.get(p);
      expect(res.status(), p).toBe(404);
      expect(res.headers()["referrer-policy"]).toBe("no-referrer");
      expect(res.headers()["x-robots-tag"]).toContain("noindex");
      bodies.add(await res.text());
    }
    expect(bodies.size).toBe(1); // identical response for every failure mode

    // 5. Admin adjusts and confirms the quote.
    const adminContext = await browser.newContext();
    const adminPage = await adminContext.newPage();
    await adminLogin(adminPage, admin);
    await adminPage.goto(`/admin/orders?q=${encodeURIComponent(email)}`);
    await adminPage.getByRole("link", { name: `#${orderNumber}` }).click();
    await expect(adminPage.getByRole("heading", { name: `Order #${orderNumber}` })).toBeVisible();
    await expect(adminPage.getByText("Estimate at submission")).toBeVisible();

    const firstPrice = adminPage.getByLabel(/^Unit price for /).first();
    await firstPrice.fill("30.00");
    await adminPage.getByLabel("Customer logistics (CAD)").fill("20.00");
    await adminPage.getByRole("button", { name: "Save draft" }).click();
    await expect(adminPage.getByText("Draft saved.", { exact: true })).toBeVisible({ timeout: 30_000 });
    // Drafts are invisible to the customer until the quote is confirmed.
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Request Submitted");

    await adminPage.getByRole("button", { name: "Confirm quote" }).click();
    // The confirm form disappears once the order leaves request_submitted; the status chip is the confirmation.
    await expect(adminPage.getByText("Quote Confirmed", { exact: true }).first()).toBeVisible({ timeout: 30_000 });

    // 6. Customer accepts on the tracking page.
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Quote Confirmed");
    await expect(page.getByRole("heading", { name: "Your quote is ready" })).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Accept quote" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Awaiting Payment", { timeout: 30_000 });
    await expect(page.getByRole("heading", { name: "Payment instructions" })).toBeVisible();

    // 7. Admin records payment; the tracking page shows Paid.
    await adminPage.reload();
    await expect(adminPage.getByText(/Accepted revision 1/)).toBeVisible();
    await adminPage.getByRole("button", { name: "Record payment" }).click();
    await expect(adminPage.getByText("Payment recorded.", { exact: true })).toBeVisible({ timeout: 30_000 });
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Paid");

    const [final] = await sql`select status, quote_revision, quoted_total_cents from orders where number = ${orderNumber}`;
    expect(final).toMatchObject({ status: "paid", quote_revision: 1 });
    const queued = await sql`select count(*)::int as n from order_items where order_id = ${order!.id} and fulfillment_status = 'queued'`;
    expect(queued[0]!.n).toBe(3);

    // 8. Dashboard counts, and the Track Order lookup (runs the deferred token re-issue + email).
    await adminPage.goto("/admin");
    await expect(adminPage.getByRole("heading", { name: "What needs attention today" })).toBeVisible();
    await expect(adminPage.getByRole("link", { name: /Quotes accepted, awaiting payment/ })).toBeVisible();

    await page.goto("/track");
    await page.getByLabel("Order number").fill(String(orderNumber));
    await page.getByLabel("Email").fill(email);
    await waitForTurnstile(page);
    await page.getByRole("button", { name: "Email me my tracking link" }).click();
    await expect(page.getByRole("status")).toBeVisible({ timeout: 30_000 });
    // The generic confirmation is shown immediately; the new token and the email follow after the response.
    await expect
      .poll(async () => (await sql`select count(*)::int as n from email_log where order_id = ${order!.id} and template = 'tracking_link'`)[0]!.n, { timeout: 30_000 })
      .toBe(1);
    // D-D18(2): the lookup re-sends the CURRENT link, so the original link keeps working.
    expect((await page.request.get(`/order/${orderNumber}?t=${token}`)).status()).toBe(200);
    expect((await sql`select count(*)::int as n from order_access_tokens where order_id = ${order!.id} and revoked_at is null`)[0]!.n).toBe(1);
    await adminContext.close();
  } finally {
    // Test data cleanup (paid orders are reset first: the item-freeze trigger blocks deleting their items).
    const ids = (await sql`select o.id from orders o join customers c on c.id = o.customer_id where c.email_normalized = ${email}`).map((r) => r.id as string);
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
    await sql.end();
  }
});
