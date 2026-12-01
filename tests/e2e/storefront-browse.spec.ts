import "../support/load-env";
import { expect, test, type Page } from "@playwright/test";
import { testSql } from "../support/db";
import { chooseRadio } from "../support/ui";

// M3 AC2 / AC3 (IMPLEMENTATION_PLAN) and TESTING.md scenario 1 (browse part). Runs on desktop and mobile viewports.
// Expectations come from the seeded database via independent SQL, not from the app's own query code.
// The catalogue is cached by Next, so nothing here mutates data and expects it to show immediately.

const DRAFTS = ["cropped-pullover-hoodie", "canvas-web-belt"];

const money = (cents: number) => (cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`);
const parseDollars = (text: string) => {
  const m = /\$([\d,]+(?:\.\d{2})?)/.exec(text);
  return m ? Math.round(Number(m[1]!.replace(/,/g, "")) * 100) : NaN;
};

type Row = { slug: string; name: string; audience: string; is_verified_quality: boolean; from_cents: number };

async function activeProducts(): Promise<Row[]> {
  const sql = testSql();
  try {
    return await sql<Row[]>`
      select p.slug, p.name, p.audience, p.is_verified_quality, min(t.current_price_cents)::int as from_cents
      from products p
      join product_quality_tiers t on t.product_id = p.id and t.active and t.current_price_cents is not null
      join categories c on c.id = p.category_id and c.active
      left join categories pc on pc.id = c.parent_id
      where p.status = 'active' and p.standalone_logistics_cents is not null and (pc.id is null or pc.active)
      group by p.id`;
  } finally {
    await sql.end();
  }
}

async function cardSlugs(page: Page): Promise<string[]> {
  const hrefs = await page.locator('article a[href^="/product/"]').evaluateAll((els) => els.map((e) => e.getAttribute("href") ?? ""));
  return hrefs.map((h) => h.replace("/product/", ""));
}

async function resultsText(page: Page) {
  return page.locator("#results-heading").innerText();
}

/** On mobile the filters sit in a collapsed disclosure (search stays outside it); open it when needed. */
async function openFilters(page: Page) {
  const summary = page.locator("details.filters-disclosure > summary");
  // The filter form streams in behind Suspense and React reveals it a moment after the load event, so wait for it
  // before deciding desktop (summary hidden, filters always shown) vs mobile; sampling earlier sees no summary on mobile too.
  await expect(page.getByRole("search", { name: "Filter products" })).toBeVisible();
  if (!(await summary.isVisible())) return; // desktop: always shown
  const details = page.locator("details.filters-disclosure");
  // Retry the tap: a click that lands mid-hydration must not leave the panel closed.
  await expect(async () => {
    if (!(await details.evaluate((d) => (d as HTMLDetailsElement).open))) await summary.click();
    await expect(details).toHaveJSProperty("open", true, { timeout: 1000 });
  }).toPass({ timeout: 10_000 });
}

async function applyFilters(page: Page) {
  await Promise.all([page.waitForURL((u) => u.search !== ""), page.getByRole("button", { name: "Apply filters" }).click()]);
  await expect(page.locator("#results-heading")).toBeVisible();
  await page.waitForLoadState("load");
}

test.describe("home", () => {
  test("shows featured products and category entry points", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const featured = page.getByRole("region", { name: /new in the catalogue/i });
    await expect(featured.locator("article")).not.toHaveCount(0);
    const slugs = await cardSlugs(page);
    expect(slugs.length).toBeGreaterThan(0);
    for (const d of DRAFTS) expect(slugs).not.toContain(d);
    await expect(page.getByRole("region", { name: /shop by category/i }).getByRole("link").first()).toBeVisible();
  });
});

test.describe("shop listing and filters", () => {
  test("lists all active products and no drafts", async ({ page }) => {
    const rows = await activeProducts();
    expect(rows.length).toBeGreaterThanOrEqual(18);
    await page.goto("/shop");
    // Other specs may publish a product while this runs, so assert at least the 18 seeded and no drafts.
    const m = /(\d+) products?/.exec(await resultsText(page));
    expect(Number(m?.[1])).toBeGreaterThanOrEqual(18);
    const slugs = await cardSlugs(page);
    for (const d of DRAFTS) expect(slugs).not.toContain(d);
    expect(slugs).toContain("heavyweight-cotton-tee");
    expect(slugs).toContain("oversized-plain-tee");
  });

  test("draft product page is a not-found page", async ({ page }) => {
    for (const d of DRAFTS) {
      await page.goto(`/product/${d}`);
      await expect(page.getByRole("button", { name: "Add to request" })).toHaveCount(0);
      await expect(page.getByRole("heading", { name: /cropped pullover hoodie|canvas web belt/i })).toHaveCount(0);
    }
  });

  test("category filter changes results and URL", async ({ page }) => {
    await page.goto("/shop");
    await openFilters(page);
    await page.getByLabel("Category", { exact: true }).selectOption("t-shirts");
    await applyFilters(page);
    expect(page.url()).toContain("category=t-shirts");
    const slugs = await cardSlugs(page);
    expect(slugs).toEqual(expect.arrayContaining(["heavyweight-cotton-tee", "oversized-plain-tee", "ribbed-cotton-tank", "long-sleeve-pocket-tee"]));
    expect(slugs).not.toContain("fleece-pullover-hoodie");
    expect(slugs).not.toContain("minimal-leather-sneakers");
  });

  test("top-level category route includes its children", async ({ page }) => {
    await page.goto("/shop/tops");
    const slugs = await cardSlugs(page);
    expect(slugs).toEqual(expect.arrayContaining(["oversized-plain-tee", "fleece-pullover-hoodie"]));
    expect(slugs).not.toContain("minimal-leather-sneakers");
  });

  test("audience 'men' includes unisex products (D-D13) and excludes women-only", async ({ page }) => {
    const rows = await activeProducts();
    const expected = rows.filter((r) => r.audience === "men" || r.audience === "unisex").map((r) => r.slug);
    await page.goto("/shop");
    await openFilters(page);
    await page.getByLabel("For", { exact: true }).selectOption("men");
    await applyFilters(page);
    expect(page.url()).toContain("audience=men");
    const slugs = await cardSlugs(page);
    expect(slugs).toContain("zip-up-hoodie"); // men
    expect(slugs).toContain("oversized-plain-tee"); // unisex
    expect(slugs).not.toContain("ribbed-cotton-tank"); // women
    expect(slugs).not.toContain("quilted-crossbody-bag"); // women
    expect([...slugs].sort()).toEqual([...expected].sort());
  });

  test("price range filter changes results and URL", async ({ page }) => {
    const rows = await activeProducts();
    await page.goto("/shop");
    await openFilters(page);
    await page.getByLabel("Minimum price").fill("30");
    await page.getByLabel("Maximum price").fill("60");
    await applyFilters(page);
    expect(page.url()).toMatch(/minPrice=30/);
    expect(page.url()).toMatch(/maxPrice=60/);
    const slugs = await cardSlugs(page);
    expect(slugs.length).toBeGreaterThan(0);
    expect(slugs.length).toBeLessThan(rows.length);
    // Every listed card's "From" price is inside the range.
    const prices = await page.locator("article p", { hasText: "From" }).allInnerTexts();
    expect(prices.length).toBeGreaterThan(0);
    for (const t of prices) {
      const c = parseDollars(t);
      expect(c).toBeGreaterThanOrEqual(3000);
      expect(c).toBeLessThanOrEqual(6000);
    }
  });

  test("size filter changes results and URL", async ({ page }) => {
    await page.goto("/shop");
    await openFilters(page);
    await page.getByLabel("Size", { exact: true }).selectOption("42");
    await applyFilters(page);
    expect(page.url()).toContain("size=42");
    const slugs = await cardSlugs(page);
    expect(slugs).toContain("minimal-leather-sneakers");
    expect(slugs).not.toContain("oversized-plain-tee");
  });

  test("verified filter changes URL and lists only verified products", async ({ page }) => {
    const rows = await activeProducts();
    const verified = rows.filter((r) => r.is_verified_quality).map((r) => r.slug);
    await page.goto("/shop");
    await openFilters(page);
    await page.getByLabel("Quality Verified only").check();
    await applyFilters(page);
    expect(page.url()).toContain("verified=1");
    expect((await cardSlugs(page)).sort()).toEqual([...verified].sort());
    if (verified.length === 0) await expect(page.getByText("No products match these filters.")).toBeVisible();
  });

  test("search q changes results and URL; drafts never match", async ({ page }) => {
    await page.goto("/shop");
    await page.getByLabel("Search", { exact: true }).fill("hoodie");
    await applyFilters(page);
    expect(page.url()).toContain("q=hoodie");
    const slugs = await cardSlugs(page);
    expect(slugs).toContain("fleece-pullover-hoodie");
    expect(slugs).toContain("zip-up-hoodie");
    expect(slugs).not.toContain("cropped-pullover-hoodie"); // draft
    expect(slugs).not.toContain("oversized-plain-tee");
  });

  test("searching for a non-existent term shows the empty state", async ({ page }) => {
    await page.goto("/shop?q=zzzzqqqq");
    await expect(page.getByText("No products match these filters.")).toBeVisible();
  });

  test("card prices equal current_price_cents (lowest customer-facing tier)", async ({ page }) => {
    const rows = await activeProducts();
    await page.goto("/shop");
    for (const slug of await cardSlugs(page)) {
      const row = rows.find((r) => r.slug === slug);
      if (!row) continue; // published by a concurrent spec
      const card = page.locator("article", { has: page.locator(`a[href="/product/${slug}"]`) });
      expect(parseDollars(await card.locator("p", { hasText: "From" }).innerText()), `card price for ${slug}`).toBe(row.from_cents);
    }
  });

  test("/under-50 lists only items under the threshold", async ({ page }) => {
    await page.goto("/under-50");
    const prices = await page.locator("article p", { hasText: "From" }).allInnerTexts();
    expect(prices.length).toBeGreaterThan(0);
    for (const t of prices) expect(parseDollars(t)).toBeLessThan(5000);
  });
});

test.describe("product page", () => {
  test("shows tiers, size, colour, quantity, availability, logistics and the confirmation note; prices match the DB", async ({ page }) => {
    const sql = testSql();
    let tiers: { display_name: string; current_price_cents: number }[];
    try {
      tiers = await sql`
        select t.display_name, t.current_price_cents::int as current_price_cents
        from product_quality_tiers t join products p on p.id = t.product_id
        where p.slug = 'fleece-pullover-hoodie' and t.active and t.is_customer_facing
        order by t.sort_order`;
    } finally {
      await sql.end();
    }
    expect(tiers.length).toBe(2);

    await page.goto("/product/fleece-pullover-hoodie");
    await expect(page.getByRole("heading", { level: 1, name: /fleece pullover hoodie/i })).toBeVisible();
    await expect(page.getByRole("group", { name: /quality/i })).toBeVisible();
    await expect(page.getByRole("group", { name: /size/i })).toBeVisible();
    await expect(page.getByRole("group", { name: /colour/i })).toBeVisible();
    await expect(page.getByLabel("Quantity")).toBeVisible();
    // On mobile the sticky bar repeats the button; the form's own button comes first.
    await expect(page.getByRole("button", { name: "Add to request" }).first()).toBeVisible();
    await expect(page.getByText(/Estimated logistics for one item: \$\d/)).toBeVisible();
    await expect(page.getByText("Pricing and availability are confirmed before payment.")).toBeVisible();

    // Each quality tier option shows its DB price, and selecting it updates the headline price.
    for (const t of tiers) {
      const radio = page.getByRole("radio", { name: new RegExp(t.display_name) });
      await chooseRadio(radio);
      await expect(page.locator("p.text-3xl")).toHaveText(money(t.current_price_cents));
      await expect(page.locator("label", { hasText: t.display_name }).first()).toContainText(money(t.current_price_cents));
    }
  });

  test("single-tier product price equals the engine value ($13 for the oversized tee)", async ({ page }) => {
    await page.goto("/product/oversized-plain-tee");
    await expect(page.locator("p.text-3xl")).toHaveText("$13");
  });

  test("add to request updates the cart count; localStorage holds only ids and quantity", async ({ page }) => {
    await page.goto("/product/oversized-plain-tee");
    await chooseRadio(page.getByRole("radio", { name: /^M( |$)/ }));
    await chooseRadio(page.getByRole("radio", { name: /^Grey( |$)/ }));
    await page.getByLabel("Quantity").fill("2");
    await page.getByRole("button", { name: "Add to request" }).click();
    await expect(page.getByText(/2 items in your cart/).first()).toBeAttached();

    const stored = await page.evaluate(() => localStorage.getItem("request-cart:v1"));
    const lines = JSON.parse(stored!) as Record<string, unknown>[];
    expect(lines).toHaveLength(1);
    expect(Object.keys(lines[0]!).sort()).toEqual(["productId", "quantity", "tierId", "variantId"]);
    expect(lines[0]!.quantity).toBe(2);
    expect(stored).not.toMatch(/price|cents|total|\$/i);

    await page.reload();
    await expect(page.getByText(/2 items in your cart/).first()).toBeAttached();
  });

  test("add to request without choosing a size asks for one and stores nothing", async ({ page }) => {
    await page.goto("/product/oversized-plain-tee");
    // On phones the sticky bar repeats the button once the in-form one is below the fold; the first is the in-form one.
    await page.getByRole("button", { name: "Add to request" }).first().click();
    await expect(page.getByText("Choose a size.")).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("request-cart:v1"))).toBeNull();
  });

  test("unknown product slug renders a not-found page without a purchase panel", async ({ page }) => {
    await page.goto("/product/does-not-exist");
    await expect(page.getByRole("button", { name: "Add to request" })).toHaveCount(0);
    // A real 404 can carry more than one robots meta (the server head and the not-found boundary); each must say noindex.
    // The tag can arrive after load (streamed metadata is moved into <head> by script), so wait for the first one.
    await expect(page.locator('head meta[name="robots"]').first()).toHaveAttribute("content", /noindex/);
    const robots = await page.locator('head meta[name="robots"]').evaluateAll((els) => els.map((e) => e.getAttribute("content") ?? ""));
    expect(robots.length).toBeGreaterThanOrEqual(1);
    for (const content of robots) expect(content).toContain("noindex");
  });
});

test.describe("wishlist", () => {
  test("add and remove persist across reload", async ({ page }) => {
    await page.goto("/shop");
    const save = page.getByRole("button", { name: "Save Oversized plain tee to wishlist" });
    await save.click();
    await expect(page.getByRole("button", { name: "Remove Oversized plain tee from wishlist" })).toHaveAttribute("aria-pressed", "true");

    await page.reload();
    await expect(page.getByRole("button", { name: "Remove Oversized plain tee from wishlist" })).toHaveAttribute("aria-pressed", "true");

    await page.goto("/wishlist");
    await expect(page.getByText("Oversized plain tee").first()).toBeVisible();

    await page.getByRole("button", { name: "Remove Oversized plain tee from wishlist" }).click();
    await page.reload();
    await expect(page.getByText("Your wishlist is empty.")).toBeVisible();
    expect(JSON.parse((await page.evaluate(() => localStorage.getItem("wishlist:v1"))) ?? "[]")).toEqual([]);
  });
});
