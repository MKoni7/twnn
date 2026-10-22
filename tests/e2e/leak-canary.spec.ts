import "../support/load-env";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page, type Response } from "@playwright/test";
import { chooseRadio } from "../support/ui";
import { testSql } from "../support/db";
import { CANARY_STRINGS, PRIVATE_KEYS, findLeaks, readText, walk } from "../support/leaks";

// TESTING.md section 4 / M3 AC5: no supplier, cost, margin or internal-note data in any public HTML, RSC
// flight payload, Server Action response, network response or built client chunk.
// Server-rendered output is identical for both viewports, so the response checks run once (desktop project).

const PRODUCT_SLUGS = ["heavyweight-cotton-tee", "oversized-plain-tee", "fleece-pullover-hoodie", "minimal-leather-sneakers"];
const ROUTES = [
  "/",
  "/shop",
  "/shop?category=t-shirts",
  "/shop?category=tops",
  "/shop?audience=men",
  "/shop?audience=women",
  "/shop?audience=unisex",
  "/shop?minPrice=10&maxPrice=50",
  "/shop?size=M",
  "/shop?verified=1",
  "/shop?q=tee",
  "/shop?q=CANARY_SUPPLIER_7f3a",
  "/shop?sort=price_desc",
  "/shop/tops",
  "/shop/t-shirts",
  "/under-50",
  "/how-it-works",
  "/wishlist",
  "/privacy",
  "/terms",
  "/refunds",
  "/cart",
  "/track",
  ...PRODUCT_SLUGS.map((s) => `/product/${s}`),
  // not-found pages
  "/product/does-not-exist",
  "/shop/no-such-category",
  "/no-such-page",
];

// The canary search page legitimately echoes the user's own query; the assertion for it is that the RESULT set
// does not reveal the canary product via a supplier match (see the dedicated test below).
const needlesFor = (route: string) =>
  route.includes("q=CANARY_SUPPLIER") ? [...CANARY_STRINGS, ...PRIVATE_KEYS].filter((n) => n !== "CANARY_SUPPLIER_7f3a") : undefined;

test.describe("leak canaries: server responses", () => {
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== "desktop", "server output does not vary by viewport");
  });

  for (const route of ROUTES) {
    test(`HTML has no private data: ${route}`, async ({ request }) => {
      const res = await request.get(route);
      const body = await res.text();
      expect(findLeaks(body, needlesFor(route)), `leaked strings in HTML of ${route}`).toEqual([]);
    });

    test(`RSC flight payload has no private data: ${route}`, async ({ request }) => {
      const res = await request.get(route, { headers: { RSC: "1" } });
      const body = await res.text();
      expect(findLeaks(body, needlesFor(route)), `leaked strings in RSC payload of ${route}`).toEqual([]);
    });
  }
});

test("searching a supplier value does not match the canary product", async ({ request }, info) => {
  test.skip(info.project.name !== "desktop", "server output does not vary by viewport");
  const body = await (await request.get("/shop?q=CANARY_SUPPLIER_7f3a")).text();
  expect(body).not.toContain("/product/heavyweight-cotton-tee");
});

/** Collects every non-binary response body seen while `fn` runs. */
async function captureResponses(page: Page, fn: () => Promise<void>) {
  const pending: Promise<{ url: string; method: string; body: string }>[] = [];
  const onResponse = (r: Response) => {
    const type = r.headers()["content-type"] ?? "";
    if (/^(image|font|video|audio)\//.test(type)) return;
    pending.push(
      r
        .text()
        .then((body) => ({ url: r.url(), method: r.request().method(), body }))
        .catch(() => ({ url: r.url(), method: r.request().method(), body: "" })),
    );
  };
  page.on("response", onResponse);
  await fn();
  page.off("response", onResponse);
  return Promise.all(pending);
}

async function canaryIds() {
  const sql = testSql();
  try {
    const [p] = await sql<{ id: string }[]>`select id from products where slug = 'heavyweight-cotton-tee'`;
    const tiers = await sql<{ id: string }[]>`select id from product_quality_tiers where product_id = ${p!.id} and active and is_customer_facing order by sort_order`;
    const [v] = await sql<{ id: string }[]>`select id from product_variants where product_id = ${p!.id} and active and availability <> 'unavailable' order by sort_order limit 1`;
    return { productId: p!.id, tierId: tiers[0]!.id, variantId: v!.id };
  } finally {
    await sql.end();
  }
}

test.describe("leak canaries: browser network and Server Actions", () => {
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== "desktop", "network payloads do not vary by viewport");
  });

  test("every network response while loading and using the canary product page is clean", async ({ page }) => {
    const responses = await captureResponses(page, async () => {
      await page.goto("/product/heavyweight-cotton-tee", { waitUntil: "networkidle" });
      await expect(page.getByRole("heading", { level: 1, name: /heavyweight cotton tee/i })).toBeVisible();
      // Exercise the quality selector so client-driven fetches also happen.
      const premium = page.getByRole("radio", { name: /premium/i });
      if (await premium.count()) await chooseRadio(premium.first());
      await page.waitForLoadState("networkidle");
    });
    expect(responses.length).toBeGreaterThan(1);
    for (const r of responses) expect(findLeaks(r.body), `leak in ${r.method} ${r.url}`).toEqual([]);
    expect(findLeaks(await page.content()), "leak in rendered DOM").toEqual([]);
  });

  test("wishlist Server Action response is clean", async ({ page }) => {
    const ids = await canaryIds();
    await page.addInitScript((id) => localStorage.setItem("wishlist:v1", JSON.stringify([id])), ids.productId);
    const responses = await captureResponses(page, async () => {
      await page.goto("/wishlist", { waitUntil: "networkidle" });
      await expect(page.getByText(/heavyweight cotton tee/i).first()).toBeVisible();
    });
    const actions = responses.filter((r) => r.method === "POST");
    expect(actions.length, "expected the wishlist Server Action POST to be observed").toBeGreaterThan(0);
    for (const r of responses) expect(findLeaks(r.body), `leak in ${r.method} ${r.url}`).toEqual([]);
  });

  test("cart quote Server Action response is clean", async ({ page }) => {
    const ids = await canaryIds();
    await page.addInitScript((line) => localStorage.setItem("request-cart:v1", JSON.stringify([line])), { ...ids, quantity: 2 });
    const responses = await captureResponses(page, async () => {
      // Not networkidle: the Turnstile widget on the cart keeps a connection open.
      const quote = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/cart");
      await page.goto("/cart");
      await quote;
      await expect(page.getByText(/heavyweight cotton tee/i).first()).toBeVisible();
    });
    const actions = responses.filter((r) => r.method === "POST");
    expect(actions.length, "expected the quoteCartAction POST to be observed").toBeGreaterThan(0);
    for (const r of responses) expect(findLeaks(r.body), `leak in ${r.method} ${r.url}`).toEqual([]);
  });
});

test.describe("leak canaries: built client chunks", () => {
  test("no canary value in .next/static (D-D17 item 9)", () => {
    const dir = resolve(process.cwd(), ".next/static");
    expect(existsSync(dir), ".next/static missing - run pnpm build first").toBe(true);
    const files = walk(dir).filter((f) => /\.(js|mjs|css|json|map|html|txt)$/.test(f));
    expect(files.length).toBeGreaterThan(0);
    const hits: string[] = [];
    for (const f of files) {
      const found = findLeaks(readText(f), CANARY_STRINGS);
      if (found.length) hits.push(`${f}: ${found.join(", ")}`);
    }
    expect(hits).toEqual([]);
  });
});
