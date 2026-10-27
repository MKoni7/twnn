import "server-only";
import { createInflateRaw } from "node:zlib";
import ExcelJS from "exceljs";
import Papa from "papaparse";
import type { ImportFileType } from "@/contracts/enums";
import { LIMITS } from "@/contracts/inputs";
import { InputError } from "../common";
import { CELL_MAX, type Column, mapHeaders } from "./normalize";

// File parsing (docs/IMPORTS.md, SECURITY §6): CSV via papaparse, XLSX via exceljs reading CACHED values only
// (a formula cell contributes its stored result; nothing is ever evaluated). Structural problems throw an
// InputError (the file is rejected); per-row problems are left to validate.ts.

export type ParsedRow = {
  /** 1-based record number in the file (the header is row 1, the first data row is row 2). */
  rowNumber: number;
  /** Header label -> cell text exactly as found (capped), for the audit trail of what was uploaded. */
  raw: Record<string, string>;
  /** Cells mapped to canonical columns. */
  cells: Partial<Record<Column, string>>;
};

export type ParsedFile = {
  rows: ParsedRow[];
  unknownHeaders: string[];
  duplicateHeaders: string[];
  /** Non-fatal notes shown after upload (e.g. formula cells with no cached value). */
  notes: string[];
};

const MAX_COLUMNS = 80;
const MAX_ZIP_ENTRIES = 2000;
const MAX_ZIP_UNCOMPRESSED = 200 * 1024 * 1024;

/** Decides the type from the extension and verifies the content really is that type (never trusts the MIME type). */
export function detectFileType(fileName: string, bytes: Uint8Array): ImportFileType {
  const ext = /\.([a-z0-9]+)$/i.exec(fileName.trim())?.[1]?.toLowerCase();
  if (ext !== "csv" && ext !== "xlsx") throw new InputError("Upload a .csv or .xlsx file.");
  const zip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  if (ext === "xlsx" && !zip) throw new InputError("That file is not a valid .xlsx workbook.");
  if (ext === "csv" && zip) throw new InputError("That file looks like a workbook, not a CSV. Rename it to .xlsx.");
  return ext;
}

export async function parseImportFile(bytes: Uint8Array, type: ImportFileType): Promise<ParsedFile> {
  if (bytes.length === 0) throw new InputError("The file is empty.");
  if (bytes.length > LIMITS.importBytesMax) throw new InputError("The file must be 10 MB or smaller.");
  const grid = type === "csv" ? parseCsvGrid(bytes) : await parseXlsxGrid(bytes);
  return gridToRows(grid.cells, grid.notes);
}

type Grid = { cells: string[][]; notes: string[] };

// ── CSV ──────────────────────────────────────────────────────────────────────

function parseCsvGrid(bytes: Uint8Array): Grid {
  if (bytes.includes(0)) throw new InputError("That file contains binary data and is not a CSV.");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new InputError("The CSV is not valid UTF-8. In Excel choose Save As > CSV UTF-8.");
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const result = Papa.parse<string[]>(text, { delimitersToGuess: [",", "\t", ";"], skipEmptyLines: false });
  const quoteError = result.errors.find((e) => e.type === "Quotes");
  if (quoteError) {
    throw new InputError(`The CSV is malformed (${quoteError.message.toLowerCase()}${quoteError.row !== undefined ? ` near record ${quoteError.row + 1}` : ""}).`);
  }
  return { cells: result.data.map((r) => r.map((c) => String(c ?? ""))), notes: [] };
}

// ── XLSX ─────────────────────────────────────────────────────────────────────

type ZipEntry = { method: number; compressedSize: number; declaredSize: number; localOffset: number };

/** Reads the zip central directory (entry count capped). */
function readZipEntries(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new InputError("That file is not a valid .xlsx workbook.");
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  if (count > MAX_ZIP_ENTRIES) throw new InputError("The workbook contains too many parts.");
  const entries: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) throw new InputError("That file is not a valid .xlsx workbook.");
    entries.push({
      method: view.getUint16(offset + 10, true),
      compressedSize: view.getUint32(offset + 20, true),
      declaredSize: view.getUint32(offset + 24, true),
      localOffset: view.getUint32(offset + 42, true),
    });
    offset += 46 + view.getUint16(offset + 28, true) + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
  }
  return entries;
}

const ZIP_TOO_BIG = "The workbook expands to an unreasonable size.";

/** First, cheap pass: refuses archives whose DECLARED sizes are absurd. Declared sizes can lie; see assertZipInflatesSanely. */
export function assertZipSane(bytes: Uint8Array): void {
  let total = 0;
  for (const e of readZipEntries(bytes)) {
    total += e.declaredSize;
    if (total > MAX_ZIP_UNCOMPRESSED) throw new InputError(ZIP_TOO_BIG);
  }
}

/** Inflates `data` and discards the output, throwing as soon as more than `limit` bytes come out. Returns the byte count. */
async function countInflated(data: Uint8Array, limit: number): Promise<number> {
  const inflater = createInflateRaw();
  let n = 0;
  const drained = (async () => {
    for await (const chunk of inflater) {
      n += (chunk as Buffer).length;
      if (n > limit) {
        inflater.destroy();
        throw new InputError(ZIP_TOO_BIG);
      }
    }
  })();
  inflater.end(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
  try {
    await drained;
  } catch (e) {
    if (e instanceof InputError) throw e;
    throw new InputError("The workbook could not be read. Re-save it as .xlsx and try again.");
  }
  return n;
}

/**
 * Second pass (zip-bomb guard): caps the ACTUAL inflated bytes whatever the headers claim. Each entry is
 * inflated (output discarded) from the byte range the central directory gives, which is exactly what the
 * workbook reader will consume later, and the archive as a whole may not exceed MAX_ZIP_UNCOMPRESSED.
 */
export async function assertZipInflatesSanely(bytes: Uint8Array, limit = MAX_ZIP_UNCOMPRESSED): Promise<void> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let total = 0;
  for (const e of readZipEntries(bytes)) {
    if (e.localOffset + 30 > bytes.length || view.getUint32(e.localOffset, true) !== 0x04034b50) throw new InputError("That file is not a valid .xlsx workbook.");
    const start = e.localOffset + 30 + view.getUint16(e.localOffset + 26, true) + view.getUint16(e.localOffset + 28, true);
    const data = bytes.subarray(start, Math.min(bytes.length, start + e.compressedSize));
    if (e.method === 0) total += data.length;
    else if (e.method === 8) total += await countInflated(data, limit - total);
    else throw new InputError("That file is not a valid .xlsx workbook.");
    if (total > limit) throw new InputError(ZIP_TOO_BIG);
  }
}

type CellValue = ExcelJS.CellValue;

function cellText(value: CellValue, onMissingCache: () => void): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString().slice(0, 10);
  const obj = value as unknown as Record<string, unknown>;
  if ("formula" in obj || "sharedFormula" in obj) {
    // Cached result only. The formula text is never read, let alone evaluated.
    if (obj.result === undefined || obj.result === null) {
      onMissingCache();
      return "";
    }
    return cellText(obj.result as CellValue, onMissingCache);
  }
  if (Array.isArray(obj.richText)) return (obj.richText as { text?: string }[]).map((r) => r.text ?? "").join("");
  if (typeof obj.text === "string") return obj.text; // hyperlink / rich cell
  if ("error" in obj) return "";
  return "";
}

async function parseXlsxGrid(bytes: Uint8Array): Promise<Grid> {
  assertZipSane(bytes);
  await assertZipInflatesSanely(bytes);
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) as unknown as ExcelJS.Buffer);
  } catch {
    throw new InputError("The workbook could not be read. Re-save it as .xlsx and try again.");
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new InputError("The workbook has no sheets.");
  if (sheet.rowCount > LIMITS.importRowsMax + 1000) throw new InputError(`The sheet has more than ${LIMITS.importRowsMax} rows.`);
  if (sheet.columnCount > MAX_COLUMNS) throw new InputError("The sheet has too many columns.");

  let missingCache = 0;
  const cells: string[][] = [];
  const width = sheet.columnCount;
  for (let r = 1; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const out: string[] = [];
    for (let c = 1; c <= width; c++) out.push(cellText(row.getCell(c).value, () => missingCache++));
    cells.push(out);
  }
  const notes = missingCache ? [`${missingCache} formula cell(s) had no stored result and were read as empty. Open the file in Excel, save it and upload again.`] : [];
  return { cells, notes };
}

// ── Shared ───────────────────────────────────────────────────────────────────

function gridToRows(grid: string[][], notes: string[]): ParsedFile {
  const headerIdx = grid.findIndex((r) => r.some((c) => c.trim() !== ""));
  if (headerIdx < 0) throw new InputError("The file has no header row.");
  const headers = grid[headerIdx]!;
  if (headers.length > MAX_COLUMNS) throw new InputError("The file has too many columns.");
  const map = mapHeaders(headers);
  if (map.missingRequired.length) {
    throw new InputError(`Missing required column(s): ${map.missingRequired.join(", ")}. Download the template for the expected headers.`);
  }

  const labels = headers.map((h, i) => h.trim().slice(0, 60) || `column_${i + 1}`);
  const rows: ParsedRow[] = [];
  for (let i = headerIdx + 1; i < grid.length; i++) {
    const line = grid[i]!;
    if (line.every((c) => c.trim() === "")) continue;
    if (rows.length >= LIMITS.importRowsMax) throw new InputError(`The file has more than ${LIMITS.importRowsMax} rows.`);
    const raw: Record<string, string> = {};
    const cells: Partial<Record<Column, string>> = {};
    line.forEach((value, col) => {
      const text = value.slice(0, CELL_MAX);
      if (col < labels.length) {
        let key = labels[col]!;
        while (key in raw) key += "_";
        raw[key] = text;
      }
      const canonical = map.byIndex.get(col);
      if (canonical) cells[canonical] = text;
    });
    rows.push({ rowNumber: i - headerIdx + 1, raw, cells });
  }
  if (rows.length === 0) throw new InputError("The file has a header but no product rows.");
  return { rows, unknownHeaders: map.unknown, duplicateHeaders: map.duplicates, notes };
}
