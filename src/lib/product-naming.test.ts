import { describe, expect, it } from "vitest";
import { canonicalSize, composeName, ITEM_DEFAULTS, ITEM_TYPES, itemTypeOfName, normalizeSizes, parseRowList, SIZE_PRESETS, uniqueProductKey } from "./product-naming";

describe("composeName", () => {
  it("joins fit, detail and type in that order", () => {
    expect(composeName({ fit: "Oversized", detail: "Zip-Up", type: "Hoodie" })).toBe("Oversized Zip-Up Hoodie");
    expect(composeName({ fit: "Cropped", type: "T-Shirt" })).toBe("Cropped T-Shirt");
    expect(composeName({ type: "Beanie" })).toBe("Beanie");
  });
  it("needs a type", () => {
    expect(composeName({ fit: "Oversized" })).toBe("");
  });
});

describe("sizes", () => {
  it("canonicalises common spellings", () => {
    expect(canonicalSize("2xl")).toBe("XXL");
    expect(canonicalSize("xxxl")).toBe("3XL");
    expect(canonicalSize(" m ")).toBe("M");
    expect(canonicalSize("Free size")).toBe("One Size");
    expect(canonicalSize("均码")).toBe("One Size");
    expect(canonicalSize("42.5")).toBe("42.5");
    expect(canonicalSize("chest 110cm")).toBe("");
  });
  it("orders letters by garment size, numbers ascending, and drops duplicates and junk", () => {
    expect(normalizeSizes(["XL", "s", "M", "2XL", "XXL", "L", "cm"])).toEqual(["S", "M", "L", "XL", "XXL"]);
    expect(normalizeSizes(["44", "40", "42", "40"])).toEqual(["40", "42", "44"]);
    expect(normalizeSizes([])).toEqual([]);
  });
  it("presets are already canonical", () => {
    for (const p of SIZE_PRESETS) expect(normalizeSizes(p.sizes)).toEqual(p.sizes);
  });
});

describe("uniqueProductKey", () => {
  it("uses the album id's last 5 digits", () => {
    expect(uniqueProductKey("Oversized Zip-Up Hoodie", "https://examplestore2.x.yupoo.com/albums/259549219?uid=1", 3)).toBe("oversized-zip-up-hoodie-49219");
  });
  it("falls back to the row number", () => {
    expect(uniqueProductKey("Cropped T-Shirt", undefined, 12)).toBe("cropped-t-shirt-r12");
  });
});

describe("parseRowList", () => {
  it("expands ranges and lists", () => {
    expect(parseRowList("2-4, 9")).toEqual([2, 3, 4, 9]);
    expect(parseRowList("7")).toEqual([7]);
    expect(parseRowList("3 3 1")).toEqual([1, 3]);
  });
  it("rejects anything else", () => {
    expect(parseRowList("")).toBeNull();
    expect(parseRowList("a-b")).toBeNull();
    expect(parseRowList("5-2")).toBeNull();
    expect(parseRowList("0")).toBeNull();
    expect(parseRowList("1-1000")).toBeNull();
  });
});

describe("itemTypeOfName", () => {
  it("finds the item type a scheme name ends with, longest first", () => {
    expect(itemTypeOfName("Oversized Zip-Up Hoodie")).toBe("Hoodie");
    expect(itemTypeOfName("Cropped Long Sleeve T-Shirt")).toBe("Long Sleeve T-Shirt");
    expect(itemTypeOfName("Puffer Jacket")).toBe("Puffer Jacket");
    expect(itemTypeOfName("tote bag")).toBe("Tote Bag");
    expect(itemTypeOfName("Hoodie R111")).toBeNull();
    expect(itemTypeOfName(undefined)).toBeNull();
  });

  it("has a default for every item type", () => {
    for (const t of ITEM_TYPES) expect(ITEM_DEFAULTS[t].weightG).toBeGreaterThan(0);
  });
});
