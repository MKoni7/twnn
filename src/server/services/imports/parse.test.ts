import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { LIMITS } from "@/contracts/inputs";
import { InputError } from "../common";
import { build500Csv, build500Xlsx, buildFormulaXlsx } from "../../../../tests/fixtures/imports/generate";
import { assertZipInflatesSanely, assertZipSane, detectFileType, parseImportFile } from "./parse";

const fixture = (name: string) => new Uint8Array(readFileSync(join(process.cwd(), "tests", "fixtures", "imports", name)));
const enc = (s: string) => new TextEncoder().encode(s);
const csv = (s: string) => parseImportFile(enc(s), "csv");

describe("CSV parsing", () => {
  it("parses the valid fixture with raw and canonical cells", async () => {
    const f = await parseImportFile(fixture("valid.csv"), "csv");
    expect(f.rows).toHaveLength(3);
    expect(f.rows[0]!.rowNumber).toBe(2);
    expect(f.rows[0]!.cells.product_name).toBe("Fixture Linen Tee");
    expect(f.rows[1]!.cells.cny_cost).toBe("1,052.50");
    expect(f.rows[0]!.raw.product_name).toBe("Fixture Linen Tee");
    expect(f.unknownHeaders).toEqual([]);
  });

  it("rejects a malformed (unterminated quote) CSV", async () => {
    await expect(parseImportFile(fixture("malformed.csv"), "csv")).rejects.toBeInstanceOf(InputError);
  });

  it("rejects missing required columns, empty files, binary data and bad encodings", async () => {
    await expect(csv("name,category\nA,B\n")).rejects.toThrow(/cny_cost/);
    await expect(csv("")).rejects.toThrow(/empty/i);
    await expect(csv("product_name,category,cny_cost\n")).rejects.toThrow(/no product rows/i);
    await expect(parseImportFile(new Uint8Array([0x70, 0x00, 0x71]), "csv")).rejects.toThrow(/binary/i);
    await expect(parseImportFile(new Uint8Array([0xff, 0xfe, 0xfd, 0x80]), "csv")).rejects.toThrow(/UTF-8/);
  });

  it("handles BOM, semicolon delimiters, header aliases and blank lines; row numbers follow records", async () => {
    const f = await csv("﻿Name;Category;Cost\n\nTee;Tops;10\n\nHat;Tops;5\n");
    expect(f.rows.map((r) => [r.rowNumber, r.cells.product_name])).toEqual([
      [3, "Tee"],
      [5, "Hat"],
    ]);
  });

  it("keeps formula-looking text as inert data", async () => {
    const f = await csv("product_name,category,cny_cost\n=cmd|' /C calc'!A0,Tops,10\n");
    expect(f.rows[0]!.cells.product_name).toBe("=cmd|' /C calc'!A0");
  });

  it("parses 500 rows and enforces the row cap", async () => {
    const f = await parseImportFile(enc(build500Csv()), "csv");
    expect(f.rows).toHaveLength(500);
    expect(f.rows[499]!.rowNumber).toBe(501);
    const big = "product_name,category,cny_cost\n" + Array.from({ length: LIMITS.importRowsMax + 1 }, (_, i) => `P${i},Tops,1`).join("\n");
    await expect(csv(big)).rejects.toThrow(/more than 5000/);
    const ok = "product_name,category,cny_cost\n" + Array.from({ length: LIMITS.importRowsMax }, (_, i) => `P${i},Tops,1`).join("\n");
    expect((await csv(ok)).rows).toHaveLength(LIMITS.importRowsMax);
  });

  it("enforces the byte cap", async () => {
    await expect(parseImportFile(new Uint8Array(LIMITS.importBytesMax + 1).fill(97), "csv")).rejects.toThrow(/10 MB/);
  });
});

describe("XLSX parsing", () => {
  it("parses a 500-row workbook equivalent to the CSV", async () => {
    const fromX = await parseImportFile(await build500Xlsx(), "xlsx");
    const fromC = await parseImportFile(enc(build500Csv()), "csv");
    expect(fromX.rows).toHaveLength(500);
    expect(fromX.rows.map((r) => r.cells.product_name)).toEqual(fromC.rows.map((r) => r.cells.product_name));
    expect(fromX.rows[6]!.cells.cny_cost).toBe(fromC.rows[6]!.cells.cny_cost);
  });

  it("uses cached formula results and never evaluates formulas", async () => {
    const f = await parseImportFile(await buildFormulaXlsx(), "xlsx");
    expect(f.rows.map((r) => r.cells.cny_cost)).toEqual(["130", "77"]); // 1+1 would be 2 if evaluated
    expect(f.notes).toEqual([]);
  });

  it("reads formulas without a cached result as empty and says so", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("S");
    ws.addRow(["product_name", "category", "cny_cost"]);
    ws.addRow(["Tee", "Tops", ""]);
    ws.getCell("C2").value = { formula: "1+1" } as ExcelJS.CellFormulaValue;
    const f = await parseImportFile(Buffer.from(await wb.xlsx.writeBuffer()), "xlsx");
    expect(f.rows[0]!.cells.cny_cost).toBe("");
    expect(f.notes[0]).toMatch(/no stored result/);
  });

  it("only reads the first sheet and rejects non-workbooks", async () => {
    const wb = new ExcelJS.Workbook();
    const a = wb.addWorksheet("A");
    a.addRow(["product_name", "category", "cny_cost"]);
    a.addRow(["First", "Tops", 1]);
    const b = wb.addWorksheet("B");
    b.addRow(["product_name", "category", "cny_cost"]);
    b.addRow(["Second", "Tops", 2]);
    const f = await parseImportFile(Buffer.from(await wb.xlsx.writeBuffer()), "xlsx");
    expect(f.rows.map((r) => r.cells.product_name)).toEqual(["First"]);
    await expect(parseImportFile(enc("PK\u0003\u0004 not really"), "xlsx")).rejects.toBeInstanceOf(InputError);
  });

  it("refuses archives that declare an absurd uncompressed size", () => {
    // Minimal zip: one central directory entry claiming 300 MB, plus the end record.
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt32LE(300 * 1024 * 1024, 24);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(0, 16); // central directory at offset 0
    expect(() => assertZipSane(Buffer.concat([cd, eocd]))).toThrow(/unreasonable/);
  });
});

/** One-entry zip whose central directory claims `declared` bytes regardless of what `payload` inflates to. */
function craftZip(payload: Buffer, method: 0 | 8, declared: number): Buffer {
  const name = Buffer.from("xl/sheet.xml");
  const lh = Buffer.alloc(30);
  lh.writeUInt32LE(0x04034b50, 0);
  lh.writeUInt16LE(method, 8);
  lh.writeUInt32LE(payload.length, 18);
  lh.writeUInt32LE(declared, 22);
  lh.writeUInt16LE(name.length, 26);
  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(method, 10);
  cd.writeUInt32LE(payload.length, 20);
  cd.writeUInt32LE(declared, 24);
  cd.writeUInt16LE(name.length, 28);
  cd.writeUInt32LE(0, 42);
  const body = Buffer.concat([lh, name, payload]);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length + name.length, 12);
  eocd.writeUInt32LE(body.length, 16);
  return Buffer.concat([body, cd, name, eocd]);
}

describe("zip bomb guard on actual inflated size", () => {
  const ZEROS = Buffer.alloc(3 * 1024 * 1024);

  it("passes the declared-size check but rejects an entry that inflates past the cap", async () => {
    const bomb = craftZip(deflateRawSync(ZEROS), 8, 100); // claims 100 bytes, inflates to 3 MiB
    expect(() => assertZipSane(bomb)).not.toThrow();
    await expect(assertZipInflatesSanely(bomb, 1024 * 1024)).rejects.toThrow(/unreasonable/);
  });

  it("caps the total across entries and accepts honest archives under the cap", async () => {
    const honest = craftZip(deflateRawSync(Buffer.alloc(1000)), 8, 1000);
    await expect(assertZipInflatesSanely(honest, 1024 * 1024)).resolves.toBeUndefined();
    await expect(assertZipInflatesSanely(honest, 999)).rejects.toThrow(/unreasonable/);
  });

  it("rejects stored entries over the cap, corrupt deflate data and unknown methods", async () => {
    await expect(assertZipInflatesSanely(craftZip(ZEROS, 0, 5), 1024 * 1024)).rejects.toThrow(/unreasonable/);
    await expect(assertZipInflatesSanely(craftZip(Buffer.from("not deflate data at all"), 8, 5))).rejects.toBeInstanceOf(InputError);
    const odd = craftZip(Buffer.from("x"), 0, 1);
    odd.writeUInt16LE(99, odd.length - 22 - 46 - "xl/sheet.xml".length + 10);
    await expect(assertZipInflatesSanely(odd)).rejects.toBeInstanceOf(InputError);
  });
});

describe("file type detection", () => {
  it("requires a matching extension and signature", () => {
    expect(detectFileType("a.csv", enc("x"))).toBe("csv");
    expect(detectFileType("A.XLSX", new Uint8Array([0x50, 0x4b, 3, 4]))).toBe("xlsx");
    expect(() => detectFileType("a.xlsx", enc("plain"))).toThrow(InputError);
    expect(() => detectFileType("a.csv", new Uint8Array([0x50, 0x4b, 3, 4]))).toThrow(InputError);
    expect(() => detectFileType("a.exe", enc("x"))).toThrow(InputError);
    expect(() => detectFileType("noext", enc("x"))).toThrow(InputError);
  });
});
