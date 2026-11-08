import "server-only";
import { createClient } from "@supabase/supabase-js";
import { and, eq, inArray, isNull, sql as dsql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { DEFAULT_SETTINGS, SettingsSchema } from "../../contracts/settings";
import { serverEnv } from "@/lib/env";
import { priceTier } from "@/server/services/pricing";
import { seedProductImages } from "./images";
import * as s from "../schema";
import { assertLocalOrAllowed, scriptSql } from "../script-utils";
import { CANARY, SEED_CATEGORIES, SEED_PRODUCTS, SEED_SUPPLIERS } from "./catalogue-data";

type Tx = Parameters<Parameters<ReturnType<typeof drizzle<typeof s>>["transaction"]>[0]>[0];

export async function seedSettings(tx: Tx): Promise<number> {
  const [existing] = await tx.select({ id: s.settingsVersions.id }).from(s.settingsVersions).limit(1);
  if (existing) return existing.id;
  const data = SettingsSchema.parse(DEFAULT_SETTINGS);
  const [row] = await tx.insert(s.settingsVersions).values({ data, note: "Handoff defaults" }).returning({ id: s.settingsVersions.id });
  return row!.id;
}

async function seedCategories(tx: Tx): Promise<Map<string, string>> {
  const weights = DEFAULT_SETTINGS.shipping.defaultWeightsG;
  const ids = new Map<string, string>();
  // Parents first (list order guarantees parents precede children).
  for (const c of SEED_CATEGORIES) {
    const values = {
      slug: c.slug,
      name: c.name,
      parentId: c.parent ? ids.get(c.parent)! : null,
      sortOrder: c.sort,
      defaultWeightG: c.weightKey ? (weights[c.weightKey] ?? null) : null,
      defaultBulkClass: c.bulk,
    };
    await tx.insert(s.categories).values(values).onConflictDoNothing({ target: s.categories.slug });
    const [row] = await tx.select({ id: s.categories.id }).from(s.categories).where(eq(s.categories.slug, c.slug));
    ids.set(c.slug, row!.id);
  }
  return ids;
}

async function seedRoutes(tx: Tx) {
  const routes = [
    { name: "EMS Preferential Line-XN", routeClass: "standard_air", notes: "Standard air line used for customer estimates." },
    { name: "Economy Sea Line (placeholder)", routeClass: "economy", notes: "Placeholder name; replace with the real economy route." },
    { name: "Priority Express Line (placeholder)", routeClass: "priority", notes: "Placeholder name; replace with the real priority route." },
  ] as const;
  const have = new Set((await tx.select({ name: s.shippingRoutes.name }).from(s.shippingRoutes)).map((r) => r.name));
  for (const r of routes) if (!have.has(r.name)) await tx.insert(s.shippingRoutes).values(r);
}

async function seedSuppliers(tx: Tx): Promise<Map<string, string>> {
  const rows = await tx.select().from(s.suppliers).where(inArray(s.suppliers.name, SEED_SUPPLIERS.map((x) => x.name)));
  const ids = new Map(rows.map((r) => [r.name, r.id]));
  for (const sup of SEED_SUPPLIERS) {
    if (ids.has(sup.name)) continue;
    const [row] = await tx
      .insert(s.suppliers)
      .values({ name: sup.name, platform: sup.platform, specialization: sup.specialization, reliability: 4, processingSpeedDays: 3 })
      .returning({ id: s.suppliers.id });
    ids.set(sup.name, row!.id);
  }
  return ids;
}

async function seedProducts(tx: Tx, categoryIds: Map<string, string>, supplierIds: Map<string, string>) {
  for (const p of SEED_PRODUCTS) {
    const [exists] = await tx.select({ id: s.products.id }).from(s.products).where(eq(s.products.slug, p.slug));
    if (exists) continue;

    const [product] = await tx
      .insert(s.products)
      .values({
        slug: p.slug,
        name: p.name,
        description: p.description,
        categoryId: categoryIds.get(p.category)!,
        audience: p.audience,
        isVerifiedQuality: p.verified ?? false,
        status: "draft", // published after pricing and images (publishSeedProducts)
      })
      .returning({ id: s.products.id });
    const productId = product!.id;
    const cat = SEED_CATEGORIES.find((c) => c.slug === p.category)!;

    await tx.insert(s.productInternal).values({
      productId,
      estimatedWeightG: p.weightG ?? null,
      bulkClass: cat.bulk,
      notes: p.canary ? CANARY.note : null,
    });

    let sort = 0;
    for (const size of p.sizes.length ? p.sizes : [null]) {
      for (const colour of p.colours.length ? p.colours : [null]) {
        await tx.insert(s.productVariants).values({ productId, size, colour, sortOrder: sort++ });
      }
    }

    let tierSort = 0;
    for (const t of p.tiers) {
      const [tier] = await tx
        .insert(s.productQualityTiers)
        .values({ productId, code: t.code, displayName: t.name, isCustomerFacing: t.facing, sortOrder: tierSort++ })
        .returning({ id: s.productQualityTiers.id });
      await tx.insert(s.productTierPricing).values({ tierId: tier!.id, valueTier: t.valueTier, comparableRetailCents: t.comparable ?? null });
      await tx.insert(s.productSources).values({
        tierId: tier!.id,
        supplierId: supplierIds.get(p.supplier)!,
        role: "primary",
        sourceUrl: p.canary && t.code === "standard" ? CANARY.sourceUrl : `https://seed.invalid/${p.slug}/${t.code}`,
        platform: p.platform,
        costFen: t.costFen,
        estimatedDomesticFen: t.domesticFen,
      });
    }
  }
}

/** Prices every unpriced tier through the engine-backed pricing service. */
async function priceTiers(tx: Tx) {
  const unpriced = await tx
    .select({ id: s.productQualityTiers.id })
    .from(s.productQualityTiers)
    .where(isNull(s.productQualityTiers.currentPriceCents));
  for (const t of unpriced) await priceTier(t.id, { executor: tx });
}

/**
 * Publishes never-published, non-draft seed products (the DB requires a price and an image
 * first). Staggered publish times give the "newest" sort a stable order.
 */
async function publishSeedProducts(db: ReturnType<typeof drizzle<typeof s>>) {
  const base = Date.now();
  const publish = SEED_PRODUCTS.filter((p) => !p.draft);
  for (const [i, p] of publish.entries()) {
    await db
      .update(s.products)
      .set({ status: "active", publishedAt: new Date(base - i * 60_000) })
      .where(and(eq(s.products.slug, p.slug), eq(s.products.status, "draft"), isNull(s.products.publishedAt)));
  }
}

export async function seedAdmin(tx: Tx, displayName = "Seed Admin"): Promise<string> {
  const env = serverEnv();
  const { SEED_ADMIN_EMAIL: email, SEED_ADMIN_PASSWORD: password, SUPABASE_SERVICE_ROLE_KEY: serviceKey } = env;
  if (!email || !password || !serviceKey) {
    return "skipped (set SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD and SUPABASE_SERVICE_ROLE_KEY to seed an admin)";
  }
  const auth = createClient(env.SUPABASE_URL, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } }).auth.admin;

  let authUserId: string | undefined;
  const created = await auth.createUser({ email, password, email_confirm: true });
  if (created.data.user) {
    authUserId = created.data.user.id;
  } else {
    // Already registered: find it (local stacks hold few users).
    for (let page = 1; page <= 20 && !authUserId; page++) {
      const list = await auth.listUsers({ page, perPage: 200 });
      if (list.error) throw new Error("Could not list auth users.");
      authUserId = list.data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase())?.id;
      if (list.data.users.length < 200) break;
    }
    if (!authUserId) throw new Error("Could not create or find the seed admin auth user.");
  }
  await tx
    .insert(s.admins)
    .values({ authUserId, email: email.toLowerCase(), displayName, active: true })
    .onConflictDoUpdate({ target: s.admins.authUserId, set: { email: email.toLowerCase(), active: true } });
  return "ok";
}

/** Idempotent: re-running never duplicates or overwrites existing rows. */
export async function seed(): Promise<void> {
  serverEnv();
  assertLocalOrAllowed("db:seed");
  const client = scriptSql();
  try {
    const db = drizzle(client, { schema: s });
    // Admin auth call is network I/O; run it outside the data transaction ordering concerns by doing it first.
    let adminStatus = "";
    await db.transaction(async (tx) => {
      await tx.execute(dsql`select pg_advisory_xact_lock(7771001)`);
      await seedSettings(tx);
      const categoryIds = await seedCategories(tx);
      await seedRoutes(tx);
      const supplierIds = await seedSuppliers(tx);
      await seedProducts(tx, categoryIds, supplierIds);
      await priceTiers(tx);
      adminStatus = await seedAdmin(tx);
    });
    // Files go to the storage adapter (local FS without R2), so they are written outside the transaction.
    const imagesAdded = await seedProductImages(db);
    await publishSeedProducts(db);
    console.log(`Seed complete. Admin: ${adminStatus}. Images added for ${imagesAdded} products.`);
  } finally {
    await client.end();
  }
}
