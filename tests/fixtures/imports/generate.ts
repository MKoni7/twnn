import ExcelJS from "exceljs";
import Papa from "papaparse";

// Synthetic, unbranded, lawful import fixtures. Deterministic: row i always produces the same cells, so tests can
// assert exact per-row issues. Also runnable: `pnpm tsx tests/fixtures/imports/generate.ts out.csv` writes the CSV.

export const HEADERS = [
  "product_name",
  "category",
  "subcategory",
  "audience",
  "brand",
  "quality_tier",
  "product_key",
  "cny_cost",
  "china_domestic_shipping",
  "public_selling_price",
  "comparable_retail",
  "value_tier",
  "size_options",
  "colour_options",
  "supplier",
  "weight_g",
] as const;

export const SEED_SUPPLIER = "Seed Supplier A (synthetic)";

/** Expected outcome of `build500Rows` against the seeded catalogue (categories Tops/T-shirts, Accessories/Belts). */
export const EXPECTED_500 = {
  total: 500,
  valid: 400,
  warning: 30,
  error: 70,
  /** Row numbers in the file (header is row 1, so data row i is file row i + 1). */
  unknownCategory: range(401, 420),
  badCost: range(421, 440),
  brand: range(441, 460),
  duplicates: range(461, 470),
  unknownAudience: range(471, 480),
  noWeight: range(481, 490),
  unknownSupplier: range(491, 500),
};

function range(a: number, b: number): number[] {
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}

type Cells = Record<(typeof HEADERS)[number], string>;

function row(i: number, prefix: string): Cells {
  const cost = 20 + (i % 50);
  const base: Cells = {
    product_name: `${prefix} Tee ${i}`,
    category: "Tops",
    subcategory: "T-shirts",
    audience: ["men", "women", "unisex"][i % 3]!,
    brand: "",
    quality_tier: "",
    product_key: "",
    cny_cost: i % 7 === 0 ? `¥${cost}.00` : String(cost),
    china_domestic_shipping: String(3 + (i % 5)),
    public_selling_price: "",
    comparable_retail: String(40 + (i % 30)),
    value_tier: "standard",
    size_options: "S|M|L",
    colour_options: "Black|White",
    supplier: SEED_SUPPLIER,
    weight_g: i % 4 === 0 ? "250g" : "250",
  };
  if (i >= 401 && i <= 420) {
    base.category = "Zzz Unknown";
    base.subcategory = "";
  } else if (i >= 421 && i <= 440) base.cny_cost = "abc";
  else if (i >= 441 && i <= 460) base.brand = "Plainbrand";
  else if (i >= 461 && i <= 470) {
    base.product_name = `${prefix} Tee ${i - 460}`; // duplicate of rows 1..10 (same key, same default tier)
    base.audience = "unisex";
  } else if (i >= 471 && i <= 480) base.audience = "kids";
  else if (i >= 481 && i <= 490) {
    base.category = "Accessories";
    base.subcategory = "Belts"; // no category default weight
    base.weight_g = "";
  } else if (i >= 491 && i <= 500) base.supplier = "Mystery Supplier";
  return base;
}

export function build500Rows(prefix = "Fixture"): string[][] {
  return Array.from({ length: 500 }, (_, k) => {
    const cells = row(k + 1, prefix);
    return HEADERS.map((h) => cells[h]);
  });
}

export function build500Csv(prefix = "Fixture"): string {
  return Papa.unparse({ fields: [...HEADERS], data: build500Rows(prefix) });
}

export async function build500Xlsx(prefix = "Fixture"): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Products");
  ws.addRow([...HEADERS]);
  for (const r of build500Rows(prefix)) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** A workbook whose cost cell is a FORMULA with a stored result of 130: the importer must use 130, never evaluate. */
export async function buildFormulaXlsx(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Products");
  ws.addRow(["product_name", "category", "subcategory", "cny_cost", "supplier", "weight_g"]);
  ws.addRow(["Fixture Formula Tee", "Tops", "T-shirts", "", SEED_SUPPLIER, 250]);
  ws.getCell("D2").value = { formula: "100+30+0", result: 130 };
  // A second formula with a deliberately different cached value proves the cache wins over evaluation.
  ws.addRow(["Fixture Formula Tee B", "Tops", "T-shirts", "", SEED_SUPPLIER, 250]);
  ws.getCell("D3").value = { formula: "1+1", result: 77 };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

if (process.argv[1]?.endsWith("generate.ts") && process.argv[2]) {
  const out = process.argv[2];
  void import("node:fs").then(({ writeFileSync }) => writeFileSync(out, build500Csv()));
}
