import "server-only";
import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import type { AdminSession } from "@/contracts/admin";
import type { CustomRequestStatus } from "@/contracts/enums";
import { ConvertCustomRequestInput, UpdateCustomRequestInput } from "@/contracts/inputs";
import { DomainError } from "@/contracts/results";
import { db, schema } from "@/db/client";
import { buildCustomRequestContactLinks } from "@/lib/contact-links";
import { assertActiveAdmin, InputError, isUniqueViolation, parseInput, writeAudit } from "./common";
import { ADMIN_LIST_PAGE_SIZE, CustomRequestListQuery } from "./crm-inputs";
import { recomputeProductLogistics } from "./pricing";

// Admin side of custom item requests (docs/ADMIN.md, ORDER_LIFECYCLE §11, D-P4). Callers run requireAdmin()
// (actions) / requireAdminPage() (pages) first; mutating functions also re-check the admin row.

const { customRequests, customRequestImages, customers, categories } = schema;

/**
 * Allowed manual status changes. `converted` is reachable only through convertCustomRequest (it needs the
 * draft product); every state can move to cannot_source or closed, and closed/cannot_source can be reopened.
 */
export const REQUEST_TRANSITIONS: Record<CustomRequestStatus, readonly CustomRequestStatus[]> = {
  new: ["reviewing", "need_more_info", "cannot_source", "closed"],
  reviewing: ["need_more_info", "found_option", "cannot_source", "closed"],
  need_more_info: ["reviewing", "found_option", "cannot_source", "closed"],
  found_option: ["reviewing", "need_more_info", "accepted", "cannot_source", "closed"],
  accepted: ["found_option", "cannot_source", "closed"],
  cannot_source: ["reviewing", "closed"],
  closed: ["reviewing"],
  converted: ["closed"],
};

export async function listCustomRequests(raw: Record<string, unknown>) {
  const query = CustomRequestListQuery.parse(raw);
  const where: SQL[] = [];
  if (query.status !== "all") where.push(eq(customRequests.status, query.status));
  if (query.q) {
    const like = `%${query.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    where.push(
      or(
        ilike(customRequests.reference, like),
        ilike(customRequests.itemName, like),
        ilike(customers.email, like),
        sql`(${customers.firstName} || ' ' || ${customers.lastName}) ilike ${like}`,
      )!,
    );
  }
  const condition = where.length ? and(...where) : undefined;
  const [rows, [total], statusCounts] = await Promise.all([
    db
      .select({
        id: customRequests.id,
        reference: customRequests.reference,
        itemName: customRequests.itemName,
        status: customRequests.status,
        budgetBucket: customRequests.budgetBucket,
        createdAt: customRequests.createdAt,
        firstName: customers.firstName,
        lastName: customers.lastName,
        imageCount: sql<number>`(select count(*)::int from custom_request_images i where i.custom_request_id = ${customRequests.id})`,
      })
      .from(customRequests)
      .innerJoin(customers, eq(customers.id, customRequests.customerId))
      .where(condition)
      .orderBy(desc(customRequests.createdAt), asc(customRequests.id))
      .limit(ADMIN_LIST_PAGE_SIZE)
      .offset((query.page - 1) * ADMIN_LIST_PAGE_SIZE),
    db.select({ n: sql<number>`count(*)::int` }).from(customRequests).innerJoin(customers, eq(customers.id, customRequests.customerId)).where(condition),
    db.select({ status: customRequests.status, n: sql<number>`count(*)::int` }).from(customRequests).groupBy(customRequests.status),
  ]);
  const counts: Record<string, number> = { all: 0 };
  for (const r of statusCounts) {
    counts[r.status] = r.n;
    counts.all += r.n;
  }
  return { query, rows, total: total?.n ?? 0, pageSize: ADMIN_LIST_PAGE_SIZE, counts };
}

export async function getCustomRequest(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await db
    .select({ request: customRequests, customer: customers, categoryName: categories.name })
    .from(customRequests)
    .innerJoin(customers, eq(customers.id, customRequests.customerId))
    .leftJoin(categories, eq(categories.id, customRequests.categoryId))
    .where(eq(customRequests.id, id));
  if (!row) return null;
  const images = await db.select().from(customRequestImages).where(eq(customRequestImages.customRequestId, id)).orderBy(asc(customRequestImages.createdAt), asc(customRequestImages.id));
  const { request, customer } = row;
  return {
    request,
    customer,
    categoryName: row.categoryName,
    images,
    allowedNext: REQUEST_TRANSITIONS[request.status as CustomRequestStatus] ?? [],
    // D-D22: only the details submitted with this request, never the shared customer record.
    contactLinks: buildCustomRequestContactLinks(
      { email: request.contactEmail, phoneE164: request.contactPhoneE164 },
      { firstName: request.contactFirstName ?? "there", reference: request.reference, itemName: request.itemName, status: request.status },
    ),
  };
}

/** Dashboard cards: new and need-more-info custom requests. */
export async function getCustomRequestDashboardCounts() {
  const [row] = await db
    .select({
      newCount: sql<number>`count(*) filter (where ${customRequests.status} = 'new')::int`,
      needMoreInfo: sql<number>`count(*) filter (where ${customRequests.status} = 'need_more_info')::int`,
    })
    .from(customRequests);
  return { newCount: row?.newCount ?? 0, needMoreInfo: row?.needMoreInfo ?? 0 };
}

export async function updateCustomRequest(admin: AdminSession, raw: unknown): Promise<{ status: CustomRequestStatus }> {
  const input = parseInput(UpdateCustomRequestInput, raw);
  return db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const [before] = await tx.select().from(customRequests).where(eq(customRequests.id, input.id)).for("update");
    if (!before) throw new DomainError("NOT_FOUND", "Request not found.");
    const from = before.status as CustomRequestStatus;
    if (input.status !== from) {
      if (input.status === "converted") throw new DomainError("ILLEGAL_TRANSITION", "Use Convert to product to mark a request as converted.");
      if (!REQUEST_TRANSITIONS[from].includes(input.status)) throw new DomainError("ILLEGAL_TRANSITION", `A request that is "${from}" cannot move to "${input.status}".`);
    }
    await tx.update(customRequests).set({ status: input.status, adminNotes: input.adminNotes ?? null, updatedAt: new Date() }).where(eq(customRequests.id, input.id));
    await writeAudit(tx, admin, {
      action: input.status !== from ? "custom_request.status" : "custom_request.notes",
      entityType: "custom_request",
      entityId: input.id,
      before: { status: from, adminNotes: before.adminNotes },
      after: { status: input.status, adminNotes: input.adminNotes ?? null },
    });
    return { status: input.status };
  });
}

const slugify = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "item";

/**
 * D-P4: creates a DRAFT product prefilled from the request (name, category; the customer's notes go to the
 * product's INTERNAL notes, never to the public description), links it through converted_product_id and marks
 * the request converted. Pricing, sources and images are completed in the product editor.
 */
export async function convertCustomRequest(admin: AdminSession, raw: unknown): Promise<{ productId: string }> {
  const input = parseInput(ConvertCustomRequestInput, raw);
  try {
    return await db.transaction(async (tx) => {
      await assertActiveAdmin(tx, admin);
      const [req] = await tx.select().from(customRequests).where(eq(customRequests.id, input.id)).for("update");
      if (!req) throw new DomainError("NOT_FOUND", "Request not found.");
      if (req.status === "converted" || req.convertedProductId) throw new DomainError("CONFLICT", "This request was already converted.");
      if (req.status === "closed" || req.status === "cannot_source") throw new DomainError("ILLEGAL_TRANSITION", "Reopen the request before converting it.");
      const categoryId = input.categoryId ?? req.categoryId;
      if (!categoryId) throw new InputError("Choose a category for the new product.", { categoryId: ["Choose a category."] });
      const [cat] = await tx.select({ id: categories.id }).from(categories).where(eq(categories.id, categoryId));
      if (!cat) throw new InputError("Choose a category for the new product.", { categoryId: ["Choose a category."] });

      const notes = [`Converted from custom request ${req.reference}.`, req.link ? `Customer link: ${req.link}` : null, req.notes ? `Customer notes: ${req.notes}` : null, req.qualityPreference ? `Quality preference: ${req.qualityPreference}` : null]
        .filter(Boolean)
        .join("\n");
      const [product] = await tx
        .insert(schema.products)
        .values({ name: req.itemName, slug: `${slugify(req.itemName)}-${randomBytes(3).toString("hex")}`, description: "", categoryId, audience: "unisex", status: "draft" })
        .returning({ id: schema.products.id });
      const productId = product!.id;
      await tx.insert(schema.productInternal).values({ productId, bulkClass: "normal", shippingClass: "standard", boxRemoval: false, notes });
      // D-27: every product has at least one tier; start with the hidden default tier.
      const [tier] = await tx.insert(schema.productQualityTiers).values({ productId, code: "default", displayName: "Standard", isCustomerFacing: false, sortOrder: 0 }).returning({ id: schema.productQualityTiers.id });
      await tx.insert(schema.productTierPricing).values({ tierId: tier!.id, valueTier: "standard" });
      await recomputeProductLogistics(productId, { executor: tx });

      await tx.update(customRequests).set({ status: "converted", convertedProductId: productId, updatedAt: new Date() }).where(eq(customRequests.id, req.id));
      await writeAudit(tx, admin, { action: "product.create", entityType: "product", entityId: productId, after: { name: req.itemName, categoryId, fromCustomRequest: req.reference } });
      await writeAudit(tx, admin, {
        action: "custom_request.converted",
        entityType: "custom_request",
        entityId: req.id,
        before: { status: req.status },
        after: { status: "converted", productId },
      });
      return { productId };
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new DomainError("CONFLICT", "Could not create the product. Please try again.");
    throw e;
  }
}
