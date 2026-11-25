import { describe, expect, it } from "vitest";
import { applySuggestion, categoryChoices, fillFromTitle, fillTypeDefaults, photoRefs, type Suggestion } from "./ai-apply";

const cats = categoryChoices([
  { id: "t", name: "Tops", parentId: null, active: true },
  { id: "h", name: "Hoodies", parentId: "t", active: true },
  { id: "x", name: "Old", parentId: null, active: false },
]);

const base: Suggestion = {
  item_type: "Hoodie",
  fit: "Oversized",
  detail: "Zip-Up",
  category: "Tops / Hoodies",
  sizes: ["xl", "M", "L", "2XL"],
  colours: ["black", "grey"],
};

const row = {
  product_name: "R111819-H46",
  cny_cost: "268",
  private_source_url: "https://examplestore2.x.yupoo.com/albums/259549219?uid=1",
  image_refs: "yupoo-a-1.jpg|https://example.com/x.jpg|YUPOO-A-2.jpg",
};

describe("categoryChoices", () => {
  it("labels children with their parent and skips inactive categories", () => {
    expect(cats.map((c) => c.label)).toEqual(["Tops", "Tops / Hoodies"]);
    expect(cats[1]).toEqual({ label: "Tops / Hoodies", category: "Tops", subcategory: "Hoodies" });
  });
});

describe("applySuggestion", () => {
  it("renames on the scheme, keeps the old title, and fills empty fields", () => {
    const { normalized, changed } = applySuggestion(row, base, { rowNumber: 3, categories: cats });
    expect(normalized).toMatchObject({
      product_name: "Oversized Zip-Up Hoodie",
      source_title: "R111819-H46",
      product_key: "oversized-zip-up-hoodie-49219",
      category: "Tops",
      subcategory: "Hoodies",
      size_options: "M|L|XL|XXL",
      colour_options: "Black|Grey",
      ai_suggested: "yes",
      cny_cost: "268",
    });
    expect(normalized.brand).toBeUndefined();
    expect(changed).toContain("product_name");
  });

  it("never overwrites what the admin already set", () => {
    const set = { ...row, category: "Bags", size_options: "One Size", colour_options: "Red|Blue", brand: "Acme", product_key: "my-key" };
    const { normalized } = applySuggestion(set, base, { rowNumber: 3, categories: cats });
    expect(normalized).toMatchObject({ category: "Bags", size_options: "One Size", colour_options: "Red|Blue", brand: "Acme", product_key: "my-key" });
    expect(normalized.subcategory).toBeUndefined();
  });

  it("leaves the name alone when the item is unknown, and ignores unknown categories and a single colour", () => {
    const { normalized } = applySuggestion(row, { ...base, item_type: "unknown", category: "Nope", colours: ["Black"], sizes: [] }, { rowNumber: 3, categories: cats });
    expect(normalized.product_name).toBe("R111819-H46");
    expect(normalized.source_title).toBeUndefined();
    expect(normalized.category).toBeUndefined();
    expect(normalized.colour_options).toBeUndefined();
    expect(normalized.size_options).toBeUndefined();
    expect(normalized.ai_suggested).toBe("yes");
  });

  it("never sets a brand (brand screening is the admin's, D-D35)", () => {
    const { normalized, changed } = applySuggestion(row, base, { rowNumber: 3, categories: cats });
    expect(normalized.brand).toBeUndefined();
    expect(changed).not.toContain("brand");
  });
});

describe("fillTypeDefaults (D-D36)", () => {
  it("gives a typical weight and the usual category from the item type in the name", () => {
    const { normalized, changed } = fillTypeDefaults({ product_name: "Oversized Zip-Up Hoodie" }, cats);
    expect(normalized).toMatchObject({ weight_g: "700", category: "Tops", subcategory: "Hoodies" });
    expect(changed).toEqual(["weight_g", "category", "subcategory"]);
  });

  it("files a set under Sets, or under Tops when the store has no Sets category", () => {
    const withSets = categoryChoices([
      { id: "t", name: "Tops", parentId: null, active: true },
      { id: "s", name: "Sets", parentId: null, active: true },
      { id: "hp", name: "Hoodie & pants sets", parentId: "s", active: true },
    ]);
    const set = fillTypeDefaults({ product_name: "Zip-Up Tracksuit Set" }, withSets).normalized;
    expect(set).toMatchObject({ weight_g: "1200", category: "Sets" });
    expect(set.subcategory).toBeUndefined();
  });

  it("falls back to the parent category, and files a set under its top", () => {
    expect(fillTypeDefaults({ product_name: "Zip-Up Tracksuit Set" }, cats).normalized).toMatchObject({ weight_g: "1200", category: "Tops" });
    expect(fillTypeDefaults({ product_name: "Zip-Up Tracksuit Set" }, cats).normalized.subcategory).toBeUndefined();
  });

  it("never overwrites, and skips categories the store does not have", () => {
    expect(fillTypeDefaults({ product_name: "Hoodie", weight_g: "650", category: "Bags" }, cats).changed).toEqual([]);
    expect(fillTypeDefaults({ product_name: "Sneakers" }, cats).normalized).toEqual({ product_name: "Sneakers", weight_g: "1300" });
    expect(fillTypeDefaults({ product_name: "R111819-H46" }, cats).changed).toEqual([]);
  });

  it("runs after a suggestion when the model found no category", () => {
    const { normalized } = applySuggestion(row, { ...base, item_type: "Tracksuit Set", category: "none" }, { rowNumber: 3, categories: cats });
    expect(normalized).toMatchObject({ product_name: "Oversized Zip-Up Tracksuit Set", category: "Tops", weight_g: "1200" });
  });
});

describe("photoRefs", () => {
  it("returns uploaded file names only, lower-cased, capped", () => {
    expect(photoRefs(row, 10)).toEqual(["yupoo-a-1.jpg", "yupoo-a-2.jpg"]);
    expect(photoRefs(row, 1)).toEqual(["yupoo-a-1.jpg"]);
  });
});

describe("shoes and album titles", () => {
  const shoe: Suggestion = { item_type: "Sneakers", fit: "none", detail: "High-Top", category: "none", sizes: ["9.5", "10.5", "28.5", "44.5"], colours: [] };
  const shoeRow = { product_name: "430Y 【Batch】High 36-48.5 AB1234-001", private_source_url: "https://s.x.yupoo.com/albums/260011122?uid=1" };

  it("names a sneaker by collar height, keeps only EU sizes and reads the cost from the title", () => {
    const { normalized } = applySuggestion(shoeRow, shoe, { rowNumber: 2, categories: [] });
    expect(normalized).toMatchObject({ product_name: "High-Top Sneakers", product_key: "high-top-sneakers-11122", size_options: "36|37|38|39|40|41|42|43|44|45|46|47|48", cny_cost: "430" });
  });

  it("keeps a real EU size run from the photos, and keeps the reading when the title has no range", () => {
    const eu = { ...shoe, sizes: ["EU 40", "41", "42", "42.5", "US 9"] };
    expect(applySuggestion(shoeRow, eu, { rowNumber: 2, categories: [] }).normalized.size_options).toBe("41|42|42.5");
    const noRange = { ...shoeRow, product_name: "430Y Runner" };
    expect(applySuggestion(noRange, shoe, { rowNumber: 2, categories: [] }).normalized.size_options).toBe("44.5");
  });

  it("rebuilds a generated key on redo but keeps a key the admin typed", () => {
    const again = { ...shoeRow, product_name: "Sneakers", source_title: shoeRow.product_name, product_key: "sneakers-11122" };
    expect(applySuggestion(again, shoe, { rowNumber: 2, categories: [] }).normalized.product_key).toBe("high-top-sneakers-11122");
    expect(applySuggestion({ ...again, product_key: "my-pair" }, shoe, { rowNumber: 2, categories: [] }).normalized.product_key).toBe("my-pair");
  });

  it("fixes rows suggested earlier without asking the model again", () => {
    const old = { product_name: "Sneakers", source_title: "460Y【版】J1 36-48.5 XX1-001", size_options: "9.5|10.5|28.5|44.5", ai_suggested: "yes" };
    const { normalized, changed } = fillFromTitle(old);
    expect(normalized).toMatchObject({ cny_cost: "460", size_options: "36|37|38|39|40|41|42|43|44|45|46|47|48" });
    expect(changed).toEqual(["cny_cost", "size_options"]);
    expect(fillFromTitle(normalized).changed).toEqual([]);
  });

  it("leaves a set cost and clothing sizes alone", () => {
    const r = { product_name: "Hoodie", source_title: "￥99 Hoodie", cny_cost: "120", size_options: "S|M" };
    expect(fillFromTitle(r).changed).toEqual([]);
  });
});
