import { describe, expect, it } from "vitest";
import { applySuggestion, categoryChoices, photoRefs, type Suggestion } from "./ai-apply";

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
  visible_brand: "",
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
    const { normalized } = applySuggestion(set, { ...base, visible_brand: "Other" }, { rowNumber: 3, categories: cats });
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

  it("puts a visible brand into the brand field so attestation is required", () => {
    const { normalized } = applySuggestion(row, { ...base, visible_brand: "  Acme  " }, { rowNumber: 3, categories: cats });
    expect(normalized.brand).toBe("Acme");
    expect(normalized.product_name).toBe("Oversized Zip-Up Hoodie");
  });
});

describe("photoRefs", () => {
  it("returns uploaded file names only, lower-cased, capped", () => {
    expect(photoRefs(row, 10)).toEqual(["yupoo-a-1.jpg", "yupoo-a-2.jpg"]);
    expect(photoRefs(row, 1)).toEqual(["yupoo-a-1.jpg"]);
  });
});
