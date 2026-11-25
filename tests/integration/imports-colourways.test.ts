import "../support/load-env";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AdminSession } from "@/contracts/admin";
import { db, schema } from "@/db/client";
import * as q from "@/server/public/catalogue-core";
import { InputError } from "@/server/services/common";
import * as imp from "@/server/services/imports";
import { testSql, type TestSql } from "../support/db";

// D-D38: several Yupoo albums of one item become ONE product, one tier (own price, photos, source) per colourway.

let admin: AdminSession;
let sql: TestSql;
const batches: string[] = [];
const products: string[] = [];
const enc = (s: string) => new TextEncoder().encode(s);
const png = (c: string) => sharp({ create: { width: 800, height: 1000, channels: 3, background: c } }).png().toBuffer();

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
  if (products.length) await sql`delete from products where id = any(${products})`;
  await sql.end();
});

describe("colourway products (D-D38)", () => {
  it("groups albums into one product, prices each colour, ties photos to it, and serves colour swatches", async () => {
    const tag = randomUUID().slice(0, 6);
    const store = `cw${tag}`;
    const csv = [
      "product_name,category,subcategory,cny_cost,weight_g,size_options,private_source_url,image_refs",
      `J1 ${tag} DM7866-061,Tops,,460,1300,40|41,https://${store}.x.yupoo.com/albums/111111111,${tag}-a1.png|${tag}-a2.png`,
      `J1 ${tag} DM7866-104,Tops,,360,,41|42,https://${store}.x.yupoo.com/albums/222222222,${tag}-b1.png`,
      `J1 ${tag} DM7866-140,Tops,,360,,42,https://${store}.x.yupoo.com/albums/333333333,${tag}-c1.png`,
    ].join("\r\n");
    const { batchId } = await imp.createImportBatch(admin, { fileName: `cw-${tag}.csv`, bytes: enc(csv + "\r\n") });
    batches.push(batchId);
    for (const [name, colour] of [[`${tag}-a1.png`, "#111"], [`${tag}-a2.png`, "#222"], [`${tag}-b1.png`, "#eee"], [`${tag}-c1.png`, "#c33"]] as const) {
      await imp.storeImportImage(admin, { batchId, fileName: name, bytes: await png(colour) });
    }
    await imp.revalidateBatch(admin, { batchId });

    await expect(imp.groupColourways(admin, { batchId, rowNumbers: [2], name: "X Sneaker" })).rejects.toBeInstanceOf(InputError);
    const res = await imp.groupColourways(admin, { batchId, name: `Sneaker ${tag}` });
    expect(res.rows).toBe(3);

    const rows = await rowsOf(batchId);
    expect(rows.map((r) => r.normalized.quality_tier)).toEqual(["DM7866-061", "DM7866-104", "DM7866-140"]);
    for (const r of rows) {
      expect(r.normalized).toMatchObject({ product_name: `Sneaker ${tag}`, option_axis: "colour", weight_g: "1300" });
      // No duplicate-tier error, and the Yupoo store is the supplier (D-D37) without a warning.
      expect(r.status).toBe("valid");
    }

    // Two colours with the same name are an error until one is renamed.
    const [r2, r3] = [rows[1]!, rows[2]!];
    const id3 = (await sql<{ id: string }[]>`select id from import_rows where batch_id = ${batchId} and row_number = ${r3.row_number}`)[0]!.id;
    const id2 = (await sql<{ id: string }[]>`select id from import_rows where batch_id = ${batchId} and row_number = ${r2.row_number}`)[0]!.id;
    await imp.editRow(admin, { rowId: id2, normalized: { quality_tier: "White / Black" } });
    const dup = await imp.editRow(admin, { rowId: id3, normalized: { quality_tier: "White / Black" } });
    expect(dup.status).toBe("error");
    expect(dup.issues.map((i) => i.message).join(" ")).toMatch(/Same colour name as row/);
    await imp.editRow(admin, { rowId: id3, normalized: { quality_tier: "Red / White" } });

    await imp.setAllValidSelected(admin, { batchId, selected: true });
    const s = await imp.publishChunk(admin, { batchId, limit: 50, status: "active", updateExisting: false });
    expect(s).toMatchObject({ created: 1, failed: 0, done: true });

    const [p] = await db.select().from(schema.products).where(eq(schema.products.name, `Sneaker ${tag}`));
    products.push(p!.id);
    expect(p!.optionAxis).toBe("colour");
    const tiers = await sql<{ id: string; display_name: string; price: number }[]>`
      select id, display_name, current_price_cents::int as price from product_quality_tiers where product_id = ${p!.id} order by sort_order`;
    expect(tiers.map((t) => t.display_name)).toEqual(["DM7866-061", "White / Black", "Red / White"]);
    expect(tiers[0]!.price).toBeGreaterThan(tiers[1]!.price);
    expect(tiers[1]!.price).toBe(tiers[2]!.price);
    const imgs = await sql<{ tier_id: string | null }[]>`select tier_id from product_images where product_id = ${p!.id} order by sort_order`;
    expect(imgs.map((i) => i.tier_id)).toEqual([tiers[0]!.id, tiers[0]!.id, tiers[1]!.id, tiers[2]!.id]);
    const variants = await sql<{ size: string; colour: string | null }[]>`select size, colour from product_variants where product_id = ${p!.id} order by sort_order`;
    expect(variants.map((v) => v.size)).toEqual(["40", "41", "42"]);
    expect(variants.every((v) => v.colour === null)).toBe(true);
    const sources = await sql<{ source_url: string; supplier: string }[]>`
      select s.source_url, sp.name as supplier from product_sources s join product_quality_tiers t on t.id = s.tier_id join suppliers sp on sp.id = s.supplier_id
      where t.product_id = ${p!.id} order by t.sort_order`;
    expect(sources.map((x) => x.source_url)).toEqual([111111111, 222222222, 333333333].map((n) => `https://${store}.x.yupoo.com/albums/${n}`));
    expect(new Set(sources.map((x) => x.supplier))).toEqual(new Set([store]));

    // Public payload: colour axis, every colourway priced, photos tied to tiers.
    const pub = await q.getProductBySlug(p!.slug);
    expect(pub).not.toBeNull();
    expect(pub!.optionAxis).toBe("colour");
    expect(pub!.tiers).toHaveLength(3);
    expect(pub!.images.filter((i) => i.tierId === pub!.tiers[1]!.id)).toHaveLength(1);
    expect(JSON.stringify(pub)).not.toMatch(new RegExp(`${store}|yupoo|cost`, "i"));
  });
});
