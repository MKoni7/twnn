import "../support/load-env";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AdminSession } from "@/contracts/admin";
import { db, schema } from "@/db/client";
import { InputError } from "@/server/services/common";
import * as imp from "@/server/services/imports";
import { testSql, type TestSql } from "../support/db";

// D-D35 quick-fill: one composed name and/or size preset over a list of rows, without merging the rows.

let admin: AdminSession;
let sql: TestSql;
const batches: string[] = [];
const enc = (s: string) => new TextEncoder().encode(s);

type Row = { row_number: number; status: string; normalized: Record<string, string>; issues: { field: string; message: string }[] };
const rowsOf = (batchId: string) =>
  sql<Row[]>`select row_number, status, normalized, issues from import_rows where batch_id = ${batchId} order by row_number`;

beforeAll(async () => {
  sql = testSql();
  const [row] = await db.select().from(schema.admins).where(eq(schema.admins.active, true)).limit(1);
  admin = { adminId: row!.id, authUserId: row!.authUserId, email: row!.email, displayName: row!.displayName };
});

afterAll(async () => {
  if (batches.length) await sql`delete from import_batches where id = any(${batches})`;
  await sql.end();
});

async function batch(): Promise<string> {
  const tag = randomUUID().slice(0, 6);
  const csv = [
    "product_name,category,cny_cost,platform,private_source_url",
    `QF${tag}-A,Tops,120,Yupoo,https://shop.x.yupoo.com/albums/111111111`,
    `QF${tag}-B,Tops,130,Yupoo,https://shop.x.yupoo.com/albums/222222222`,
    `QF${tag}-C,Tops,140,Yupoo,https://shop.x.yupoo.com/albums/333333333`,
  ].join("\r\n");
  const { batchId } = await imp.createImportBatch(admin, { fileName: `qf-${tag}.csv`, bytes: enc(csv + "\r\n") });
  batches.push(batchId);
  return batchId;
}

describe("import quick-fill", () => {
  it("names several rows the same without merging them, and fills sizes", async () => {
    const batchId = await batch();
    const before = await rowsOf(batchId);
    const [r2, r3, r4] = before.map((r) => r.row_number);

    const res = await imp.quickFill(admin, { batchId, rowNumbers: [r2!, r3!], fit: "Oversized", type: "Hoodie", sizePreset: "s-xl" });
    expect(res.rows).toBe(2);

    const after = await rowsOf(batchId);
    const [a, b, c] = after;
    expect(a!.normalized).toMatchObject({ product_name: "Oversized Hoodie", product_key: "oversized-hoodie-11111", size_options: "S|M|L|XL", weight_g: "700", category: "Tops" });
    expect(a!.normalized.source_title).toBe(before[0]!.normalized.product_name);
    expect(b!.normalized).toMatchObject({ product_name: "Oversized Hoodie", product_key: "oversized-hoodie-22222" });
    // Same name, separate products: no duplicate-row error.
    for (const r of [a!, b!]) expect(r.issues.map((i) => i.message).join(" ")).not.toMatch(/Duplicate/);
    expect(c!.row_number).toBe(r4);
    expect(c!.normalized.product_name).toBe(before[2]!.normalized.product_name);
    expect(c!.normalized.size_options).toBeUndefined();
  });

  it("only fills empty sizes unless asked to replace them", async () => {
    const batchId = await batch();
    const [first] = await rowsOf(batchId);
    const n = first!.row_number;
    await imp.quickFill(admin, { batchId, rowNumbers: [n], sizePreset: "one" });
    await imp.quickFill(admin, { batchId, rowNumbers: [n], sizePreset: "s-xl" });
    expect((await rowsOf(batchId))[0]!.normalized.size_options).toBe("One Size");
    await imp.quickFill(admin, { batchId, rowNumbers: [n], sizePreset: "s-xl", overwriteSizes: true });
    expect((await rowsOf(batchId))[0]!.normalized.size_options).toBe("S|M|L|XL");
  });

  it("rejects empty or unknown requests", async () => {
    const batchId = await batch();
    await expect(imp.quickFill(admin, { batchId, rowNumbers: [2] })).rejects.toBeInstanceOf(InputError);
    await expect(imp.quickFill(admin, { batchId, rowNumbers: [2], fit: "Oversized" })).rejects.toBeInstanceOf(InputError);
    await expect(imp.quickFill(admin, { batchId, rowNumbers: [2], sizePreset: "nope" })).rejects.toBeInstanceOf(InputError);
    await expect(imp.quickFill(admin, { batchId, rowNumbers: [9999], type: "Hoodie" })).rejects.toBeInstanceOf(InputError);
  });

  it("AI suggestions skip a batch with no uploaded photos without calling the API", async () => {
    const batchId = await batch();
    expect(await imp.suggestChunk(admin, { batchId })).toEqual({ suggested: 0, failed: 0, completed: 0, remaining: 0, done: true });
  });
});
