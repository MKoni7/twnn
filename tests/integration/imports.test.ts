import "../support/load-env";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AdminSession } from "@/contracts/admin";
import { fen } from "@/contracts/money";
import { DomainError } from "@/contracts/results";
import { db, schema } from "@/db/client";
import { recommendedPrice } from "@/domain";
import * as q from "@/server/public/catalogue-core";
import { InputError } from "@/server/services/common";
import * as imp from "@/server/services/imports";
import { fetchAndStoreImage } from "@/server/services/imports/images";
import { SsrfError } from "@/server/services/imports/ssrf";
import { loadSettingsVersion } from "@/server/services/pricing";
import { build500Csv, build500Xlsx, EXPECTED_500, SEED_SUPPLIER } from "../fixtures/imports/generate";
import { testSql, type TestSql } from "../support/db";

let admin: AdminSession;
let sql: TestSql;
const batches: string[] = [];
const P = `Zzimp${randomUUID().slice(0, 6)}`;
const slugPrefix = P.toLowerCase();
const enc = (s: string) => new TextEncoder().encode(s);
const png = (c: string) => sharp({ create: { width: 800, height: 1000, channels: 3, background: c } }).png().toBuffer();

async function code<T>(p: Promise<T>): Promise<string> {
  try {
    await p;
    return "OK";
  } catch (e) {
    if (e instanceof DomainError) return e.code;
    if (e instanceof InputError) return "VALIDATION";
    throw e;
  }
}

async function rowsOf(batchId: string) {
  return sql<{ id: string; row_number: number; status: string; selected: boolean; issues: { field: string; severity: string; message: string }[]; product_id: string | null }[]>`
    select id, row_number, status, selected, issues, product_id from import_rows where batch_id = ${batchId} order by row_number`;
}
const summarize = (rows: { status: string }[]) => ({
  valid: rows.filter((r) => r.status === "valid").length,
  warning: rows.filter((r) => r.status === "warning").length,
  error: rows.filter((r) => r.status === "error").length,
});

beforeAll(async () => {
  sql = testSql();
  const [row] = await db.select().from(schema.admins).where(eq(schema.admins.active, true)).limit(1);
  admin = { adminId: row!.id, authUserId: row!.authUserId, email: row!.email, displayName: row!.displayName };
});

afterAll(async () => {
  // import_rows.product_id has no cascade: drop batches first, then the products they created.
  if (batches.length) await sql`delete from import_batches where id = any(${batches})`;
  await sql`delete from products where slug like ${slugPrefix + "%"}`;
  await sql`delete from suppliers where name in ('Mystery Supplier', 'Unassigned (import)') and not exists (select 1 from product_sources s where s.supplier_id = suppliers.id)`;
  await sql.end();
});

describe("500-row files (M5 AC1)", () => {
  let csvBatch: string;
  let xlsxBatch: string;

  it("parses a 500-row CSV with the expected per-row issues", async () => {
    const res = await imp.createImportBatch(admin, { fileName: "fixture-500.csv", bytes: enc(build500Csv(P)) });
    csvBatch = res.batchId;
    batches.push(csvBatch);
    expect(res.rowCount).toBe(500);
    expect(res.counts).toEqual({ valid: EXPECTED_500.valid, warning: EXPECTED_500.warning, error: EXPECTED_500.error });
    const rows = await rowsOf(csvBatch);
    expect(rows).toHaveLength(500);
    const at = (i: number) => rows.find((r) => r.row_number === i + 1)!;
    expect(at(1).issues).toEqual([]);
    expect(at(EXPECTED_500.unknownCategory[0]!).issues.map((x) => x.field)).toEqual(["category"]);
    expect(at(EXPECTED_500.badCost[0]!).issues.map((x) => x.field)).toEqual(["cny_cost"]);
    expect(at(EXPECTED_500.brand[0]!).status).toBe("warning");
    expect(at(EXPECTED_500.duplicates[0]!).issues.map((x) => x.field)).toContain("quality_tier");
    expect(at(EXPECTED_500.noWeight[0]!).issues.map((x) => x.field)).toEqual(["weight_g"]);
    expect(at(EXPECTED_500.unknownSupplier[0]!).issues.map((x) => x.field)).toEqual(["supplier"]);
    // The raw file is in the PRIVATE bucket, never the public one.
    const [b] = await sql<{ file_key: string; status: string }[]>`select file_key, status from import_batches where id = ${csvBatch}`;
    expect(b!.file_key).toMatch(/^imports\/[0-9a-f-]+\.csv$/);
    expect(b!.status).toBe("review");
  });

  it("parses the equivalent 500-row XLSX identically", async () => {
    const res = await imp.createImportBatch(admin, { fileName: "fixture-500.xlsx", bytes: await build500Xlsx(`${P}x`) });
    xlsxBatch = res.batchId;
    batches.push(xlsxBatch);
    expect(res.counts).toEqual({ valid: EXPECTED_500.valid, warning: EXPECTED_500.warning, error: EXPECTED_500.error });
    const a = await rowsOf(csvBatch);
    const b = await rowsOf(xlsxBatch);
    expect(b.map((r) => [r.row_number, r.status, r.issues.map((i) => i.field + ":" + i.severity)])).toEqual(
      a.map((r) => [r.row_number, r.status, r.issues.map((i) => i.field + ":" + i.severity)]),
    );
  });

  it("rejects hostile or broken files and writes nothing", async () => {
    const before = (await sql`select count(*)::int as n from import_batches`)[0]!.n;
    expect(await code(imp.createImportBatch(admin, { fileName: "bad.csv", bytes: enc('product_name,category,cny_cost\n"Broken,Tops,1\n') }))).toBe("VALIDATION");
    expect(await code(imp.createImportBatch(admin, { fileName: "bad.xlsx", bytes: enc("not a workbook") }))).toBe("VALIDATION");
    expect(await code(imp.createImportBatch(admin, { fileName: "bad.exe", bytes: enc("x") }))).toBe("VALIDATION");
    expect((await sql`select count(*)::int as n from import_batches`)[0]!.n).toBe(before);
  });

  it("edit, map, select and publish in chunks of 50", async () => {
    const tote = (await db.select().from(schema.categories).where(eq(schema.categories.slug, "tote-bags")))[0]!;
    const supplierSource = await imp.getBatch(csvBatch);
    expect(supplierSource!.unresolved.category).toEqual([{ category: "Zzz Unknown", subcategory: "", rows: 20 }]);
    expect(supplierSource!.unresolved.supplier).toEqual([{ name: "Mystery Supplier", rows: 10 }]);

    // Map an unknown category and flag an unknown supplier for creation.
    expect((await imp.mapValue(admin, { batchId: csvBatch, field: "category", from: "Zzz Unknown", fromSub: "", categoryId: tote.id })).rows).toBe(20);
    expect((await imp.mapValue(admin, { batchId: csvBatch, field: "supplier", from: "Mystery Supplier", to: "create" })).rows).toBe(10);
    // Inline fix of one bad cost re-validates the row.
    const bad = (await rowsOf(csvBatch)).find((r) => r.row_number === EXPECTED_500.badCost[0]! + 1)!;
    const edited = await imp.editRow(admin, { rowId: bad.id, normalized: { cny_cost: "¥30" } });
    expect(edited.status).toBe("valid");
    expect(await code(imp.editRow(admin, { rowId: bad.id, normalized: { is_admin: "1" } }))).toBe("VALIDATION");

    const rows = await rowsOf(csvBatch);
    expect(summarize(rows)).toEqual({ valid: 421, warning: 40, error: 39 });

    // Only valid/warning rows are selectable.
    const errRow = rows.find((r) => r.status === "error")!;
    expect((await imp.setRowsSelected(admin, { batchId: csvBatch, rowIds: [errRow.id], selected: true })).changed).toBe(0);
    const first120 = rows.filter((r) => r.row_number >= 2 && r.row_number <= 121).map((r) => r.id);
    expect((await imp.setRowsSelected(admin, { batchId: csvBatch, rowIds: first120, selected: true })).changed).toBe(120);

    // Publish loop, exactly as the UI does it.
    const totals = { created: 0, updated: 0, skipped: 0, failed: 0, draftedInstead: 0 };
    let calls = 0;
    for (;;) {
      const s = await imp.publishChunk(admin, { batchId: csvBatch, limit: 50, status: "active", updateExisting: false });
      calls++;
      totals.created += s.created;
      totals.updated += s.updated;
      totals.skipped += s.skipped;
      totals.failed += s.failed;
      totals.draftedInstead += s.draftedInstead;
      if (s.done) break;
      expect(calls).toBeLessThan(10);
    }
    expect(calls).toBe(3);
    expect(totals).toEqual({ created: 120, updated: 0, skipped: 0, failed: 0, draftedInstead: 120 }); // no images -> every product drafted
    const [count] = await sql<{ n: number }[]>`select count(*)::int as n from products where slug like ${slugPrefix + "-tee-%"}`;
    expect(count!.n).toBe(120);
    const after = await rowsOf(csvBatch);
    expect(after.filter((r) => r.status === "published")).toHaveLength(120);
    expect(after.filter((r) => r.status === "published").every((r) => r.product_id && !r.selected)).toBe(true);
    expect(after.find((r) => r.status === "published")!.issues.some((i) => i.message.startsWith("Saved as draft"))).toBe(true);
    const [b] = await sql<{ status: string }[]>`select status from import_batches where id = ${csvBatch}`;
    expect(b!.status).toBe("review"); // unpublished rows remain
    const [aud] = await sql<{ n: number }[]>`select count(*)::int as n from audit_logs where action = 'import.product_create' and (after->>'batchId') = ${csvBatch}`;
    expect(aud!.n).toBe(120);
  });
});

describe("publishing rules, images and update-existing", () => {
  let batchId: string;
  const active = `${P} Active Tee`;
  const csv = (extra: Record<string, string> = {}) => {
    const head = "product_name,category,subcategory,quality_tier,cny_cost,china_domestic_shipping,public_selling_price,size_options,colour_options,supplier,weight_g,brand,image_refs";
    const rows = [
      `${active},Tops,T-shirts,,${extra.activeCost ?? "50"},5,,S|M,Black|White,${SEED_SUPPLIER},250,,zz-photo-1.png`,
      `${P} Two Tier,Tops,T-shirts,Standard,40,4,,S|M,Black|White,${SEED_SUPPLIER},250,,`,
      `${P} Two Tier,Tops,T-shirts,Premium,70,4,,S|M,Black|White,${SEED_SUPPLIER},250,,`,
      `${P} No Image,Tops,T-shirts,,30,3,,,,${SEED_SUPPLIER},250,,`,
      `${P} Branded,Tops,T-shirts,,30,3,,,,${SEED_SUPPLIER},250,Plainbrand,zz-photo-2.png`,
      `${P} Bad Url,Tops,T-shirts,,30,3,,,,${SEED_SUPPLIER},250,,https://169.254.169.254/latest/meta-data/x.png|https://127.0.0.1/a.png|https://[::1]/b.png`,
      `${P} Override,Tops,T-shirts,,30,3,99,,,${SEED_SUPPLIER},250,,zz-photo-3.png`,
    ];
    return [head, ...rows].join("\n");
  };

  it("publishes active only when the rules pass; otherwise a draft with the reason", async () => {
    const res = await imp.createImportBatch(admin, { fileName: "flow.csv", bytes: enc(csv()) });
    batchId = res.batchId;
    batches.push(batchId);
    expect(res.counts.error).toBe(0);
    for (const [i, c] of ["#889", "#988", "#898"].entries()) {
      await imp.storeImportImage(admin, { batchId, fileName: `ZZ-Photo-${i + 1}.PNG`, bytes: await png(c) });
    }
    expect((await imp.getBatch(batchId))!.imageCount).toBe(3);
    await imp.revalidateBatch(admin, { batchId });
    await expect(imp.storeImportImage(admin, { batchId, fileName: "evil.png", bytes: enc("<script>alert(1)</script>") })).rejects.toThrow();
    expect(await code(imp.storeImportImage(admin, { batchId, fileName: "x.gif", bytes: await png("#000") }))).toBe("VALIDATION");

    await imp.setAllValidSelected(admin, { batchId, selected: true });
    const s = await imp.publishChunk(admin, { batchId, limit: 50, status: "active", updateExisting: false });
    expect(s).toMatchObject({ created: 6, updated: 0, skipped: 0, failed: 0, remaining: 0, done: true });
    expect(s.draftedInstead).toBe(4); // Two Tier (no image), No Image, Branded (attestation), Bad Url

    const bySlug = async (name: string) => (await db.select().from(schema.products).where(eq(schema.products.name, name)))[0]!;
    expect((await bySlug(active)).status).toBe("active");
    expect((await bySlug(`${P} Override`)).status).toBe("active");
    for (const n of ["Two Tier", "No Image", "Branded", "Bad Url"]) expect((await bySlug(`${P} ${n}`)).status).toBe("draft");
    expect((await sql`select status from import_batches where id = ${batchId}`)[0]!.status).toBe("completed");

    // Visible publicly with the engine price; private data stays out.
    const list = await q.listProducts({ sort: "newest", page: 1, q: P });
    expect(list.items.map((p) => p.name).sort()).toEqual([active, `${P} Override`].sort());
    const settings = await loadSettingsVersion(db);
    const expected = recommendedPrice({ costFen: fen(5000), domesticFen: fen(500), valueTier: "standard", fx: settings.data.fx, pricing: settings.data.pricing }).recommendedPriceCents;
    expect(list.items.find((p) => p.name === active)!.fromPriceCents).toBe(expected);
    expect(list.items.find((p) => p.name === `${P} Override`)!.fromPriceCents).toBe(9900);
    expect(JSON.stringify(list)).not.toMatch(new RegExp(`${SEED_SUPPLIER.replace(/[()]/g, ".")}|costFen|cny`, "i"));

    // Structure: hidden default tier, 2 x 2 variants, two tiers for the multi-row product, private source row.
    const tiers = await sql<{ code: string; is_customer_facing: boolean; current_price_cents: number }[]>`
      select code, is_customer_facing, current_price_cents::int as current_price_cents from product_quality_tiers where product_id = ${(await bySlug(active)).id}`;
    expect(tiers).toEqual([{ code: "default", is_customer_facing: false, current_price_cents: expected }]);
    expect((await sql`select count(*)::int as n from product_variants where product_id = ${(await bySlug(active)).id}`)[0]!.n).toBe(4);
    expect((await sql`select code from product_quality_tiers where product_id = ${(await bySlug(`${P} Two Tier`)).id} order by sort_order`).map((r) => r.code)).toEqual(["standard", "premium"]);
    const [src] = await sql<{ cost_fen: string; supplier: string }[]>`
      select s.cost_fen, sp.name as supplier from product_sources s join product_quality_tiers t on t.id = s.tier_id join suppliers sp on sp.id = s.supplier_id
      where t.product_id = ${(await bySlug(active)).id}`;
    expect([Number(src!.cost_fen), src!.supplier]).toEqual([5000, SEED_SUPPLIER]);
    const [ov] = await sql<{ manual_override_price_cents: string; override_reason: string }[]>`
      select p.manual_override_price_cents, p.override_reason from product_tier_pricing p join product_quality_tiers t on t.id = p.tier_id where t.product_id = ${(await bySlug(`${P} Override`)).id}`;
    expect([Number(ov!.manual_override_price_cents), ov!.override_reason]).toEqual([9900, "Set by catalogue import"]);

    // Reasons recorded on rows; SSRF refusals reported as warnings, never fetched.
    const rows = await rowsOf(batchId);
    const issuesOf = (n: number) => rows.find((r) => r.row_number === n)!.issues.map((i) => i.message).join(" | ");
    expect(issuesOf(6)).toMatch(/Saved as draft: .*Brand/i);
    expect(issuesOf(7)).toMatch(/not allowed/);
    expect(issuesOf(7)).toMatch(/Saved as draft: .*image/i);
    expect(rows.every((r) => r.status === "published")).toBe(true);
    // Audit trail: one create per product with the financial snapshot.
    const aud = await sql<{ after: { tiers: { costFen: string }[]; status: string } }[]>`
      select after from audit_logs where action = 'import.product_create' and (after->>'batchId') = ${batchId}`;
    expect(aud).toHaveLength(6);
    expect(aud.some((a) => a.after.status === "active")).toBe(true);
  });

  it("existing products are skipped unless update-existing is on; updates re-price and keep status and images", async () => {
    const before = (await db.select().from(schema.products).where(eq(schema.products.name, active)))[0]!;
    const [tierBefore] = await sql<{ current_price_cents: number }[]>`select current_price_cents::int as current_price_cents from product_quality_tiers where product_id = ${before.id}`;

    const skippedBatch = (await imp.createImportBatch(admin, { fileName: "again.csv", bytes: enc(csv({ activeCost: "60" }).split("\n").slice(0, 2).join("\n")) })).batchId;
    batches.push(skippedBatch);
    await imp.setAllValidSelected(admin, { batchId: skippedBatch, selected: true });
    const s1 = await imp.publishChunk(admin, { batchId: skippedBatch, limit: 50, status: "draft", updateExisting: false });
    expect(s1).toMatchObject({ created: 0, updated: 0, skipped: 1, done: true });
    expect((await rowsOf(skippedBatch))[0]!.status).toBe("skipped");

    const updBatch = (await imp.createImportBatch(admin, { fileName: "update.csv", bytes: enc(csv({ activeCost: "60" }).split("\n").slice(0, 2).join("\n")) })).batchId;
    batches.push(updBatch);
    await imp.setAllValidSelected(admin, { batchId: updBatch, selected: true });
    const s2 = await imp.publishChunk(admin, { batchId: updBatch, limit: 50, status: "draft", updateExisting: true });
    expect(s2).toMatchObject({ created: 0, updated: 1, skipped: 0, done: true });
    const after = (await db.select().from(schema.products).where(eq(schema.products.name, active)))[0]!;
    expect(after.id).toBe(before.id);
    expect(after.status).toBe("active"); // "draft" requested, but updates never downgrade a live product
    const [tierAfter] = await sql<{ current_price_cents: number }[]>`select current_price_cents::int as current_price_cents from product_quality_tiers where product_id = ${before.id}`;
    expect(tierAfter!.current_price_cents).toBeGreaterThan(tierBefore!.current_price_cents);
    expect((await sql`select count(*)::int as n from product_images where product_id = ${before.id}`)[0]!.n).toBe(1);
    const [aud] = await sql<{ before: unknown; after: unknown }[]>`
      select before, after from audit_logs where action = 'import.product_update' and entity_id = ${before.id} order by created_at desc limit 1`;
    expect(JSON.stringify(aud!.before)).toContain("5000");
    expect(JSON.stringify(aud!.after)).toContain("6000");
  });
});

describe("SSRF guard on image URLs (M5 AC2)", () => {
  it("refuses private, loopback, link-local and metadata targets before any request", async () => {
    for (const url of [
      "https://169.254.169.254/latest/meta-data/", "https://127.0.0.1/a.png", "https://localhost/a.png", "https://10.0.0.1/a.png", "https://192.168.1.1/a.png",
      "https://172.16.0.9/a.png", "https://100.64.0.1/a.png", "https://[::1]/a.png", "https://[fd00::1]/a.png", "https://[::ffff:127.0.0.1]/a.png",
      "https://2130706433/a.png", "https://0x7f000001/a.png", "http://example.com/a.png", "ftp://example.com/a.png", "file:///etc/passwd",
    ]) {
      await expect(fetchAndStoreImage(url), url).rejects.toBeInstanceOf(SsrfError);
    }
  });

  it("service-level authorization: a non-admin session is rejected everywhere", async () => {
    const s: AdminSession = { adminId: randomUUID(), authUserId: randomUUID(), email: "nobody@example.test", displayName: null };
    const id = randomUUID();
    for (const run of <(() => Promise<unknown>)[]>[
      () => imp.createImportBatch(s, { fileName: "a.csv", bytes: enc("product_name,category,cny_cost\nA,Tops,1\n") }),
      () => imp.editRow(s, { rowId: id, normalized: {} }),
      () => imp.mapValue(s, { batchId: id, field: "supplier", from: "x", to: "create" }),
      () => imp.setRowsSelected(s, { batchId: id, rowIds: [], selected: true }),
      () => imp.setAllValidSelected(s, { batchId: id, selected: true }),
      () => imp.publishChunk(s, { batchId: id, limit: 50, status: "draft", updateExisting: false }),
      () => imp.revalidateBatch(s, { batchId: id }),
      () => imp.discardBatch(s, { batchId: id }),
      () => imp.storeImportImage(s, { batchId: id, fileName: "a.png", bytes: enc("x") }),
    ]) {
      expect(await code(run())).toBe("UNAUTHORIZED");
    }
  });

  it("discarding a batch removes its rows and raw upload but leaves published products", async () => {
    const res = await imp.createImportBatch(admin, { fileName: "discard.csv", bytes: enc("product_name,category,cny_cost\nX,Tops,1\n") });
    await imp.discardBatch(admin, { batchId: res.batchId });
    expect((await sql`select count(*)::int as n from import_batches where id = ${res.batchId}`)[0]!.n).toBe(0);
    expect((await sql`select count(*)::int as n from import_rows where batch_id = ${res.batchId}`)[0]!.n).toBe(0);
    expect((await sql`select count(*)::int as n from products where slug like ${slugPrefix + "%"}`)[0]!.n).toBeGreaterThan(0);
  });
});

describe("rows with no category (Yupoo imports)", () => {
  it("lists the blank category as unresolved and maps every such row at once", async () => {
    const head = "product_name,category,cny_cost,supplier,weight_g";
    const body = [1, 2, 3].map((n) => `${P} Blank Cat ${n},,30,${SEED_SUPPLIER},250`).join("\n");
    const res = await imp.createImportBatch(admin, { fileName: "blank-cat.csv", bytes: enc(`${head}\n${body}`) });
    batches.push(res.batchId);
    const before = await imp.getBatch(res.batchId);
    expect(before!.unresolved.category).toEqual([{ category: "", subcategory: "", rows: 3 }]);
    const tote = (await db.select().from(schema.categories).where(eq(schema.categories.slug, "tote-bags")))[0]!;
    expect((await imp.mapValue(admin, { batchId: res.batchId, field: "category", from: "", fromSub: "", categoryId: tote.id })).rows).toBe(3);
    const after = await imp.getBatch(res.batchId);
    expect(after!.unresolved.category).toEqual([]);
    expect(after!.counts.error ?? 0).toBe(0);
  });
});

describe("deleting one import row", () => {
  it("removes the row and its own photos, keeps photos another row uses, and re-counts the batch", async () => {
    const head = "product_name,category,cny_cost,supplier,weight_g,image_refs";
    const body = [`${P} Del A,tote-bags,30,${SEED_SUPPLIER},250,del-a.png|del-shared.png`, `${P} Del B,tote-bags,30,${SEED_SUPPLIER},250,del-b.png|del-shared.png`].join("\n");
    const res = await imp.createImportBatch(admin, { fileName: "delete-row.csv", bytes: enc(`${head}\n${body}`) });
    batches.push(res.batchId);
    for (const f of ["del-a.png", "del-b.png", "del-shared.png"]) await imp.storeImportImage(admin, { batchId: res.batchId, fileName: f, bytes: new Uint8Array(await png("#888")) });
    const [a, b] = await rowsOf(res.batchId);
    expect(await code(imp.deleteRow(admin, { batchId: randomUUID(), rowId: a!.id }))).toBe("NOT_FOUND");
    await imp.deleteRow(admin, { batchId: res.batchId, rowId: a!.id });
    const left = await rowsOf(res.batchId);
    expect(left.map((r) => r.id)).toEqual([b!.id]);
    const files = (await sql<{ file_key: string }[]>`select file_key from import_images where batch_id = ${res.batchId} order by file_key`).map((r) => r.file_key);
    expect(files).toEqual(["del-b.png", "del-shared.png"]);
    expect((await sql`select row_count from import_batches where id = ${res.batchId}`)[0]!.row_count).toBe(1);
    expect(await code(imp.deleteRow(admin, { batchId: res.batchId, rowId: a!.id }))).toBe("NOT_FOUND");
  });
});
