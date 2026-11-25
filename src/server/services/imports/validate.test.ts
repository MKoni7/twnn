import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/contracts/settings";
import { build500Csv, EXPECTED_500, SEED_SUPPLIER } from "../../../../tests/fixtures/imports/generate";
import { cleanRow } from "./normalize";
import { parseImportFile } from "./parse";
import { computePreview, type ValidationContext, validateBatch, validateRow } from "./validate";

const cat = (id: string, name: string, slug: string, parentId: string | null, defaultWeightG: number | null) => ({
  id, name, slug, parentId, defaultWeightG, defaultBulkClass: "normal", active: true,
});
const ctx = (over: Partial<ValidationContext> = {}): ValidationContext => ({
  categories: [
    cat("c-tops", "Tops", "tops", null, null),
    cat("c-tees", "T-shirts", "t-shirts", "c-tops", 200),
    cat("c-hoodies", "Hoodies", "hoodies", "c-tops", 600),
    cat("c-acc", "Accessories", "accessories", null, null),
    cat("c-belts", "Belts", "belts", "c-acc", null),
    cat("c-hats", "Hats", "hats", "c-acc", null),
    cat("c-bags", "Bags", "bags", null, null),
    cat("c-totes", "Tote bags", "tote-bags", "c-bags", 380),
  ],
  suppliers: [{ id: "s-a", name: SEED_SUPPLIER, platform: "taobao" }],
  existingSlugs: new Set(),
  settings: DEFAULT_SETTINGS,
  imageFiles: new Set(),
  ...over,
});

const row = (cells: Record<string, string>) => cleanRow({ product_name: "Test Tee", category: "Tops", subcategory: "T-shirts", cny_cost: "50", supplier: SEED_SUPPLIER, ...cells });
const fields = (r: { issues: { field: string; severity: string }[] }) => r.issues.map((i) => `${i.field}:${i.severity}`);

describe("validateRow", () => {
  it("accepts a clean row and computes an engine preview", () => {
    const r = validateRow(row({ weight_g: "300" }), ctx());
    expect(r.issues).toEqual([]);
    expect(r.preview).not.toBeNull();
    expect(r.preview!.acquisitionCents).toBeGreaterThan(0);
    expect(r.preview!.effectiveCents).toBe(r.preview!.recommendedCents);
    expect(r.preview!.overridden).toBe(false);
    expect(r.preview!.standaloneLogisticsCents).toBeGreaterThanOrEqual(1000); // D-25: $10 minimum
    expect(r.values.slug).toBe("test-tee");
  });

  it("requires name, resolvable category, cost and a weight", () => {
    const r = validateRow(cleanRow({ category: "Nope", cny_cost: "" }), ctx());
    expect(fields(r)).toEqual(expect.arrayContaining(["product_name:error", "category:error", "cny_cost:error"]));
    const belts = validateRow(row({ category: "Accessories", subcategory: "Belts" }), ctx());
    expect(fields(belts)).toContain("weight_g:error");
    expect(validateRow(row({ category: "Accessories", subcategory: "Belts", weight_g: "150" }), ctx()).issues).toEqual([]);
  });

  it("resolves categories by name or slug, including a child given alone", () => {
    expect(validateRow(row({ category: "tops", subcategory: "t-shirts" }), ctx()).values.categoryId).toBe("c-tees");
    expect(validateRow(row({ category: "Hoodies", subcategory: "" }), ctx()).values.categoryId).toBe("c-hoodies");
    expect(validateRow(row({ category: "Tops", subcategory: "Pants" }), ctx()).issues.map((i) => i.message).join()).toMatch(/Subcategory "Pants"/);
  });

  it("validates money strictly but tolerates symbols", () => {
    expect(fields(validateRow(row({ cny_cost: "abc" }), ctx()))).toContain("cny_cost:error");
    expect(fields(validateRow(row({ cny_cost: "-5" }), ctx()))).toContain("cny_cost:error");
    expect(fields(validateRow(row({ cny_cost: "12345678" }), ctx()))).toContain("cny_cost:error");
    expect(validateRow(row({ cny_cost: "¥1,052.50" }), ctx()).values.costFen).toBe(105250);
    const rounded = validateRow(row({ cny_cost: "88.555" }), ctx());
    expect(rounded.values.costFen).toBe(8856); // half-up
    expect(fields(rounded)).toContain("cny_cost:warning");
  });

  it("flags a selling price that differs from the recommendation as an override", () => {
    const base = validateRow(row({}), ctx());
    const same = validateRow(row({ public_selling_price: String(base.preview!.recommendedCents / 100) }), ctx());
    expect(same.preview!.overridden).toBe(false);
    expect(same.issues).toEqual([]);
    const low = validateRow(row({ public_selling_price: "1" }), ctx());
    expect(low.preview!.overridden).toBe(true);
    expect(low.issues.map((i) => i.message).join(" ")).toMatch(/manual override/);
    expect(low.issues.map((i) => i.message).join(" ")).toMatch(/below the acquisition cost/);
  });

  it("warns for brand, unknown enums, bad URLs, unmatched images; defaults sensibly", () => {
    const r = validateRow(
      row({ brand: "Plainbrand", audience: "kids", availability: "soon", bulk_class: "huge", platform: "bazaar", private_source_url: "http://x.test", image_refs: "a.jpg|http://x.test/b.jpg|https://x.test/c.png|nonsense", verified: "perhaps" }),
      ctx({ imageFiles: new Set() }),
    );
    const f = fields(r);
    for (const k of ["brand", "audience", "availability", "bulk_class", "platform", "private_source_url", "image_refs", "verified"]) expect(f).toContain(`${k}:warning`);
    expect(f.some((x) => x.endsWith(":error") && x !== "weight_g:error")).toBe(false);
    expect(r.values.audience).toBe("unisex");
    expect(r.values.images).toEqual([{ kind: "url", url: "https://x.test/c.png" }]);
    expect(r.values.sourceUrl).toBeNull();
  });

  it("matches image file names case-insensitively against the batch uploads", () => {
    const r = validateRow(row({ image_refs: "Photo-1.JPG" }), ctx({ imageFiles: new Set(["photo-1.jpg"]) }));
    expect(r.values.images).toEqual([{ kind: "file", name: "Photo-1.JPG" }]);
    expect(r.issues).toEqual([]);
  });

  it("handles suppliers: match, unknown (error unless flagged), none (placeholder warning)", () => {
    expect(validateRow(row({ supplier: SEED_SUPPLIER.toUpperCase() }), ctx()).values.supplierId).toBe("s-a");
    expect(fields(validateRow(row({ supplier: "Nobody" }), ctx()))).toContain("supplier:error");
    const flagged = validateRow(row({ supplier: "Nobody", create_supplier: "yes" }), ctx());
    expect(fields(flagged)).toEqual(["supplier:warning"]);
    const none = validateRow(cleanRow({ product_name: "X", category: "Tops", subcategory: "T-shirts", cny_cost: "5" }), ctx());
    expect(none.values.supplierName).toBe("Unassigned (import)");
    expect(fields(none)).toEqual(["supplier:warning"]);
  });

  it("uses the Yupoo store as the supplier when none is given (D-D37)", () => {
    const base = { product_name: "X", category: "Tops", subcategory: "T-shirts", cny_cost: "5", weight_g: "300" };
    const yupoo = validateRow(cleanRow({ ...base, private_source_url: "https://examplestore.x.yupoo.com/albums/123456" }), ctx());
    expect(yupoo.values).toMatchObject({ supplierName: "examplestore", supplierId: null, createSupplier: true, platform: "yupoo" });
    expect(fields(yupoo)).not.toContain("supplier:warning");
    const existing = validateRow(
      cleanRow({ ...base, private_source_url: "https://ExampleStore.x.yupoo.com/albums/1" }),
      ctx({ suppliers: [{ id: "s-h", name: "ExampleStore", platform: "yupoo" }] }),
    );
    expect(existing.values.supplierId).toBe("s-h");
    const named = validateRow(cleanRow({ ...base, supplier: SEED_SUPPLIER, private_source_url: "https://examplestore.x.yupoo.com/albums/1" }), ctx());
    expect(named.values.supplierId).toBe("s-a");
    const other = validateRow(cleanRow({ ...base, private_source_url: "https://example.com/x.yupoo.com" }), ctx());
    expect(other.values.supplierName).toBe("Unassigned (import)");
  });

  it("warns when the slug already exists", () => {
    const r = validateRow(row({}), ctx({ existingSlugs: new Set(["test-tee"]) }));
    expect(r.issues[0]!.message).toMatch(/already exists/);
  });

  it("refuses names that cannot make a URL", () => {
    expect(fields(validateRow(row({ product_name: "棉质衬衫" }), ctx()))).toContain("product_name:error");
    expect(validateRow(row({ product_name: "棉质衬衫", product_key: "cotton-shirt" }), ctx()).values.slug).toBe("cotton-shirt");
  });

  it("computePreview is null without a cost", () => {
    expect(computePreview(validateRow(cleanRow({ product_name: "x" }), ctx()).values, ctx())).toBeNull();
  });
});

describe("validateBatch", () => {
  it("flags duplicate product + tier and inconsistent product details on later rows only", () => {
    const rows = [
      { id: "1", rowNumber: 2, normalized: row({}) },
      { id: "2", rowNumber: 3, normalized: row({}) }, // same key, same default tier
      { id: "3", rowNumber: 4, normalized: row({ quality_tier: "Premium", audience: "men" }) }, // new tier, differing audience
    ];
    const [a, b, c] = validateBatch(rows, ctx());
    expect(a!.status).toBe("valid");
    expect(b!.status).toBe("error");
    expect(b!.issues[0]!.message).toMatch(/Duplicate product and tier: same as row 2/);
    expect(c!.status).toBe("warning");
    expect(c!.issues[0]!.message).toMatch(/differ from row 2/);
  });

  it("groups by explicit product_key regardless of name", () => {
    const rows = [
      { id: "1", rowNumber: 2, normalized: row({ product_name: "A", product_key: "k1", quality_tier: "Standard" }) },
      { id: "2", rowNumber: 3, normalized: row({ product_name: "A (premium)", product_key: "k1", quality_tier: "Premium" }) },
    ];
    const res = validateBatch(rows, ctx());
    expect(res.map((r) => r.status)).toEqual(["valid", "warning"]);
  });

  it("the 500-row fixture yields exactly the expected per-row issues (M5 AC1)", async () => {
    const parsed = await parseImportFile(new TextEncoder().encode(build500Csv()), "csv");
    const rows = parsed.rows.map((r) => ({ id: String(r.rowNumber), rowNumber: r.rowNumber, normalized: cleanRow(r.cells) }));
    const res = new Map(validateBatch(rows, ctx()).map((r) => [Number(r.id), r]));
    const count = (s: string) => [...res.values()].filter((r) => r.status === s).length;
    expect({ valid: count("valid"), warning: count("warning"), error: count("error") }).toEqual({ valid: EXPECTED_500.valid, warning: EXPECTED_500.warning, error: EXPECTED_500.error });
    // data row i is file row i + 1
    const at = (i: number) => res.get(i + 1)!;
    for (const i of [1, 2, 200, 400]) expect(at(i).issues).toEqual([]);
    for (const i of EXPECTED_500.unknownCategory) expect(at(i).issues.map((x) => `${x.field}:${x.severity}`)).toEqual(["category:error"]);
    for (const i of EXPECTED_500.badCost) expect(at(i).issues.map((x) => `${x.field}:${x.severity}`)).toEqual(["cny_cost:error"]);
    for (const i of EXPECTED_500.brand) expect(at(i).issues.map((x) => `${x.field}:${x.severity}`)).toEqual(["brand:warning"]);
    for (const i of EXPECTED_500.duplicates) expect(at(i).issues.map((x) => x.field)).toContain("quality_tier");
    for (const i of EXPECTED_500.unknownAudience) expect(at(i).issues.map((x) => `${x.field}:${x.severity}`)).toEqual(["audience:warning"]);
    for (const i of EXPECTED_500.noWeight) expect(at(i).issues.map((x) => `${x.field}:${x.severity}`)).toEqual(["weight_g:error"]);
    for (const i of EXPECTED_500.unknownSupplier) expect(at(i).issues.map((x) => `${x.field}:${x.severity}`)).toEqual(["supplier:error"]);
  });

  it("warnings fixture produces the documented warnings", async () => {
    const parsed = await parseImportFile(new Uint8Array(readFileSync(join(process.cwd(), "tests", "fixtures", "imports", "warnings.csv"))), "csv");
    const rows = parsed.rows.map((r) => ({ id: String(r.rowNumber), rowNumber: r.rowNumber, normalized: cleanRow(r.cells) }));
    const res = validateBatch(rows, ctx());
    expect(res.map((r) => r.status)).toEqual(["warning", "warning"]);
    const f = fields(res[0]!);
    expect(f).toEqual(expect.arrayContaining(["audience:warning", "brand:warning", "cny_cost:warning", "public_selling_price:warning", "supplier:warning", "image_refs:warning"]));
    expect(res[1]!.issues.map((i) => i.field)).toEqual(["image_refs"]);
  });
});
