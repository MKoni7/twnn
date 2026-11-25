import { describe, expect, it } from "vitest";
import { applySuggestion, categoryChoices, type Suggestion } from "./ai-apply";
import { groupAsColourways, settleColourGroups, styleCodeOf, withCover } from "./colourways";
import type { NormalizedRow } from "./normalize";

const album = (n: number, title: string, extra: NormalizedRow = {}) => ({
  id: `r${n}`,
  rowNumber: n,
  normalized: {
    product_name: title,
    cny_cost: "460",
    private_source_url: `https://yolo66.x.yupoo.com/albums/2600000${n}`,
    image_refs: `yupoo-${n}-1.jpg|yupoo-${n}-2.jpg|yupoo-${n}-3.jpg`,
    ...extra,
  } as NormalizedRow,
});

describe("styleCodeOf", () => {
  it("reads style codes from album titles", () => {
    expect(styleCodeOf("460Y【LJR版】J1 36-48.5 DM7866-061")).toBe("DM7866-061");
    expect(styleCodeOf("460Y【LJR版】J1 36-48.5 555088-105")).toBe("555088-105");
    expect(styleCodeOf("Hoodie black")).toBeNull();
  });
});

describe("groupAsColourways (D-D38)", () => {
  it("gives every row the shared name and key, a colour name, and drops colour lists and old AI marks", () => {
    const out = groupAsColourways(
      [
        album(4, "460Y【LJR版】J1 36-48.5 DM7866-061", { colour_options: "Black|Red|Cream", ai_suggested: "yes", category: "Shoes", subcategory: "Sneakers" }),
        album(3, "430Y 【LJR Batch】J1 LOW SP 40-48.5 DV3464-002 白黑"),
        album(5, "no code here", { category: "Shoes" }),
      ],
      "Low-Top Sneaker",
    );
    expect(out.size).toBe(3);
    const r3 = out.get("r3")!;
    expect(r3).toMatchObject({ product_name: "Low-Top Sneaker", product_key: "low-top-sneaker-c00003", option_axis: "colour", quality_tier: "DV3464-002" });
    expect(r3.source_title).toBe("430Y 【LJR Batch】J1 LOW SP 40-48.5 DV3464-002 白黑");
    const r4 = out.get("r4")!;
    expect(r4.colour_options).toBeUndefined();
    expect(r4.ai_suggested).toBeUndefined();
    expect(r4.quality_tier).toBe("DM7866-061");
    expect(out.get("r5")!.quality_tier).toBe("Colour 3");
    // Shared fields: the most common category everywhere; the subcategory of a row with that category.
    for (const n of out.values()) expect(n).toMatchObject({ category: "Shoes", subcategory: "Sneakers" });
  });
});

describe("settleColourGroups", () => {
  it("makes repeated colour names unique with the style code, then a number", () => {
    const rows = [1, 2, 3].map((n) =>
      album(n, "", { product_key: "k-c1", option_axis: "colour", quality_tier: "White / Black", source_title: n === 2 ? "J1 DM7866-104" : "J1", weight_g: n === 1 ? "1300" : undefined }),
    );
    const changed = settleColourGroups(rows);
    expect(changed.get("r1")?.quality_tier ?? rows[0]!.normalized.quality_tier).toBe("White / Black");
    expect(changed.get("r2")!.quality_tier).toBe("White / Black (DM7866-104)");
    expect(changed.get("r3")!.quality_tier).toBe("White / Black 3");
    expect(changed.get("r3")!.weight_g).toBe("1300");
  });

  it("leaves ungrouped rows and settled groups alone", () => {
    expect(settleColourGroups([album(1, "x"), album(2, "y")]).size).toBe(0);
    const ok = [album(1, "J1", { product_key: "k", option_axis: "colour", quality_tier: "Red" }), album(2, "J1", { product_key: "k", option_axis: "colour", quality_tier: "Blue" })];
    expect(settleColourGroups(ok).size).toBe(0);
  });
});

describe("withCover", () => {
  it("moves the chosen photo to the front", () => {
    const n = { image_refs: "a.jpg|B.jpg|c.jpg" };
    expect(withCover(n, ["a.jpg", "b.jpg", "c.jpg"], 2).image_refs).toBe("B.jpg|a.jpg|c.jpg");
    expect(withCover(n, ["a.jpg", "b.jpg"], 1)).toBe(n);
    expect(withCover(n, ["a.jpg"], 7)).toBe(n);
  });
});

describe("applySuggestion on colourway rows", () => {
  const cats = categoryChoices([
    { id: "s", name: "Shoes", parentId: null, active: true },
    { id: "k", name: "Sneakers", parentId: "s", active: true },
  ]);
  const s: Suggestion = {
    item_type: "Sneakers",
    fit: "none",
    detail: "Low-Top",
    category: "Shoes / Sneakers",
    sizes: ["40", "41", "42"],
    colours: ["Black", "Red"],
    colourway: "black / varsity red",
    cover_photo: 3,
  };

  it("names the colour, keeps the product name and key, sets no colour list, and picks the cover", () => {
    const row: NormalizedRow = { product_name: "Low-Top Sneaker", product_key: "low-top-sneaker-c12345", option_axis: "colour", quality_tier: "DM7866-061", image_refs: "y-1.jpg|y-2.jpg|y-3.jpg" };
    const { normalized } = applySuggestion(row, s, { rowNumber: 3, categories: cats, asked: ["y-1.jpg", "y-2.jpg", "y-3.jpg"] });
    expect(normalized).toMatchObject({ product_name: "Low-Top Sneaker", product_key: "low-top-sneaker-c12345", quality_tier: "Black / Varsity Red", category: "Shoes", subcategory: "Sneakers", image_refs: "y-3.jpg|y-1.jpg|y-2.jpg" });
    expect(normalized.colour_options).toBeUndefined();
    // The model's item type fills the typical weight even though the name is off the scheme.
    expect(normalized.weight_g).toBe("1300");
  });

  it("still renames ordinary rows and moves their cover too", () => {
    const { normalized } = applySuggestion({ product_name: "J1 DM7866", image_refs: "y-1.jpg|y-2.jpg|y-3.jpg" }, { ...s, colours: [] }, { rowNumber: 2, categories: cats, asked: ["y-1.jpg", "y-2.jpg", "y-3.jpg"] });
    expect(normalized.product_name).toBe("Low-Top Sneakers");
    expect(normalized.quality_tier).toBeUndefined();
    expect(normalized.image_refs).toBe("y-3.jpg|y-1.jpg|y-2.jpg");
  });
});
