import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// TESTING.md section 5.8 / M3 AC6 (axe part): no serious or critical violations on key pages.
const PAGES = [
  { name: "home", path: "/" },
  { name: "shop", path: "/shop" },
  { name: "product page", path: "/product/oversized-plain-tee" },
  { name: "cart", path: "/cart" },
  { name: "track", path: "/track" },
  { name: "how it works", path: "/how-it-works" },
  { name: "admin login", path: "/admin/login" },
];

for (const p of PAGES) {
  test(`axe: no serious/critical violations on ${p.name}`, async ({ page }) => {
    await page.goto(p.path, { waitUntil: "load" });
    await expect(page.locator("main").first()).toBeVisible();
    if (p.path === "/product/oversized-plain-tee") await page.waitForLoadState("networkidle");
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    const bad = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(
      bad.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 3).map((n) => n.target.join(" ")) })),
      `axe violations on ${p.path}`,
    ).toEqual([]);
  });
}
