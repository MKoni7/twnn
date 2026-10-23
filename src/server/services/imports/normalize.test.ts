import { describe, expect, it } from "vitest";
import {
  cleanBool,
  cleanLine,
  cleanMoney,
  cleanRow,
  cleanWeight,
  mapHeaders,
  normalizeHeader,
  normalizeKey,
  slugify,
  splitList,
  splitRefs,
  stripHtml,
  tierCodeOf,
} from "./normalize";

describe("header mapping", () => {
  it("is case, space and punctuation insensitive and accepts aliases", () => {
    expect(normalizeHeader("  Product Name ")).toBe("product_name");
    expect(normalizeHeader("﻿CNY-Cost")).toBe("cny_cost");
    const m = mapHeaders(["Title", "CATEGORY", "Cost (CNY)", "Colors", "wat", "Name"]);
    expect([...m.byIndex.values()]).toEqual(["product_name", "category", "cny_cost", "colour_options"]);
    // "Cost (CNY)" normalizes to cost_cny, an alias of cny_cost.
    expect(m.byIndex.get(2)).toBe("cny_cost");
    expect(m.unknown).toEqual(["wat"]);
    expect(m.duplicates).toEqual(["Name"]); // second column mapping to product_name
    expect(m.missingRequired).toEqual([]);
  });

  it("reports missing required columns", () => {
    expect(mapHeaders(["category"]).missingRequired).toEqual(["product_name", "cny_cost"]);
  });
});

describe("money, weight, lists, booleans", () => {
  it("tolerates currency symbols, commas and spaces", () => {
    expect(cleanMoney("¥1,234.50")).toBe("1234.50");
    expect(cleanMoney("$ 12")).toBe("12");
    expect(cleanMoney("CNY 130")).toBe("130");
    expect(cleanMoney("12.5 CAD")).toBe("12.5");
    expect(cleanMoney(".5")).toBe("0.5");
    expect(cleanMoney("abc")).toBe("abc"); // left visible for the validator
    expect(cleanMoney("-5")).toBe("-5");
    expect(cleanMoney("")).toBe("");
  });

  it("reads weights in g and kg", () => {
    expect(cleanWeight("350")).toBe("350");
    expect(cleanWeight("350 g")).toBe("350");
    expect(cleanWeight("0.4kg")).toBe("400");
    expect(cleanWeight("1,200g")).toBe("1200");
    expect(cleanWeight("heavy")).toBe("heavy");
  });

  it("splits lists on | and commas, de-duplicating", () => {
    expect(splitList("S|M, L; m")).toEqual(["S", "M", "L"]);
    expect(splitRefs("a.jpg|https://x.test/a,b.jpg;c.png")).toEqual(["a.jpg", "https://x.test/a,b.jpg", "c.png"]);
  });

  it("maps boolean words", () => {
    expect(cleanBool("YES")).toBe("yes");
    expect(cleanBool("0")).toBe("no");
    expect(cleanBool("maybe")).toBe("maybe");
  });
});

describe("text safety", () => {
  it("strips HTML and control characters", () => {
    expect(stripHtml("<b>Hi</b> <script>alert(1)</script>there")).toBe("Hi alert(1)there");
    expect(stripHtml("<<b>script>x")).not.toContain("<");
    expect(cleanLine("  a \t b\u0000 ")).toBe("a b");
    expect(cleanLine("&lt;b&gt;")).toBe("<b>"); // entities decode to text; React escapes on render
  });

  it("builds keys, slugs and tier codes", () => {
    expect(normalizeKey("  Linen  Tee!! ")).toBe("linen tee");
    expect(slugify("Café Linen Tee – XL")).toBe("cafe-linen-tee-xl");
    expect(slugify("棉质T恤")).toBe("t");
    expect(slugify("棉质")).toBe("");
    expect(tierCodeOf("Strong Value!")).toBe("strong_value");
  });
});

describe("cleanRow", () => {
  it("normalizes synonyms and drops blanks", () => {
    const n = cleanRow({ product_name: " <i>Tee</i> ", audience: "Men's", platform: "TB", availability: "Out of stock", cny_cost: "¥50", size_options: "S, M|S", description: "" });
    expect(n).toEqual({ product_name: "Tee", audience: "men", platform: "taobao", availability: "unavailable", cny_cost: "50", size_options: "S|M" });
  });
});
