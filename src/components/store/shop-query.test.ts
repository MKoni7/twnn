import { describe, expect, it } from "vitest";
import { parseShopQuery, shopHref } from "./shop-query";

describe("parseShopQuery", () => {
  it("applies defaults for an empty query", () => {
    expect(parseShopQuery({})).toMatchObject({ sort: "newest", page: 1 });
  });
  it("drops blank GET-form fields instead of coercing them to 0", () => {
    const q = parseShopQuery({ minPrice: "", maxPrice: " ", q: "", audience: "women" });
    expect(q.minPrice).toBeUndefined();
    expect(q.maxPrice).toBeUndefined();
    expect(q.audience).toBe("women");
  });
  it("discards invalid values but keeps valid ones", () => {
    const q = parseShopQuery({ audience: "kids", page: "-3", sort: "price_asc", verified: "1" });
    expect(q.audience).toBeUndefined();
    expect(q.page).toBe(1);
    expect(q.sort).toBe("price_asc");
    expect(q.verified).toBe(true);
  });
  it("takes the first value of repeated params", () => {
    expect(parseShopQuery({ audience: ["men", "women"] }).audience).toBe("men");
  });
});

describe("shopHref", () => {
  it("omits defaults and supports overrides", () => {
    const q = parseShopQuery({ audience: "men", sort: "newest" });
    expect(shopHref("/shop", q)).toBe("/shop?audience=men");
    expect(shopHref("/shop", q, { page: 2 })).toBe("/shop?audience=men&page=2");
    expect(shopHref("/shop", parseShopQuery({}))).toBe("/shop");
  });
});
