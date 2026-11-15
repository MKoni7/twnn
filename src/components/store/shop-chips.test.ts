import { describe, expect, it } from "vitest";
import type { PublicCategory } from "@/contracts/public";
import { activeFilterChips } from "./shop-chips";
import { parseShopQuery } from "./shop-query";

const categories = [{ id: "c1", slug: "t-shirts", name: "T-shirts", parentId: null }] as unknown as PublicCategory[];

describe("activeFilterChips", () => {
  it("is empty for the default query", () => {
    expect(activeFilterChips("/shop", parseShopQuery({}), categories)).toEqual([]);
  });

  it("removes exactly one parameter per chip and resets the page", () => {
    const q = parseShopQuery({ q: "tee", category: "t-shirts", audience: "men", size: "M", minPrice: "10", maxPrice: "60", verified: "1", sort: "price_asc", page: "3" });
    const chips = activeFilterChips("/shop", q, categories);
    const byKey = Object.fromEntries(chips.map((c) => [c.key, c]));
    expect(chips.map((c) => c.key)).toEqual(["q", "category", "audience", "size", "price", "verified", "sort"]);
    expect(byKey.category!.label).toBe("T-shirts");
    expect(byKey.price!.label).toBe("Price: $10 to $60");
    expect(byKey.q!.href).toBe("/shop?category=t-shirts&audience=men&minPrice=10&maxPrice=60&size=M&verified=1&sort=price_asc");
    expect(byKey.price!.href).toBe("/shop?category=t-shirts&audience=men&size=M&verified=1&q=tee&sort=price_asc");
    expect(byKey.sort!.href).toBe("/shop?category=t-shirts&audience=men&minPrice=10&maxPrice=60&size=M&verified=1&q=tee");
    for (const c of chips) expect(c.href).not.toContain("page=");
  });

  it("never offers a category chip on a category route", () => {
    const q = { ...parseShopQuery({ audience: "women" }), category: "t-shirts" };
    const chips = activeFilterChips("/shop/t-shirts", q, categories, ["category"]);
    expect(chips.map((c) => c.key)).toEqual(["audience"]);
    expect(chips[0]!.href).toBe("/shop/t-shirts");
  });
});
