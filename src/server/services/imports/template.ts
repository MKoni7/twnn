import "server-only";
import ExcelJS from "exceljs";
import Papa from "papaparse";
import { COLUMNS } from "./normalize";

// Downloadable import template (docs/IMPORTS.md: CSV + XLSX with the documented headers), generated on the fly.
// The sample rows are synthetic, unbranded and lawful.

const SAMPLE: Record<(typeof COLUMNS)[number], string[]> = {
  product_name: ["Linen Camp Shirt", "Linen Camp Shirt", "Canvas Tote Bag"],
  category: ["Clothing", "Clothing", "Bags"],
  subcategory: ["Shirts", "Shirts", ""],
  audience: ["men", "men", "unisex"],
  brand: ["", "", ""],
  description: ["Relaxed short-sleeve shirt in breathable linen.", "", "Sturdy everyday tote."],
  quality_tier: ["Standard", "Premium", ""],
  product_key: ["linen-camp-shirt", "linen-camp-shirt", ""],
  cny_cost: ["¥68.00", "¥105.00", "42"],
  china_domestic_shipping: ["8", "8", "6"],
  public_selling_price: ["", "", ""],
  comparable_retail: ["79", "119", "49"],
  value_tier: ["standard", "strong_value", "basic"],
  size_options: ["S|M|L|XL", "S|M|L|XL", ""],
  colour_options: ["Sand|Olive", "Sand|Olive", "Natural"],
  supplier: ["Example Supplier", "Example Supplier", "Example Supplier"],
  platform: ["taobao", "taobao", "1688"],
  private_source_url: ["", "", ""],
  weight_g: ["320", "340", "400"],
  bulk_class: ["normal", "normal", "normal"],
  verified: ["", "yes", ""],
  availability: ["available", "available", "available"],
  image_refs: ["linen-camp-shirt-1.jpg", "https://example.com/images/shirt.jpg", ""],
};

const sampleRows = () => SAMPLE.product_name.map((_, i) => COLUMNS.map((c) => SAMPLE[c][i] ?? ""));

export function buildCsvTemplate(): string {
  return Papa.unparse({ fields: [...COLUMNS], data: sampleRows() });
}

export async function buildXlsxTemplate(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Products");
  ws.addRow([...COLUMNS]).font = { bold: true };
  for (const r of sampleRows()) ws.addRow(r);
  ws.columns.forEach((c) => (c.width = 20));
  return Buffer.from(await wb.xlsx.writeBuffer());
}
