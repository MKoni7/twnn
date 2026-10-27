import "../support/load-env";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { testSql } from "../support/db";
import { captureIngest } from "../support/posthog-capture";
import { stubTurnstile } from "../support/turnstile-stub";

// D-D26 (CSP without nonces): one header-based policy on every route, with frame-ancestors 'none' and
// object-src 'none', and no page the storefront or admin login serves trips it (script, style, frame, connect,
// img, font), including the real Turnstile widget and the PostHog /ingest proxy calls.

const runId = randomUUID().slice(0, 8);
const emailPrefix = `e2e-csp-${runId}`;
const PRODUCT = "oversized-plain-tee";

let trackingPath = ""; // /order/N?t=...

async function addToRequest(page: Page) {
  await page.goto(`/product/${PRODUCT}`);
  for (const [legend, value] of [
    ["Size", "M"],
    ["Colour", "Grey"],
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
}

test.afterAll(async () => {
  const sql = testSql();
  try {
    const customers = (await sql`select id from customers where email like ${`${emailPrefix}-%`}`).map((r) => r.id as string);
    if (customers.length) {
      const ids = (await sql`select id from orders where customer_id = any(${customers})`).map((r) => r.id as string);
      if (ids.length) {
        await sql`delete from email_log where order_id = any(${ids})`;
        await sql`delete from order_events where order_id = any(${ids})`;
        await sql`delete from order_adjustments where order_id = any(${ids})`;
        await sql`delete from order_access_tokens where order_id = any(${ids})`;
        await sql`delete from order_items where order_id = any(${ids})`;
        await sql`delete from orders where id = any(${ids})`;
      }
      await sql`delete from customers where id = any(${customers})`;
    }
  } finally {
    await sql.end();
  }
});

/** The Turnstile widget lives in a closed shadow root, so look for its frame (frame-src) rather than the iframe element. */
async function expectTurnstileFrame(page: Page, label: string) {
  await expect.poll(() => page.frames().some((f) => f.url().includes("challenges.cloudflare.com")), { message: label, timeout: 30_000 }).toBe(true);
}

/** Creates a throwaway order through the UI and returns its tracking path. */
async function createOrder(page: Page, email: string): Promise<string> {
  await stubTurnstile(page);
  await addToRequest(page);
  await page.goto("/cart");
  await page.getByLabel("First name").fill("Csp");
  await page.getByLabel("Last name").fill("Tester");
  await page.getByLabel("Email (required)").fill(email);
  await expect.poll(async () => page.locator('input[name="turnstileToken"]').inputValue().catch(() => "x"), { timeout: 30_000 }).not.toBe("");
  await page.getByRole("button", { name: "Submit Order Request" }).click();
  await expect(page).toHaveURL(/\/order\/\d+\?t=[A-Za-z0-9_-]{43}$/, { timeout: 60_000 });
  const u = new URL(page.url());
  return u.pathname + u.search;
}

test.describe("CSP header", () => {
  test.beforeAll(async ({ browser }, info) => {
    if (info.project.name !== "desktop") return;
    const page = await browser.newPage();
    try {
      trackingPath = await createOrder(page, `${emailPrefix}-header@example.test`);
    } finally {
      await page.close();
    }
  });

  for (const path of ["/", "/shop", `/product/${PRODUCT}`, "/cart", "/request-item", "/track", "/admin/login", "/no-such-page", "/api/health"]) {
    test(`present with frame-ancestors and object-src none: ${path}`, async ({ request }) => {
      const res = await request.get(path);
      const csp = res.headers()["content-security-policy"];
      expect(csp, `no Content-Security-Policy header on ${path} (status ${res.status()})`).toBeTruthy();
      const directives = csp!.split(";").map((d) => d.trim());
      expect(directives).toContain("frame-ancestors 'none'");
      expect(directives).toContain("object-src 'none'");
      expect(directives).toContain("default-src 'self'");
      expect(directives).toContain("base-uri 'self'");
      expect(directives).toContain("form-action 'self'");
      // Nothing wider than the documented sources (D-D26): no wildcard host, no data: scripts.
      const script = directives.find((d) => d.startsWith("script-src"))!;
      expect(script).not.toMatch(/\*|data:|http:/);
      expect(script).toContain("https://challenges.cloudflare.com");
    });
  }

  test("present on the tokenized tracking page", async ({ request }, info) => {
    test.skip(info.project.name !== "desktop", "order created once, in the desktop project");
    expect(trackingPath).toMatch(/^\/order\/\d+\?t=/);
    const res = await request.get(trackingPath);
    expect(res.status()).toBe(200);
    const csp = res.headers()["content-security-policy"];
    expect(csp).toBeTruthy();
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    // The stricter tracking overrides are still applied next to the CSP.
    expect(res.headers()["referrer-policy"]).toBe("no-referrer");
    expect(res.headers()["cache-control"]).toContain("no-store");
    // A bad token also carries it.
    const bad = await request.get("/order/1?t=nope");
    expect(bad.status()).toBe(404);
    expect(bad.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  });
});

test.describe("no CSP violations in the browser", () => {
  let violations: string[] = [];
  const consoleCsp: string[] = [];

  /** Installs recorders for securitypolicyviolation events and CSP console errors on the page. */
  async function watch(page: Page) {
    violations = [];
    consoleCsp.length = 0;
    await page.addInitScript(() => {
      const w = window as unknown as { __csp: string[] };
      w.__csp = [];
      document.addEventListener("securitypolicyviolation", (e) => w.__csp.push(`${e.violatedDirective} blocked=${e.blockedURI} source=${e.sourceFile}:${e.lineNumber}`), true);
    });
    page.on("console", (m) => {
      const t = m.text();
      if (/content security policy|refused to (load|execute|connect|frame|apply)/i.test(t)) consoleCsp.push(`${m.type()}: ${t}`);
    });
    page.on("pageerror", (e) => {
      if (/content security policy/i.test(e.message)) consoleCsp.push(`pageerror: ${e.message}`);
    });
    await captureIngest(page); // PostHog /ingest is fulfilled locally and real posthog.com hosts are blocked
  }

  async function collect(page: Page, label: string) {
    const seen = await page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []);
    violations.push(...seen.map((v) => `${label}: ${v}`));
  }

  async function settle(page: Page) {
    await page.waitForLoadState("load");
    await page.waitForTimeout(1_500); // late scripts: analytics init, Turnstile, hydration
  }

  async function expectClean(page: Page, label: string) {
    await collect(page, label);
    expect(violations, `securitypolicyviolation events on ${label}`).toEqual([]);
    expect(consoleCsp, `CSP console errors on ${label}`).toEqual([]);
  }

  test("home, shop, product and cart", async ({ page }) => {
    test.setTimeout(120_000);
    await watch(page);
    // Collect over every page first so one failure message lists all violations, then assert once.
    for (const path of ["/", "/shop", "/shop?audience=women&sort=price_asc", `/product/${PRODUCT}`]) {
      await page.goto(path);
      await settle(page);
      await collect(page, path);
    }
    expect(violations, "securitypolicyviolation events on /, /shop, /product").toEqual([]);
    // Product page with PostHog active: interactions (tier, wishlist, add to request) and the toast.
    await page.getByRole("button", { name: /to wishlist/ }).first().click();
    await addToRequest(page);
    await settle(page);
    await expectClean(page, "product after add to request");
    await page.goto("/cart");
    await expect(page.getByRole("heading", { name: "Send your request" })).toBeVisible();
    await settle(page);
    await expectTurnstileFrame(page, "Turnstile iframe on the cart (frame-src)");
    await expectClean(page, "/cart");
  });

  test("request-item form loads the real Turnstile widget without violations", async ({ page }) => {
    test.setTimeout(120_000);
    await watch(page);
    await page.goto("/request-item");
    await expect(page.getByLabel("What are you looking for?")).toBeVisible();
    // The widget script (script-src) and its iframe (frame-src) both come from challenges.cloudflare.com.
    await expectTurnstileFrame(page, "Turnstile iframe (frame-src)");
    await settle(page);
    await expectClean(page, "/request-item");
  });

  test("order tracking page (token in URL)", async ({ page, browser }, info) => {
    test.setTimeout(180_000);
    let path = trackingPath;
    if (info.project.name !== "desktop" || !path) {
      // Mobile project (or desktop running alone): make its own order.
      const maker = await browser.newPage();
      try {
        path = await createOrder(maker, `${emailPrefix}-${info.project.name}-track@example.test`);
      } finally {
        await maker.close();
      }
    }
    await watch(page);
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Request Submitted");
    await settle(page);
    await expectClean(page, "/order/N");
  });

  test("admin login page loads the real Turnstile widget without violations", async ({ page }) => {
    test.setTimeout(120_000);
    await watch(page);
    await page.goto("/admin/login");
    await expect(page.getByLabel(/email/i)).toBeVisible();
    await expectTurnstileFrame(page, "Turnstile iframe (frame-src)");
    await settle(page);
    await expectClean(page, "/admin/login");
  });

  test("positive control: the page reports a violation that really is one", async ({ page }) => {
    // Guards against the watchers silently never firing: inject a script from a host the policy does not allow.
    await watch(page);
    await page.goto("/");
    await page.evaluate(() => {
      const s = document.createElement("script");
      s.src = "https://csp-probe.invalid/x.js";
      document.head.appendChild(s);
    });
    await page.waitForTimeout(1_000);
    const seen = await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);
    expect(seen.some((v) => v.includes("script-src") && v.includes("csp-probe.invalid"))).toBe(true);
    expect(consoleCsp.length).toBeGreaterThan(0);
  });
});
