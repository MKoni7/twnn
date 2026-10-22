import "server-only";
import { asc, eq, inArray, or, sql } from "drizzle-orm";
import type { AdminSession } from "@/contracts/admin";
import { CategoryInput } from "@/contracts/inputs";
import { DomainError } from "@/contracts/results";
import { db, schema } from "@/db/client";
import { assertActiveAdmin, InputError, isUniqueViolation, parseInput, pgErrorCode, writeAudit } from "./common";
import { recomputeProductLogistics } from "./pricing";

const { categories, products } = schema;

export type AdminCategory = {
  id: string;
  parentId: string | null;
  parentName: string | null;
  name: string;
  slug: string;
  sortOrder: number;
  defaultWeightG: number | null;
  defaultBulkClass: string;
  active: boolean;
  productCount: number;
};

/** All categories (active or not) with product counts; parents first, then by sort order. */
export async function listCategoriesAdmin(): Promise<AdminCategory[]> {
  const rows = await db
    .select({
      id: categories.id,
      parentId: categories.parentId,
      name: categories.name,
      slug: categories.slug,
      sortOrder: categories.sortOrder,
      defaultWeightG: categories.defaultWeightG,
      defaultBulkClass: categories.defaultBulkClass,
      active: categories.active,
      productCount: sql<number>`(select count(*)::int from products p where p.category_id = categories.id)`,
    })
    .from(categories)
    .orderBy(asc(categories.sortOrder), asc(categories.name));
  const names = new Map(rows.map((r) => [r.id, r.name]));
  const flat = rows.map((r) => ({ ...r, parentName: r.parentId ? (names.get(r.parentId) ?? null) : null }));
  // Tree order: each top-level category followed by its children.
  const tops = flat.filter((r) => r.parentId === null);
  return tops.flatMap((t) => [t, ...flat.filter((c) => c.parentId === t.id)]);
}

/** Create or update a category (2 levels; depth is also enforced by a DB trigger). */
export async function saveCategory(admin: AdminSession, raw: unknown): Promise<{ id: string }> {
  const input = parseInput(CategoryInput, raw);
  try {
    return await db.transaction(async (tx) => {
      await assertActiveAdmin(tx, admin);
      const values = {
        parentId: input.parentId,
        name: input.name,
        slug: input.slug,
        sortOrder: input.sortOrder,
        defaultWeightG: input.defaultWeightG,
        defaultBulkClass: input.defaultBulkClass ?? "normal",
        active: input.active,
        updatedAt: new Date(),
      };
      let id: string;
      let before: unknown = null;
      if (input.id) {
        if (input.parentId === input.id) throw new InputError("A category cannot be its own parent.", { parentId: ["Choose a different parent."] });
        [before] = await tx.select().from(categories).where(eq(categories.id, input.id));
        if (!before) throw new DomainError("NOT_FOUND", "Category not found.");
        await tx.update(categories).set(values).where(eq(categories.id, input.id));
        id = input.id;
      } else {
        const [row] = await tx.insert(categories).values(values).returning({ id: categories.id });
        id = row!.id;
      }
      // Category default weights feed the standalone logistics estimate of products in it (and in its children).
      const affected = await tx
        .select({ id: products.id })
        .from(products)
        .innerJoin(categories, eq(categories.id, products.categoryId))
        .where(or(eq(categories.id, id), eq(categories.parentId, id)));
      for (const p of affected) await recomputeProductLogistics(p.id, { executor: tx });
      await writeAudit(tx, admin, { action: input.id ? "category.update" : "category.create", entityType: "category", entityId: id, before, after: values });
      return { id };
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new InputError("That slug is already used.", { slug: ["That slug is already used."] });
    if (pgErrorCode(e) === "23514") throw new InputError("Categories can only be two levels deep.", { parentId: ["Categories can only be two levels deep."] });
    throw e;
  }
}

export async function categoryIdsWithChildren(ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select({ id: categories.id })
    .from(categories)
    .where(or(inArray(categories.id, ids), inArray(categories.parentId, ids)));
  return rows.map((r) => r.id);
}
