import "server-only";
import { and, asc, desc, eq, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import type { AdminSession } from "@/contracts/admin";
import { CustomerUpdateInput, DeleteCustomerPiiInput, MergeCustomersInput } from "@/contracts/inputs";
import { DomainError } from "@/contracts/results";
import { db, schema } from "@/db/client";
import { normalizeEmail, normalizePhoneE164 } from "@/lib/normalize";
import { assertActiveAdmin, InputError, isUniqueViolation, parseInput, writeAudit } from "./common";
import { deleteImageFiles } from "./uploads";
import { ADMIN_LIST_PAGE_SIZE, CustomerListQuery } from "./crm-inputs";

// Admin customers (handoff §15, D-26, D-P5). Audit entries record which fields changed, never the PII values,
// so erasing a customer is not undone by the audit trail. Callers run requireAdmin()/requireAdminPage() first.

const { customers, orders } = schema;

const UUID = /^[0-9a-f-]{36}$/i;
const DELETED = "Deleted";

export async function listCustomers(raw: Record<string, unknown>) {
  const query = CustomerListQuery.parse(raw);
  const where: SQL[] = [isNull(customers.mergedIntoId)];
  if (query.q) {
    const like = `%${query.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    const digits = query.q.replace(/\D/g, "");
    const conds: SQL[] = [
      sql`${customers.email} ilike ${like}`,
      sql`(${customers.firstName} || ' ' || ${customers.lastName}) ilike ${like}`,
      sql`coalesce(${customers.instagram}, '') ilike ${like}`,
    ];
    if (digits.length >= 4) conds.push(sql`regexp_replace(coalesce(${customers.phone}, ''), '[^0-9]', '', 'g') like ${`%${digits}%`}`);
    where.push(or(...conds)!);
  }
  const condition = and(...where);
  const [rows, [total]] = await Promise.all([
    db
      .select({
        id: customers.id,
        firstName: customers.firstName,
        lastName: customers.lastName,
        email: customers.email,
        phone: customers.phone,
        piiDeletedAt: customers.piiDeletedAt,
        createdAt: customers.createdAt,
        orderCount: sql<number>`(select count(*)::int from orders o where o.customer_id = customers.id)`,
        lastOrderAt: sql<Date | null>`(select max(o.created_at) from orders o where o.customer_id = customers.id)`,
      })
      .from(customers)
      .where(condition)
      .orderBy(desc(customers.createdAt), asc(customers.id))
      .limit(ADMIN_LIST_PAGE_SIZE)
      .offset((query.page - 1) * ADMIN_LIST_PAGE_SIZE),
    db.select({ n: sql<number>`count(*)::int` }).from(customers).where(condition),
  ]);
  return { query, rows, total: total?.n ?? 0, pageSize: ADMIN_LIST_PAGE_SIZE };
}

export type CustomerMetrics = {
  orderCount: number;
  /** Σ payments − refunds (refund adjustments without a quote revision), across all the customer's orders. */
  totalSpendCents: number;
  paidCents: number;
  refundedCents: number;
  /** Units on non-cancelled orders, excluding cancelled/refunded items. */
  productCount: number;
  /** Orders that are not completed or cancelled. */
  activeOrders: number;
  lastOrderAt: Date | null;
  /** Σ expected gross profit of paid, non-cancelled orders. */
  lifetimeExpectedProfitCents: number;
  /** Σ frozen actual gross profit of completed orders. */
  lifetimeActualProfitCents: number;
};

export async function getCustomerMetrics(customerId: string): Promise<CustomerMetrics> {
  const rows = await db.execute<{
    order_count: number;
    paid: string;
    refunded: string;
    products: string;
    active_orders: number;
    last_order_at: Date | null;
    expected_profit: string;
    actual_profit: string;
  }>(sql`
    select
      (select count(*)::int from orders o where o.customer_id = ${customerId}) as order_count,
      (select coalesce(sum(p.amount_cents), 0) from payments p join orders o on o.id = p.order_id where o.customer_id = ${customerId}) as paid,
      (select coalesce(sum(-a.amount_cents), 0) from order_adjustments a join orders o on o.id = a.order_id
         where o.customer_id = ${customerId} and a.kind = 'refund' and a.quote_revision is null) as refunded,
      (select coalesce(sum(oi.quantity), 0) from order_items oi join orders o on o.id = oi.order_id
         where o.customer_id = ${customerId} and o.status <> 'cancelled' and oi.fulfillment_status not in ('cancelled', 'refunded')) as products,
      (select count(*)::int from orders o where o.customer_id = ${customerId} and o.status not in ('completed', 'cancelled')) as active_orders,
      (select max(o.created_at) from orders o where o.customer_id = ${customerId}) as last_order_at,
      (select coalesce(sum(o.expected_gross_profit_cents), 0) from orders o where o.customer_id = ${customerId} and o.paid_at is not null and o.status <> 'cancelled') as expected_profit,
      (select coalesce(sum(o.actual_gross_profit_cents), 0) from orders o where o.customer_id = ${customerId} and o.status = 'completed') as actual_profit
  `);
  const r = rows[0]!;
  const paid = Number(r.paid);
  const refunded = Number(r.refunded);
  return {
    orderCount: r.order_count,
    totalSpendCents: paid - refunded,
    paidCents: paid,
    refundedCents: refunded,
    productCount: Number(r.products),
    activeOrders: r.active_orders,
    lastOrderAt: r.last_order_at ? new Date(r.last_order_at) : null,
    lifetimeExpectedProfitCents: Number(r.expected_profit),
    lifetimeActualProfitCents: Number(r.actual_profit),
  };
}

export async function getCustomerProfile(id: string) {
  if (!UUID.test(id)) return null;
  const [customer] = await db.select().from(customers).where(eq(customers.id, id));
  if (!customer) return null;

  const [metrics, orderRows, requestRows, reviewRows, mergedFrom, mergedInto] = await Promise.all([
    getCustomerMetrics(id),
    db
      .select({
        number: orders.number,
        status: orders.status,
        createdAt: orders.createdAt,
        totalCents: sql<number>`coalesce(${orders.quotedTotalCents}, ${orders.estTotalCents})::int`,
        isEstimate: sql<boolean>`${orders.quoteRevision} = 0`,
      })
      .from(orders)
      .where(eq(orders.customerId, id))
      .orderBy(desc(orders.createdAt)),
    db
      .select({ id: schema.customRequests.id, reference: schema.customRequests.reference, itemName: schema.customRequests.itemName, status: schema.customRequests.status, createdAt: schema.customRequests.createdAt })
      .from(schema.customRequests)
      .where(eq(schema.customRequests.customerId, id))
      .orderBy(desc(schema.customRequests.createdAt)),
    db
      .select({
        id: schema.reviews.id,
        stars: schema.reviews.stars,
        status: schema.reviews.status,
        productName: schema.orderItems.productName,
        orderNumber: orders.number,
        createdAt: schema.reviews.createdAt,
      })
      .from(schema.reviews)
      .innerJoin(schema.orderItems, eq(schema.orderItems.id, schema.reviews.orderItemId))
      .innerJoin(orders, eq(orders.id, schema.orderItems.orderId))
      .where(eq(orders.customerId, id))
      .orderBy(desc(schema.reviews.createdAt)),
    db.select({ id: customers.id, firstName: customers.firstName, lastName: customers.lastName }).from(customers).where(eq(customers.mergedIntoId, id)),
    customer.mergedIntoId ? db.select({ id: customers.id, firstName: customers.firstName, lastName: customers.lastName }).from(customers).where(eq(customers.id, customer.mergedIntoId)) : Promise.resolve([]),
  ]);

  // Likely duplicates: same first+last name, or the same last seven phone digits.
  const dupConds: SQL[] = [];
  if (!customer.piiDeletedAt) {
    dupConds.push(sql`lower(${customers.firstName}) = lower(${customer.firstName}) and lower(${customers.lastName}) = lower(${customer.lastName})`);
    const phoneTail = customer.phoneE164?.replace(/\D/g, "").slice(-7);
    if (phoneTail && phoneTail.length === 7) dupConds.push(sql`right(coalesce(${customers.phoneE164}, ''), 7) = ${phoneTail}`);
  }
  const duplicates =
    dupConds.length && !customer.mergedIntoId
      ? await db
          .select({ id: customers.id, firstName: customers.firstName, lastName: customers.lastName, email: customers.email, phone: customers.phone })
          .from(customers)
          .where(and(ne(customers.id, id), isNull(customers.mergedIntoId), isNull(customers.piiDeletedAt), or(...dupConds)))
          .limit(10)
      : [];

  return { customer, metrics, orders: orderRows, customRequests: requestRows, reviews: reviewRows, mergedFrom, mergedInto: mergedInto[0] ?? null, duplicates };
}

const CONTACT_CHANGE_FIELDS = ["firstName", "lastName", "email", "phone", "preferredContact", "instagram", "notes"] as const;

export async function updateCustomer(admin: AdminSession, raw: unknown): Promise<void> {
  const input = parseInput(CustomerUpdateInput, raw);
  const email = input.email ? input.email.trim() : null;
  const phone = input.phone ? input.phone.trim() : null;
  const emailNormalized = email ? normalizeEmail(email) : null;
  const phoneE164 = phone ? normalizePhoneE164(phone) : null;
  if (phone && !phoneE164) throw new InputError("Please correct the highlighted fields.", { phone: ["Enter a full phone number with area code, or start with + and the country code."] });
  if (!email && !phone) throw new InputError("Please correct the highlighted fields.", { email: ["Keep at least an email or a phone number."] });
  if (input.preferredContact === "email" && !email) throw new InputError("Please correct the highlighted fields.", { email: ["Email is required for email contact."] });
  if (input.preferredContact !== "email" && !phone) throw new InputError("Please correct the highlighted fields.", { phone: ["Phone is required for SMS/WhatsApp."] });

  try {
    await db.transaction(async (tx) => {
      await assertActiveAdmin(tx, admin);
      const [before] = await tx.select().from(customers).where(eq(customers.id, input.id)).for("update");
      if (!before) throw new DomainError("NOT_FOUND", "Customer not found.");
      if (before.mergedIntoId) throw new DomainError("CONFLICT", "This customer was merged into another record. Edit the surviving customer instead.");
      if (before.piiDeletedAt) throw new DomainError("CONFLICT", "This customer's personal data was deleted.");
      const next = { firstName: input.firstName, lastName: input.lastName, email, phone, preferredContact: input.preferredContact, instagram: input.instagram ?? null, notes: input.notes ?? null };
      await tx
        .update(customers)
        .set({ ...next, emailNormalized, phoneE164, updatedAt: new Date() })
        .where(eq(customers.id, input.id));
      const changed = CONTACT_CHANGE_FIELDS.filter((f) => (before[f] ?? null) !== (next[f] ?? null));
      await writeAudit(tx, admin, { action: "customer.update", entityType: "customer", entityId: input.id, after: { changedFields: changed } });
    });
  } catch (e) {
    if (isUniqueViolation(e)) {
      throw new InputError("Another customer already uses that email or phone. Merge the two customers instead.", { email: ["Already used by another customer."] });
    }
    throw e;
  }
}

/** Re-points a duplicate's orders and requests to the surviving customer; the source is kept with merged_into_id. */
export async function mergeCustomers(admin: AdminSession, raw: unknown): Promise<{ orders: number; customRequests: number }> {
  const input = parseInput(MergeCustomersInput, raw);
  return db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    // Lock in id order so two concurrent merges cannot deadlock.
    const locked = await tx.select().from(customers).where(inArray(customers.id, [input.sourceId, input.targetId])).orderBy(asc(customers.id)).for("update");
    const source = locked.find((c) => c.id === input.sourceId);
    const target = locked.find((c) => c.id === input.targetId);
    if (!source || !target) throw new DomainError("NOT_FOUND", "Customer not found.");
    if (source.mergedIntoId || target.mergedIntoId) throw new DomainError("CONFLICT", "One of these customers was already merged into another record.");
    if (source.piiDeletedAt || target.piiDeletedAt) throw new DomainError("CONFLICT", "Customers whose personal data was deleted cannot be merged.");

    const movedOrders = await tx.update(orders).set({ customerId: target.id, updatedAt: new Date() }).where(eq(orders.customerId, source.id)).returning({ id: orders.id });
    const movedRequests = await tx
      .update(schema.customRequests)
      .set({ customerId: target.id, updatedAt: new Date() })
      .where(eq(schema.customRequests.customerId, source.id))
      .returning({ id: schema.customRequests.id });
    // Anyone who had merged into the source now points at the survivor (keeps lookup chains short).
    await tx.update(customers).set({ mergedIntoId: target.id }).where(eq(customers.mergedIntoId, source.id));
    const notes = [target.notes, source.notes ? `Merged from ${source.firstName} ${source.lastName}: ${source.notes}` : null].filter(Boolean).join("\n") || null;
    await tx.update(customers).set({ notes, updatedAt: new Date() }).where(eq(customers.id, target.id));
    // The source keeps its email/phone so the matching rule (D-26) still finds it and follows merged_into_id.
    await tx.update(customers).set({ mergedIntoId: target.id, updatedAt: new Date() }).where(eq(customers.id, source.id));
    await writeAudit(tx, admin, {
      action: "customer.merge",
      entityType: "customer",
      entityId: target.id,
      before: { sourceId: source.id },
      after: { targetId: target.id, orders: movedOrders.length, customRequests: movedRequests.length },
    });
    return { orders: movedOrders.length, customRequests: movedRequests.length };
  });
}

/**
 * D-P5: erases personal data, keeps the financial rows. Names become "Deleted"; email, phone, Instagram and
 * notes are cleared; the customer's reviews lose their display name. Customers previously merged into this
 * record are erased with it. Order and request free text is left in place (financial/operational history).
 * D-D22: also clears the email log's recipient hashes, deletes custom-request photos, and strips the customer's
 * link/notes/quality wording copied into converted products' internal notes.
 */
export async function deleteCustomerPii(admin: AdminSession, raw: unknown): Promise<{ customers: number }> {
  const input = parseInput(DeleteCustomerPiiInput, raw);
  const { result, imageKeys } = await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const [root] = await tx.select().from(customers).where(eq(customers.id, input.id)).for("update");
    if (!root) throw new DomainError("NOT_FOUND", "Customer not found.");
    if (root.mergedIntoId) throw new DomainError("CONFLICT", "This customer was merged into another record. Delete the surviving customer instead.");

    const absorbed = await tx.select({ id: customers.id }).from(customers).where(eq(customers.mergedIntoId, root.id));
    const ids = [root.id, ...absorbed.map((c) => c.id)];
    const now = new Date();
    await tx
      .update(customers)
      .set({ firstName: DELETED, lastName: DELETED, email: null, emailNormalized: null, phone: null, phoneE164: null, instagram: null, notes: null, piiDeletedAt: now, updatedAt: now })
      .where(inArray(customers.id, ids));
    // Order / request contact snapshots hold the same PII; the financial rows themselves stay.
    const erasedContact = { contactFirstName: DELETED, contactLastName: DELETED, contactEmail: null, contactEmailNormalized: null, contactPhone: null, contactPhoneE164: null, contactInstagram: null };
    await tx.update(orders).set({ ...erasedContact, updatedAt: now }).where(inArray(orders.customerId, ids));
    await tx.update(schema.customRequests).set({ ...erasedContact, updatedAt: now }).where(inArray(schema.customRequests.customerId, ids));
    await tx
      .update(schema.reviews)
      .set({ displayName: "Verified buyer", updatedAt: now })
      .where(
        inArray(
          schema.reviews.orderItemId,
          tx.select({ id: schema.orderItems.id }).from(schema.orderItems).innerJoin(orders, eq(orders.id, schema.orderItems.orderId)).where(inArray(orders.customerId, ids)),
        ),
      );

    const requests = await tx
      .select({ id: schema.customRequests.id, link: schema.customRequests.link, notes: schema.customRequests.notes, quality: schema.customRequests.qualityPreference, productId: schema.customRequests.convertedProductId })
      .from(schema.customRequests)
      .where(inArray(schema.customRequests.customerId, ids));
    const requestIds = requests.map((r) => r.id);
    const orderIds = tx.select({ id: orders.id }).from(orders).where(inArray(orders.customerId, ids));
    await tx
      .update(schema.emailLog)
      .set({ toEmailHash: "erased" })
      .where(requestIds.length ? or(inArray(schema.emailLog.orderId, orderIds), inArray(schema.emailLog.customRequestId, requestIds)) : inArray(schema.emailLog.orderId, orderIds));
    let imageKeys: string[] = [];
    if (requestIds.length) {
      const deleted = await tx.delete(schema.customRequestImages).where(inArray(schema.customRequestImages.customRequestId, requestIds)).returning({ key: schema.customRequestImages.storageKey });
      imageKeys = deleted.map((d) => d.key);
    }
    // Conversion copied these exact lines into the product's internal notes; remove them, keep anything the admin added.
    for (const r of requests) {
      if (!r.productId) continue;
      const [pi] = await tx.select({ notes: schema.productInternal.notes }).from(schema.productInternal).where(eq(schema.productInternal.productId, r.productId)).for("update");
      if (!pi?.notes) continue;
      const copied = [r.link ? `Customer link: ${r.link}` : null, r.notes ? `Customer notes: ${r.notes}` : null, r.quality ? `Quality preference: ${r.quality}` : null];
      const notes = copied.reduce<string>((acc, line) => (line ? acc.split(line).join("[Removed: customer data deleted]") : acc), pi.notes);
      if (notes !== pi.notes) await tx.update(schema.productInternal).set({ notes }).where(eq(schema.productInternal.productId, r.productId));
    }

    await writeAudit(tx, admin, { action: "customer.pii_deleted", entityType: "customer", entityId: root.id, after: { customers: ids.length, requestImages: imageKeys.length } });
    return { result: { customers: ids.length }, imageKeys };
  });
  // Private custom-request photos; best effort after commit (the rows are already gone).
  await Promise.allSettled(imageKeys.map((k) => deleteImageFiles("private", k)));
  return result;
}
