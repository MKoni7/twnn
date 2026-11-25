import "server-only";
import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import { PRODUCT_PAGE_SIZE, type ProductListResult } from "@/contracts/public-queries";
import { PublicCategory, PublicProduct, PublicProductCard } from "@/contracts/public";
import { ProductListQuery } from "@/contracts/inputs";
import { db, schema } from "@/db/client";
import { getReviewSummary } from "./reviews-core";

// Uncached implementations of the catalogue reads. Cached wrappers live in ./catalogue.ts so
// these can be exercised directly by tests. Only public columns of public tables are selected;
// product_internal, tier pricing, sources, suppliers, customers and orders are never touched.
//
// "Visible" product (single definition, used by every query below):
//   products.status = 'active'
//   AND products.standalone_logistics_cents IS NOT NULL   (priced by the pricing service)
//   AND category (and its parent) active
//   AND at least one active tier with a materialized current_price_cents
// `hasAvailableVariant` = some active variant whose availability is not 'unavailable'
// (check_availability is still orderable, D-20).

const { products, categories, productQualityTiers: tiers, productVariants: variants, productImages: images } = schema;

type CardRow = {
  id: string;
  slug: string;
  name: string;
  brand: string | null;
  audience: string;
  is_verified_quality: boolean;
  category_slug: string;
  from_price: number;
  has_available: boolean;
  img_key: string | null;
  img_alt: string | null;
  img_w: number | null;
  img_h: number | null;
  img_tier: string | null;
  img_colour: string | null;
};

const CARD_FROM = sql`
  from products p
  join categories c on c.id = p.category_id
  left join categories pc on pc.id = c.parent_id
  cross join lateral (
    select min(t.current_price_cents)::int as from_price
    from product_quality_tiers t
    where t.product_id = p.id and t.active and t.current_price_cents is not null
  ) fp
  left join lateral (
    select i.storage_key, i.alt, i.width, i.height, i.tier_id, i.colour
    from product_images i
    where i.product_id = p.id and i.width is not null and i.height is not null
    order by i.sort_order, i.created_at, i.id
    limit 1
  ) img on true`;

const VISIBLE = sql`p.status = 'active' and p.standalone_logistics_cents is not null
  and c.active and (pc.id is null or pc.active) and fp.from_price is not null`;

const CARD_COLUMNS = sql`
  p.id, p.slug, p.name, p.brand, p.audience, p.is_verified_quality,
  c.slug as category_slug, fp.from_price,
  exists (select 1 from product_variants v where v.product_id = p.id and v.active and v.availability <> 'unavailable') as has_available,
  img.storage_key as img_key, img.alt as img_alt, img.width as img_w, img.height as img_h,
  img.tier_id as img_tier, img.colour as img_colour`;

function toCard(r: CardRow): PublicProductCard {
  return PublicProductCard.parse({
    id: r.id,
    slug: r.slug,
    name: r.name,
    brand: r.brand,
    audience: r.audience,
    categorySlug: r.category_slug,
    fromPriceCents: Number(r.from_price),
    image:
      r.img_key && r.img_w && r.img_h
        ? { key: r.img_key, alt: r.img_alt ?? "", width: r.img_w, height: r.img_h, tierId: r.img_tier, colour: r.img_colour }
        : null,
    isVerifiedQuality: r.is_verified_quality,
    hasAvailableVariant: r.has_available,
  });
}

export async function listCategories(): Promise<PublicCategory[]> {
  const rows = await db
    .select({
      id: categories.id,
      slug: categories.slug,
      name: categories.name,
      parentId: categories.parentId,
      sortOrder: categories.sortOrder,
    })
    .from(categories)
    .where(eq(categories.active, true))
    .orderBy(asc(categories.sortOrder), asc(categories.name));
  // A child of an inactive parent is not reachable either.
  const activeIds = new Set(rows.map((r) => r.id));
  return rows.filter((r) => r.parentId === null || activeIds.has(r.parentId)).map((r) => PublicCategory.parse(r));
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

export async function listProducts(query: ProductListQuery & { maxPriceCents?: number }): Promise<ProductListResult> {
  const { maxPriceCents, ...rest } = query;
  const q = ProductListQuery.parse(rest);
  const page = q.page;

  const where: SQL[] = [VISIBLE];
  if (q.category) where.push(sql`(c.slug = ${q.category} or pc.slug = ${q.category})`);
  // D-D13: Men and Women also include Unisex; the Unisex filter shows Unisex only.
  if (q.audience === "unisex") where.push(sql`p.audience = 'unisex'`);
  else if (q.audience) where.push(sql`p.audience in (${q.audience}, 'unisex')`);
  if (q.minPrice !== undefined) where.push(sql`fp.from_price >= ${q.minPrice * 100}`);
  if (q.maxPrice !== undefined) where.push(sql`fp.from_price <= ${q.maxPrice * 100}`);
  if (maxPriceCents !== undefined) where.push(sql`fp.from_price < ${Math.trunc(maxPriceCents)}`);
  if (q.size) {
    where.push(sql`exists (select 1 from product_variants sv where sv.product_id = p.id and sv.active and lower(sv.size) = lower(${q.size}))`);
  }
  if (q.verified === true) where.push(sql`p.is_verified_quality`);
  if (q.q) {
    const like = `%${escapeLike(q.q)}%`;
    where.push(sql`(
      p.search_vector @@ websearch_to_tsquery('english', ${q.q})
      or p.name ilike ${like}
      or extensions.similarity(p.name, ${q.q}) > 0.25
    )`);
  }
  const whereSql = sql.join(where, sql` and `);

  const order =
    q.sort === "price_asc"
      ? sql`fp.from_price asc, coalesce(p.published_at, p.created_at) desc, p.id`
      : q.sort === "price_desc"
        ? sql`fp.from_price desc, coalesce(p.published_at, p.created_at) desc, p.id`
        : sql`coalesce(p.published_at, p.created_at) desc, p.id`;

  const [countRows, rows] = await Promise.all([
    db.execute<{ n: string }>(sql`select count(*) as n ${CARD_FROM} where ${whereSql}`),
    db.execute<CardRow>(
      sql`select ${CARD_COLUMNS} ${CARD_FROM} where ${whereSql} order by ${order} limit ${PRODUCT_PAGE_SIZE} offset ${(page - 1) * PRODUCT_PAGE_SIZE}`,
    ),
  ]);
  return {
    items: Array.from(rows).map(toCard),
    total: Number(countRows[0]?.n ?? 0),
    page,
    pageSize: PRODUCT_PAGE_SIZE,
  };
}

export async function listFeaturedProducts(limit: number): Promise<PublicProductCard[]> {
  const n = Math.max(0, Math.min(Math.trunc(limit), 48));
  if (n === 0) return [];
  const rows = await db.execute<CardRow>(
    sql`select ${CARD_COLUMNS} ${CARD_FROM} where ${VISIBLE} order by coalesce(p.published_at, p.created_at) desc, p.id limit ${n}`,
  );
  return Array.from(rows).map(toCard);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_CARD_IDS = 100;

/** Wishlist cards: unknown, malformed or inactive ids are omitted; input order is preserved; more than 100 ids is rejected. */
export async function getProductCardsByIds(ids: string[]): Promise<PublicProductCard[]> {
  if (ids.length > MAX_CARD_IDS) throw new RangeError(`At most ${MAX_CARD_IDS} ids are allowed.`);
  const wanted = [...new Set(ids.filter((id) => UUID.test(id)).map((id) => id.toLowerCase()))];
  if (wanted.length === 0) return [];
  const rows = await db.execute<CardRow>(
    sql`select ${CARD_COLUMNS} ${CARD_FROM} where ${VISIBLE} and p.id in (${sql.join(wanted.map((id) => sql`${id}::uuid`), sql`, `)})`,
  );
  const byId = new Map(Array.from(rows).map((r) => [r.id, toCard(r)]));
  return wanted.flatMap((id) => byId.get(id) ?? []);
}

export async function listSizeOptions(): Promise<string[]> {
  const rows = await db.execute<{ size: string }>(sql`
    select distinct v.size
    from product_variants v
    join products p on p.id = v.product_id
    join categories c on c.id = p.category_id
    left join categories pc on pc.id = c.parent_id
    where v.active and v.size is not null and v.size <> ''
      and p.status = 'active' and p.standalone_logistics_cents is not null
      and c.active and (pc.id is null or pc.active)
      and exists (select 1 from product_quality_tiers t where t.product_id = p.id and t.active and t.current_price_cents is not null)`);
  const sizes = Array.from(rows).map((r) => r.size);
  // Numeric sizes ascending, then clothing sizes in garment order, then everything else A-Z.
  const garment = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "XXXL"];
  const rank = (s: string) => {
    if (/^\d+(\.\d+)?$/.test(s)) return [0, Number(s), s] as const;
    const g = garment.indexOf(s.toUpperCase());
    if (g >= 0) return [1, g, s] as const;
    return [2, 0, s] as const;
  };
  return sizes.sort((a, b) => {
    const [ta, na, sa] = rank(a);
    const [tb, nb, sb] = rank(b);
    return ta - tb || na - nb || sa.localeCompare(sb, "en", { numeric: true });
  });
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,119}$/;

export async function getProductBySlug(slug: string): Promise<PublicProduct | null> {
  if (!SLUG.test(slug)) return null;
  const [p] = await db
    .select({
      id: products.id,
      slug: products.slug,
      name: products.name,
      description: products.description,
      brand: products.brand,
      audience: products.audience,
      isVerifiedQuality: products.isVerifiedQuality,
      categoryId: products.categoryId,
      standaloneLogisticsCents: products.standaloneLogisticsCents,
      bestValueCombined: products.bestValueCombined,
      optionAxis: products.optionAxis,
    })
    .from(products)
    .where(and(eq(products.slug, slug), eq(products.status, "active")));
  if (!p || p.standaloneLogisticsCents === null) return null;

  const catCols = {
    id: categories.id,
    slug: categories.slug,
    name: categories.name,
    parentId: categories.parentId,
    sortOrder: categories.sortOrder,
    active: categories.active,
  };
  const [category] = await db.select(catCols).from(categories).where(eq(categories.id, p.categoryId));
  if (!category || !category.active) return null;
  let parent: typeof category | undefined;
  if (category.parentId) {
    [parent] = await db.select(catCols).from(categories).where(eq(categories.id, category.parentId));
    if (!parent || !parent.active) return null;
  }

  const [tierRows, variantRows, imageRows, reviewSummary] = await Promise.all([
    db
      .select({
        id: tiers.id,
        code: tiers.code,
        displayName: tiers.displayName,
        description: tiers.description,
        isCustomerFacing: tiers.isCustomerFacing,
        currentPriceCents: tiers.currentPriceCents,
      })
      .from(tiers)
      .where(and(eq(tiers.productId, p.id), eq(tiers.active, true)))
      .orderBy(asc(tiers.sortOrder), asc(tiers.createdAt)),
    db
      .select({ id: variants.id, size: variants.size, colour: variants.colour, availability: variants.availability })
      .from(variants)
      .where(and(eq(variants.productId, p.id), eq(variants.active, true)))
      .orderBy(asc(variants.sortOrder), asc(variants.createdAt)),
    db
      .select({
        key: images.storageKey,
        alt: images.alt,
        width: images.width,
        height: images.height,
        tierId: images.tierId,
        colour: images.colour,
      })
      .from(images)
      .where(eq(images.productId, p.id))
      .orderBy(asc(images.sortOrder), asc(images.createdAt), asc(images.id)),
    getReviewSummary(p.id),
  ]);

  const pricedTiers = tierRows.filter((t) => t.currentPriceCents !== null);
  if (pricedTiers.length === 0) return null;

  const pub = (c: typeof category) => PublicCategory.parse({ id: c.id, slug: c.slug, name: c.name, parentId: c.parentId, sortOrder: c.sortOrder });
  return PublicProduct.parse({
    id: p.id,
    slug: p.slug,
    name: p.name,
    description: p.description === "" ? null : p.description,
    brand: p.brand,
    audience: p.audience,
    category: pub(category),
    parentCategory: parent ? pub(parent) : null,
    isVerifiedQuality: p.isVerifiedQuality,
    optionAxis: p.optionAxis,
    tiers: pricedTiers.map((t) => ({
      id: t.id,
      code: t.code,
      displayName: t.displayName,
      description: t.description === "" ? null : t.description,
      isCustomerFacing: t.isCustomerFacing,
      priceCents: t.currentPriceCents,
    })),
    variants: variantRows,
    images: imageRows.filter((i) => i.width !== null && i.height !== null),
    standaloneLogisticsCents: p.standaloneLogisticsCents,
    bestValueCombined: p.bestValueCombined,
    reviewSummary,
  });
}
