import "../support/load-env";
import { existsSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { ANALYTICS_EVENTS } from "../../src/contracts/analytics";
import { testSql } from "../support/db";
import { CANARY_STRINGS, PRIVATE_KEYS, findLeaks, readText, walk } from "../support/leaks";
import { E2E_POSTHOG_KEY, captureIngest, decodeBody, type IngestCapture } from "../support/posthog-capture";
import { createTestAdmin, deleteTestAdmin, type TestUser } from "../support/supabase";
import { stubTurnstile } from "../support/turnstile-stub";

// M7 AC3: PostHog payloads (captured in E2E) contain only allowed properties; no token/PII/private data;
// admin routes send nothing. Docs: ARCHITECTURE.md section 11, SECURITY.md section 6.
//
// Requires the E2E build (`pnpm build:e2e`): PostHog enabled with a FAKE key. The first test fails with instructions
// if the running build is not an E2E build. Every /ingest request is fulfilled in the browser
// (tests/support/posthog-capture.ts), any attempt to reach posthog.com is blocked, and playwright.config.ts starts the
// server with the PostHog key and proxy target blanked, so the /ingest proxy is off (404): nothing can reach PostHog.

const SYSTEM_PROPS = ["token", "distinct_id", "$lib", "$lib_version", "$insert_id", "$time"];
const URL_PROPS = ["$current_url", "$pathname", "$referrer", "$initial_referrer"];
const KNOWN = Object.keys(ANALYTICS_EVENTS);
const ALLOWED_EVENTS = new Set([...KNOWN, "$pageview", "$pageleave"]);

const runId = randomUUID().slice(0, 8);
const letters = runId.replace(/[0-9]/g, (d) => "ghijklmnop"[Number(d)]!); // names reject digits
const LINES = [
  { slug: "oversized-plain-tee", size: "M", colour: "Grey", qty: 2 },
  { slug: "minimal-leather-sneakers", size: "42", colour: "White", qty: 1 },
];

function allowedKeys(name: string): Set<string> {
  const schema = (ANALYTICS_EVENTS as Record<string, { shape: Record<string, unknown> }>)[name];
  return new Set([...SYSTEM_PROPS, ...(schema ? Object.keys(schema.shape) : URL_PROPS)]);
}

function urlHasToken(value: string): boolean {
  const q = value.indexOf("?");
  if (q === -1) return false;
  const hash = value.indexOf("#", q);
  return new URLSearchParams(value.slice(q + 1, hash === -1 ? undefined : hash)).has("t");
}

/** Asserts the documented payload rules over every captured request. */
function assertSanitised(cap: IngestCapture, secrets: string[]) {
  expect(cap.escaped, "requests that tried to reach the real PostHog").toEqual([]);
  for (const r of cap.requests) {
    // Only event posts and static extension scripts: never /flags, /decide, remote config or session recording.
    expect(r.path, `unexpected /ingest request ${r.method} ${r.url}`).toMatch(/^\/ingest\/(e|i\/v0\/e|batch)\/?$|^\/ingest\/static\/[\w.-]+\.js$/);
    expect(urlHasToken(r.url), `ingest URL carries a t= param: ${r.url}`).toBe(false);
    for (const s of secrets) {
      expect(r.url.includes(s) || r.text.includes(s), `secret ${s.slice(0, 6)}... found in ${r.method} ${r.path}`).toBe(false);
    }
    expect(findLeaks(r.url + r.text), `canary/private strings in ${r.path}`).toEqual([]);
  }
  for (const e of cap.events()) {
    const name = e.event ?? "";
    expect(ALLOWED_EVENTS.has(name), `unexpected event name: ${name}`).toBe(true);
    expect(e.$set, `${name} carries $set`).toBeUndefined();
    expect(e.$set_once, `${name} carries $set_once`).toBeUndefined();
    const props = e.properties ?? {};
    const extra = Object.keys(props).filter((k) => !allowedKeys(name).has(k));
    expect(extra, `${name} has disallowed properties`).toEqual([]);
    // Every real event carries the project token and an anonymous id (regression for commit 8732d7c).
    expect(props.token, `${name} token`).toBe(E2E_POSTHOG_KEY);
    expect(typeof props.distinct_id === "string" && (props.distinct_id as string).length > 0, `${name} distinct_id`).toBe(true);
    const schema = (ANALYTICS_EVENTS as Record<string, { safeParse: (v: unknown) => { success: boolean } }>)[name];
    if (schema) {
      const own = Object.fromEntries(Object.entries(props).filter(([k]) => !SYSTEM_PROPS.includes(k)));
      expect(schema.safeParse(own).success, `${name} properties do not satisfy their schema: ${JSON.stringify(own)}`).toBe(true);
    }
    for (const k of URL_PROPS) {
      const v = props[k];
      if (typeof v === "string") expect(urlHasToken(v), `${name}.${k} carries t=: ${v}`).toBe(false);
    }
  }
}

async function waitForEvent(cap: IngestCapture, name: string, count = 1) {
  await expect
    .poll(() => cap.names().filter((n) => n === name).length, { message: `event ${name} (captured so far: ${cap.names().join(", ") || "none"})`, timeout: 20_000 })
    .toBeGreaterThanOrEqual(count);
}

/** goto, then wait until posthog-js has initialised on the new document (its $pageview arrived). */
async function gotoReady(page: Page, cap: IngestCapture, path: string) {
  const before = cap.names().filter((n) => n === "$pageview").length;
  await page.goto(path);
  await waitForEvent(cap, "$pageview", before + 1);
}

async function openFilters(page: Page) {
  const summary = page.locator("details.filters-disclosure > summary");
  // The filter form streams in behind Suspense; wait for it before deciding desktop vs mobile (see storefront-browse).
  await expect(page.getByRole("search", { name: "Filter products" })).toBeVisible();
  if (!(await summary.isVisible())) return; // desktop: always shown
  const details = page.locator("details.filters-disclosure");
  await expect(async () => {
    if (!(await details.evaluate((d) => (d as HTMLDetailsElement).open))) await summary.click();
    await expect(details).toHaveJSProperty("open", true, { timeout: 1000 });
  }).toPass({ timeout: 10_000 });
}

async function addToRequest(page: Page, cap: IngestCapture, line: (typeof LINES)[number]) {
  await gotoReady(page, cap, `/product/${line.slug}`);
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

test.describe("PostHog payloads (storefront)", () => {
  const first = `Zephyra${letters}`;
  const last = `Quillfeather${letters}`;
  let email = "";
  let phone = "";
  const notes = `analytics-note-${runId}`;
  const itemName = `analytics-item-${runId}`;

  test.afterAll(async () => {
    const sql = testSql();
    try {
      const customers = (await sql`select id from customers where email like ${`e2e-analytics-${runId}-%`}`).map((r) => r.id as string);
      if (customers.length) {
        const reqs = (await sql`select id from custom_requests where customer_id = any(${customers})`).map((r) => r.id as string);
        if (reqs.length) {
          await sql`delete from email_log where custom_request_id = any(${reqs})`;
          await sql`delete from custom_request_images where custom_request_id = any(${reqs})`;
          await sql`delete from custom_requests where id = any(${reqs})`;
        }
        const ids = (await sql`select id from orders where customer_id = any(${customers})`).map((r) => r.id as string);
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
        await sql`delete from customers where id = any(${customers})`;
      }
    } finally {
      await sql.end();
    }
  });

  test("the running build is an E2E build: fake PostHog key inlined", async () => {
    const statics = ".next/static";
    expect(existsSync(statics), "no .next build; run `pnpm build:e2e` first").toBe(true);
    const hasKey = walk(statics)
      .filter((f) => f.endsWith(".js"))
      .some((f) => readText(f).includes(E2E_POSTHOG_KEY));
    expect(hasKey, "the client bundle does not contain the fake PostHog key. Rebuild with `pnpm build:e2e` (see tests/support/build-e2e.mjs).").toBe(true);
  });

  test("/ingest refuses flags, decide, remote config and recording endpoints at the server", async ({ request }) => {
    // The proxy answers 404 here (off, or not allow-listed); it never forwards these paths (D-D28).
    for (const path of ["/ingest/flags/?v=2", "/ingest/decide/?v=3", "/ingest/s/", "/ingest/engage/"]) {
      expect((await request.post(path, { data: "{}" })).status(), `POST ${path}`).toBe(404);
    }
    for (const path of [`/ingest/array/${E2E_POSTHOG_KEY}/config`, `/ingest/array/${E2E_POSTHOG_KEY}/config.js`]) {
      expect((await request.get(path)).status(), `GET ${path}`).toBe(404);
    }
  });

  test("a storefront journey sends only allowed events and properties, with no PII, token or private data", async ({ page }, info) => {
    test.setTimeout(240_000);
    email = `e2e-analytics-${runId}-${info.project.name}@example.test`;
    phone = info.project.name === "desktop" ? "4165550173" : "4165550174";
    const cap = await captureIngest(page);
    await stubTurnstile(page);

    // Browse and filter.
    await gotoReady(page, cap, "/shop");
    await openFilters(page);
    await page.getByLabel("For", { exact: true }).selectOption("women");
    // The filter form is a plain GET that unloads the page right after the submit handler tracks the event; keep the
    // page alive (document-level handler runs after React's) so the captured payload is what the handler emitted.
    await page.evaluate(() => document.addEventListener("submit", (e) => e.preventDefault()));
    await page.getByRole("button", { name: "Apply filters" }).click();
    await waitForEvent(cap, "filter_used");

    // Product page: view, quality tier, wishlist, add to request.
    await gotoReady(page, cap, `/product/${LINES[0]!.slug}`);
    await waitForEvent(cap, "product_viewed");
    const tiers = page.locator("fieldset").filter({ has: page.locator("legend", { hasText: "Quality" }) }).locator("label");
    if ((await tiers.count()) > 1) {
      await tiers.nth(1).click();
      await waitForEvent(cap, "quality_tier_selected");
    }
    await page.getByRole("button", { name: /to wishlist/ }).first().click();
    await waitForEvent(cap, "wishlist_added");
    // Wait for the first add's event before navigating on: events are batched and an unload flush is not observable.
    await addToRequest(page, cap, LINES[0]!);
    await waitForEvent(cap, "request_started");
    for (const line of LINES.slice(1)) await addToRequest(page, cap, line);

    // Submit the order request.
    await gotoReady(page, cap, "/cart");
    await page.getByLabel("First name").fill(first);
    await page.getByLabel("Last name").fill(last);
    await page.getByLabel("Email (required)").fill(email);
    await page.getByLabel("Phone", { exact: false }).first().fill(phone);
    await page.getByLabel("Notes (optional)").fill(notes);
    await expect.poll(async () => page.locator('input[name="turnstileToken"]').inputValue().catch(() => "x"), { timeout: 30_000 }).not.toBe("");
    await page.getByRole("button", { name: "Submit Order Request" }).click();
    await expect(page).toHaveURL(/\/order\/\d+\?t=[A-Za-z0-9_-]{43}$/, { timeout: 60_000 });
    const token = new URL(page.url()).searchParams.get("t")!;
    await waitForEvent(cap, "request_submitted");
    await waitForEvent(cap, "order_tracking_viewed");

    // Open the tracking link with its token again as a fresh page load: the $pageview URL must have t stripped.
    const trackingUrl = page.url();
    await gotoReady(page, cap, trackingUrl);
    const pageviewUrls = cap.events().filter((e) => e.event === "$pageview").map((e) => String(e.properties?.$current_url ?? ""));
    expect(pageviewUrls.some((u) => /\/order\/\d+/.test(u)), "no $pageview for the tracking page was captured").toBe(true);

    // A custom request.
    await gotoReady(page, cap, "/request-item");
    await page.getByLabel("What are you looking for?").fill(itemName);
    await page.getByLabel("Link to the item (optional)").fill("https://example.com/analytics-probe");
    await page.getByLabel(/Under \$50/).check();
    await page.getByLabel("First name").fill(first);
    await page.getByLabel("Last name").fill(last);
    await page.getByLabel("Email (required)").fill(email);
    await expect.poll(async () => page.locator('input[name="turnstileToken"]').inputValue().catch(() => "x"), { timeout: 30_000 }).not.toBe("");
    await expect(page.getByRole("button", { name: "Send request" })).toBeEnabled({ timeout: 60_000 });
    await page.getByRole("button", { name: "Send request" }).click();
    await expect(page.getByText(/R-[A-Z0-9]{6}/).first()).toBeVisible({ timeout: 60_000 });
    await waitForEvent(cap, "custom_request_submitted");

    // Let any batched/flush-on-interval events go out, then inspect everything.
    await page.waitForTimeout(4_000);

    const names = new Set(cap.names());
    for (const n of ["$pageview", "product_viewed", "wishlist_added", "request_started", "request_submitted", "custom_request_submitted", "filter_used", "order_tracking_viewed"]) {
      expect(names.has(n), `event ${n} was not captured; saw ${[...names].join(", ")}`).toBe(true);
    }

    // Typed product/session values that must never appear anywhere in any body or URL.
    const sql = testSql();
    let supplierNames: string[] = [];
    try {
      supplierNames = (await sql`select name from suppliers`).map((r) => String(r.name)).filter((n) => n.length > 3);
    } finally {
      await sql.end();
    }
    const secrets = [token, first, last, email, email.split("@")[0]!, phone, notes, itemName, "analytics-probe", ...supplierNames, ...CANARY_STRINGS, ...PRIVATE_KEYS];
    assertSanitised(cap, secrets);

    // Every event shape seen carries a request token + distinct_id; spot-check the shape of the typed events.
    const view = cap.events().find((e) => e.event === "product_viewed")!;
    expect(view.properties).toMatchObject({ productSlug: LINES[0]!.slug });
    const submitted = cap.events().find((e) => e.event === "request_submitted")!;
    expect(submitted.properties).toMatchObject({ lineCount: LINES.length, itemCount: LINES.reduce((s, l) => s + l.qty, 0) });
    const upload = cap.events().find((e) => e.event === "custom_request_submitted")!;
    expect(upload.properties).toMatchObject({ hasLink: true, imageCount: 0 });
  });

  test("a URL with a tracking token and a wrong token never reaches PostHog with t=", async ({ page }) => {
    const cap = await captureIngest(page);
    const fake = randomBytes(32).toString("base64url");
    await page.goto(`/shop?t=${fake}&utm=probe`);
    await waitForEvent(cap, "$pageview");
    await page.waitForTimeout(1_500);
    assertSanitised(cap, [fake]);
    const pv = cap.events().find((e) => e.event === "$pageview")!;
    expect(String(pv.properties?.$current_url)).toContain("/shop");
  });

  test("filter_used survives the filter form's real full-page GET navigation, without the search text", async ({ page }) => {
    // The journey test above keeps the page alive on submit; this one lets the browser navigate, as a visitor's does.
    // posthog-js flushes its queue with navigator.sendBeacon on pagehide, which Playwright's route never sees, so the
    // page records each beacon body in sessionStorage (it survives the same-tab navigation) and the test decodes it.
    const cap = await captureIngest(page);
    await page.addInitScript(() => {
      const B = window.Blob;
      window.Blob = class extends B {
        constructor(parts?: BlobPart[], opts?: BlobPropertyBag) {
          super(parts, opts);
          (this as unknown as { __parts?: unknown }).__parts = parts;
        }
      };
      const send = navigator.sendBeacon.bind(navigator);
      navigator.sendBeacon = (url: string | URL, data?: BodyInit | null) => {
        const ok = send(url, data);
        const part = (data as unknown as { __parts?: unknown[] } | null)?.__parts?.[0];
        const bytes = typeof part === "string" ? new TextEncoder().encode(part) : part instanceof Uint8Array ? part : part instanceof ArrayBuffer ? new Uint8Array(part) : null;
        const log = JSON.parse(sessionStorage.getItem("__beacons") ?? "[]") as unknown[];
        log.push({ url: String(url), ok, body: bytes ? btoa(String.fromCharCode(...bytes)) : "" });
        sessionStorage.setItem("__beacons", JSON.stringify(log));
        return ok;
      };
    });
    const search = `navprobe${letters}`;
    await gotoReady(page, cap, "/shop");
    await page.getByLabel("Search", { exact: true }).fill(search);
    await openFilters(page);
    await page.getByLabel("For", { exact: true }).selectOption("women");
    await Promise.all([page.waitForURL(/\/shop\?.*audience=women/), page.getByRole("button", { name: "Apply filters" }).click()]);
    expect(new URL(page.url()).searchParams.get("q")).toBe(search);

    const beacons = (await page.evaluate(() => JSON.parse(sessionStorage.getItem("__beacons") ?? "[]"))) as { url: string; ok: boolean; body: string }[];
    const sent = beacons.map((b) => ({ ...b, ...decodeBody(Buffer.from(b.body, "base64"), new URL(b.url, "http://localhost").href) }));
    for (const b of sent) {
      expect(b.ok, `sendBeacon refused ${b.url}`).toBe(true);
      expect(new URL(b.url, "http://localhost").pathname).toMatch(/^\/ingest\/(e|i\/v0\/e|batch)\/?$/);
      expect(b.text.includes(search), "search text in a beacon body").toBe(false);
      expect(findLeaks(b.text), "canary/private strings in a beacon body").toEqual([]);
    }
    const used = sent.flatMap((b) => b.events).filter((e) => e.event === "filter_used");
    expect(used.map((e) => e.properties?.filter).sort()).toEqual(["audience", "search"]);
    expect(used.find((e) => e.properties?.filter === "audience")?.properties).toMatchObject({ value: "women", audience: "women", token: E2E_POSTHOG_KEY });
    expect(used.find((e) => e.properties?.filter === "search")?.properties?.value).toBeUndefined();
    // And the new document's own $pageview arrives with q stripped (D-D29).
    await waitForEvent(cap, "$pageview", 2);
    assertSanitised(cap, [search]);
  });
});

test.describe("PostHog on admin routes", () => {
  let admin: TestUser;
  test.beforeAll(async () => {
    admin = await createTestAdmin(`e2e-analytics-admin-${runId}`);
  });
  test.afterAll(async () => {
    if (admin) await deleteTestAdmin(admin.id);
  });

  test("login page and every logged-in admin page send nothing to /ingest", async ({ page }) => {
    test.setTimeout(180_000);
    const cap = await captureIngest(page);
    await page.goto("/admin/login");
    await page.getByLabel(/email/i).fill(admin.email);
    await page.getByLabel(/password/i).fill(admin.password);
    await expect.poll(async () => page.locator('input[name="cf-turnstile-response"]').inputValue().catch(() => ""), { timeout: 30_000 }).not.toBe("");
    await page.getByRole("button", { name: /sign in|log in/i }).click();
    await expect(page).toHaveURL(/\/admin(?!\/login)/, { timeout: 30_000 });

    const paths = ["/admin", "/admin/orders", "/admin/analytics", "/admin/products", "/admin/batches", "/admin/warehouse", "/admin/hauls", "/admin/custom-requests", "/admin/reviews", "/admin/customers", "/admin/suppliers", "/admin/imports", "/admin/settings"];
    for (const p of paths) {
      const res = await page.goto(p);
      expect(res?.status(), p).toBeLessThan(400);
      await expect(page.locator("h1").first()).toBeVisible();
      await page.waitForTimeout(500);
    }
    // posthog-js flushes on a 3 s timer: wait past it.
    await page.waitForTimeout(4_000);
    expect(cap.requests.map((r) => `${r.method} ${r.url}`), "requests to /ingest from admin pages").toEqual([]);
    expect(cap.escaped).toEqual([]);

    // Control: the same page object does send events on a storefront page (so "zero" above is not vacuous).
    await page.goto("/shop");
    await waitForEvent(cap, "$pageview");
  });
});
