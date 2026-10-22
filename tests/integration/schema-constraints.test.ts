import "../support/load-env";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rateLimit } from "@/lib/rate-limit";
import { inRollback, testSql, type TestSql, type Tx } from "../support/db";

let sql: TestSql;
beforeAll(() => {
  sql = testSql();
});
afterAll(async () => {
  await sql?.end();
});

// Fixtures use only column names from docs/DATABASE.md; every test runs in a transaction that is rolled back.
async function newCustomer(tx: Tx): Promise<string> {
  const [c] = await tx<{ id: string }[]>`
    insert into customers (first_name, last_name, email, email_normalized, preferred_contact)
    values ('Test', 'Customer', 'fixture@example.test', 'fixture@example.test', 'email') returning id`;
  return c.id;
}

async function seededProductAndTier(tx: Tx) {
  const [r] = await tx<{ product_id: string; tier_id: string }[]>`
    select p.id as product_id, t.id as tier_id from products p
    join product_quality_tiers t on t.product_id = p.id order by p.created_at limit 1`;
  return r;
}

async function newOrder(tx: Tx, customerId: string, status = "request_submitted") {
  const [o] = await tx<{ id: string; number: string }[]>`
    insert into orders (customer_id, status, shipping_class, est_subtotal_cents, est_logistics_cents, est_total_cents,
      est_weight_g, settings_version_id)
    values (${customerId}, ${status}, 'standard', 0, 0, 0, 0, 1) returning id, number`;
  return o;
}

async function newItem(tx: Tx, orderId: string, p: { product_id: string; tier_id: string }) {
  const [i] = await tx<{ id: string }[]>`
    insert into order_items (order_id, line_no, product_id, tier_id, quantity, product_name, tier_display_name,
      unit_price_cents, line_total_cents, recommended_unit_price_cents, est_unit_cost_fen, est_unit_domestic_fen,
      pricing_fx_rate, est_unit_acquisition_cents, value_tier, markup_rate, min_profit_cents, est_unit_weight_g,
      weight_source, settings_version_id)
    values (${orderId}, 1, ${p.product_id}, ${p.tier_id}, 1, 'Fixture', 'Default', 2500, 2500, 2500, 5000, 500,
      0.245, 1348, 'standard', 0.25, 500, 365, 'category', 1) returning id`;
  return i.id;
}

describe("order numbers", () => {
  it("order_number_seq starts at 1001", async () => {
    const [s] = await sql<{ start_value: string }[]>`
      select start_value from pg_sequences where sequencename = 'order_number_seq'`;
    expect(Number(s.start_value)).toBe(1001);
  });

  it("a new order receives a number >= 1001 from the sequence", async () => {
    await inRollback(sql, async (tx) => {
      const o = await newOrder(tx, await newCustomer(tx));
      expect(Number(o.number)).toBeGreaterThanOrEqual(1001);
    });
  });
});

describe("category depth", () => {
  it("rejects a third level", async () => {
    await inRollback(sql, async (tx) => {
      const [top] = await tx<{ id: string }[]>`select id from categories where parent_id is null limit 1`;
      const [mid] = await tx<{ id: string }[]>`
        insert into categories (parent_id, name, slug) values (${top.id}, 'Mid', ${"mid-" + randomUUID()}) returning id`;
      await tx`savepoint s`;
      await expect(
        tx`insert into categories (parent_id, name, slug) values (${mid.id}, 'Deep', ${"deep-" + randomUUID()})`,
      ).rejects.toThrow();
      await tx`rollback to savepoint s`;
    });
  });
});

describe("enum CHECK constraints", () => {
  it("rejects an unknown product status", async () => {
    await inRollback(sql, async (tx) => {
      const [cat] = await tx<{ id: string }[]>`select id from categories limit 1`;
      await expect(
        tx`insert into products (slug, name, category_id, audience, status)
           values (${"bad-" + randomUUID()}, 'Bad', ${cat.id}, 'unisex', 'bogus')`,
      ).rejects.toMatchObject({ code: "23514" });
    });
  });

  it("rejects an unknown order status", async () => {
    await inRollback(sql, async (tx) => {
      const cust = await newCustomer(tx);
      await expect(newOrder(tx, cust, "not_a_status")).rejects.toMatchObject({ code: "23514" });
    });
  });
});

describe("product activation", () => {
  it("a draft product with no priced tier and no image cannot become active", async () => {
    await inRollback(sql, async (tx) => {
      const [cat] = await tx<{ id: string }[]>`select id from categories limit 1`;
      const [p] = await tx<{ id: string }[]>`
        insert into products (slug, name, category_id, audience, status)
        values (${"draft-" + randomUUID()}, 'Draft', ${cat.id}, 'unisex', 'draft') returning id`;
      await expect(tx`update products set status = 'active' where id = ${p.id}`).rejects.toThrow();
    });
  });

  it("a product with a tier but no image still cannot become active", async () => {
    await inRollback(sql, async (tx) => {
      const [cat] = await tx<{ id: string }[]>`select id from categories limit 1`;
      const [p] = await tx<{ id: string }[]>`
        insert into products (slug, name, category_id, audience, status)
        values (${"noimg-" + randomUUID()}, 'NoImg', ${cat.id}, 'unisex', 'draft') returning id`;
      await tx`insert into product_quality_tiers
                 (product_id, code, display_name, is_customer_facing, sort_order, current_price_cents, active)
               values (${p.id}, 'default', 'Default', false, 0, 2500, true)`;
      await expect(tx`update products set status = 'active' where id = ${p.id}`).rejects.toThrow();
    });
  });
});

describe("order_items snapshot freeze", () => {
  it("snapshot columns are writable before payment and frozen after", async () => {
    await inRollback(sql, async (tx) => {
      const p = await seededProductAndTier(tx);
      expect(p).toBeDefined();
      const order = await newOrder(tx, await newCustomer(tx));
      const item = await newItem(tx, order.id, p);

      // Before payment: snapshot rewrite allowed (quote revision).
      await tx`update order_items set unit_price_cents = 2600, line_total_cents = 2600 where id = ${item}`;

      await tx`update orders set status = 'paid', paid_at = now() where id = ${order.id}`;

      await tx`savepoint s1`;
      await expect(tx`update order_items set unit_price_cents = 1 where id = ${item}`).rejects.toThrow();
      await tx`rollback to savepoint s1`;
      await expect(tx`update order_items set est_unit_cost_fen = 1 where id = ${item}`).rejects.toThrow();
      await tx`rollback to savepoint s1`;
      await expect(tx`update order_items set pricing_fx_rate = 9 where id = ${item}`).rejects.toThrow();
      await tx`rollback to savepoint s1`;

      const [row] = await tx<{ unit_price_cents: string }[]>`select unit_price_cents from order_items where id = ${item}`;
      expect(Number(row.unit_price_cents)).toBe(2600);
    });
  });

  it("fulfillment status can still change after payment (not a snapshot column)", async () => {
    await inRollback(sql, async (tx) => {
      const p = await seededProductAndTier(tx);
      const order = await newOrder(tx, await newCustomer(tx));
      const item = await newItem(tx, order.id, p);
      await tx`update orders set status = 'paid', paid_at = now() where id = ${order.id}`;
      await tx`update order_items set fulfillment_status = 'queued', fulfillment_updated_at = now()
               where id = ${item}`;
    });
  });
});

describe("rate limiter", () => {
  it("allows `limit` calls in a window then denies the next", async () => {
    const args = { bucket: `test-${randomUUID()}`, key: "203.0.113.9", limit: 3, windowSeconds: 60 };
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await rateLimit(args));
    expect(results.map((r) => r.allowed)).toEqual([true, true, true, false]);
    expect(results[0].remaining).toBe(2);
    expect(results[3].remaining).toBe(0);
    expect(results[3].resetAt).toBeInstanceOf(Date);
  });

  it("buckets and keys are independent", async () => {
    const bucket = `test-${randomUUID()}`;
    const one = (b: string, key: string) => rateLimit({ bucket: b, key, limit: 1, windowSeconds: 60 });
    await one(bucket, "a");
    expect((await one(bucket, "a")).allowed).toBe(false);
    expect((await one(bucket, "b")).allowed).toBe(true);
    expect((await one(bucket + "x", "a")).allowed).toBe(true);
  });

  it("stores only a hashed key, never the raw key", async () => {
    const bucket = `test-${randomUUID()}`;
    const key = "198.51.100.77";
    await rateLimit({ bucket, key, limit: 5, windowSeconds: 60 });
    const rows = await sql<{ key_hash: string }[]>`select key_hash from rate_limit_hits where bucket = ${bucket}`;
    expect(rows.length).toBe(1);
    expect(rows[0].key_hash).not.toContain(key);
  });
});
