import "server-only";
import { and, asc, desc, eq, getTableColumns, ilike, isNull, or, sql } from "drizzle-orm";
import type { AdminSession } from "@/contracts/admin";
import { SupplierInput } from "@/contracts/inputs";
import { DomainError } from "@/contracts/results";
import { db, schema } from "@/db/client";
import { SupplierArchiveInput } from "./catalogue-inputs";
import { assertActiveAdmin, parseInput, writeAudit } from "./common";

const { suppliers } = schema;

export type SupplierRow = typeof suppliers.$inferSelect & { linkedProducts: number };

/** Suppliers with the number of distinct products linked through active sources. */
export async function listSuppliers(options: { q?: string; includeArchived?: boolean } = {}): Promise<SupplierRow[]> {
  const where = [];
  if (!options.includeArchived) where.push(isNull(suppliers.archivedAt));
  if (options.q) {
    const like = `%${options.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    where.push(or(ilike(suppliers.name, like), ilike(suppliers.specialization, like), ilike(suppliers.contact, like)));
  }
  return db
    .select({
      ...getTableColumns(suppliers),
      linkedProducts: sql<number>`(
        select count(distinct t.product_id)::int
        from product_sources s join product_quality_tiers t on t.id = s.tier_id
        where s.supplier_id = suppliers.id and s.active)`,
    })
    .from(suppliers)
    .where(where.length ? and(...where) : undefined)
    .orderBy(asc(suppliers.name));
}

export async function getSupplier(id: string) {
  const [supplier] = await db.select().from(suppliers).where(eq(suppliers.id, id));
  if (!supplier) return null;
  const linked = await db
    .select({
      productId: schema.products.id,
      productName: schema.products.name,
      tierName: schema.productQualityTiers.displayName,
      role: schema.productSources.role,
      active: schema.productSources.active,
    })
    .from(schema.productSources)
    .innerJoin(schema.productQualityTiers, eq(schema.productQualityTiers.id, schema.productSources.tierId))
    .innerJoin(schema.products, eq(schema.products.id, schema.productQualityTiers.productId))
    .where(eq(schema.productSources.supplierId, id))
    .orderBy(desc(schema.productSources.active), asc(schema.products.name));
  return { supplier, linked };
}

export async function saveSupplier(admin: AdminSession, raw: unknown): Promise<{ id: string }> {
  const input = parseInput(SupplierInput, raw);
  return db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const values = {
      name: input.name,
      platform: input.platform,
      contact: input.contact ?? null,
      url: input.url || null,
      specialization: input.specialization ?? null,
      reliability: input.reliability,
      processingSpeedDays: input.processingSpeedDays,
      domesticShippingNotes: input.domesticShippingNotes ?? null,
      qualityNotes: input.qualityNotes ?? null,
      notes: input.notes ?? null,
      updatedAt: new Date(),
    };
    if (input.id) {
      const [before] = await tx.select().from(suppliers).where(eq(suppliers.id, input.id));
      if (!before) throw new DomainError("NOT_FOUND", "Supplier not found.");
      await tx.update(suppliers).set(values).where(eq(suppliers.id, input.id));
      await writeAudit(tx, admin, { action: "supplier.update", entityType: "supplier", entityId: input.id, before, after: values });
      return { id: input.id };
    }
    const [row] = await tx.insert(suppliers).values(values).returning({ id: suppliers.id });
    await writeAudit(tx, admin, { action: "supplier.create", entityType: "supplier", entityId: row!.id, after: values });
    return { id: row!.id };
  });
}

/** Archive instead of delete (handoff §45); archived suppliers stay linked to history. */
export async function setSupplierArchived(admin: AdminSession, raw: unknown): Promise<void> {
  const input = parseInput(SupplierArchiveInput, raw);
  await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const [before] = await tx.select().from(suppliers).where(eq(suppliers.id, input.id));
    if (!before) throw new DomainError("NOT_FOUND", "Supplier not found.");
    const archivedAt = input.archived ? new Date() : null;
    await tx.update(suppliers).set({ archivedAt, updatedAt: new Date() }).where(eq(suppliers.id, input.id));
    await writeAudit(tx, admin, {
      action: input.archived ? "supplier.archive" : "supplier.restore",
      entityType: "supplier",
      entityId: input.id,
      before: { archivedAt: before.archivedAt },
      after: { archivedAt },
    });
  });
}
