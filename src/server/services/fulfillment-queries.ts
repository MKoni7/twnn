import "server-only";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { STALE_HAUL_DAYS } from "./hauls-admin";
import { actualEventData, computeOrderActual, haulsForOrderItems, type MissingInput } from "./order-profit";

// Read side for the fulfillment parts of the dashboard and the order page (docs/ADMIN.md). Callers run
// requireAdminPage() first; every figure is a real query.

/** Dashboard cards: purchasing, warehouse and haul attention items. */
export async function getFulfillmentDashboardCounts() {
  const [row] = await db.execute<{
    unbatched_items: number;
    unbatched_oldest_days: number | null;
    open_batches: number;
    open_batch_age_days: number | null;
    supplier_orders_missing_costs: number;
    qc_issues: number;
    consolidation_items: number;
    consolidation_weight_g: string;
    stale_hauls: number;
  }>(sql`
    with unbatched as (
      select oi.id, o.paid_at
      from order_items oi join orders o on o.id = oi.order_id
      where o.status = 'paid' and oi.fulfillment_status = 'queued'
        and oi.quantity > coalesce((select sum(b.quantity) from purchasing_batch_items b where b.order_item_id = oi.id and b.status <> 'cancelled'), 0)
    )
    select
      (select count(*)::int from unbatched) as unbatched_items,
      (select floor(extract(epoch from (now() - min(paid_at))) / 86400)::int from unbatched) as unbatched_oldest_days,
      (select count(*)::int from purchasing_batches where status in ('open', 'purchasing')) as open_batches,
      (select floor(extract(epoch from (now() - min(opened_at))) / 86400)::int from purchasing_batches where status in ('open', 'purchasing')) as open_batch_age_days,
      (select count(*)::int from supplier_orders s
         where s.status <> 'pending'
           and exists (select 1 from purchasing_batch_items i where i.supplier_order_id = s.id and i.status <> 'cancelled')
           and (s.actual_goods_fen is null or s.actual_domestic_freight_fen is null)) as supplier_orders_missing_costs,
      (select count(*)::int from warehouse_items where status = 'qc_issue') as qc_issues,
      (select count(*)::int from order_items where fulfillment_status = 'awaiting_consolidation') as consolidation_items,
      (select coalesce(sum(weight_g), 0)::text from warehouse_items where status = 'ready') as consolidation_weight_g,
      (select count(*)::int from hauls
         where status in ('shipped', 'in_transit') and arrived_at is null
           and shipped_at < now() - make_interval(days => ${STALE_HAUL_DAYS})) as stale_hauls
  `);
  return {
    unbatchedItems: row?.unbatched_items ?? 0,
    unbatchedOldestDays: row?.unbatched_oldest_days ?? null,
    openBatches: row?.open_batches ?? 0,
    openBatchAgeDays: row?.open_batch_age_days ?? null,
    supplierOrdersMissingCosts: row?.supplier_orders_missing_costs ?? 0,
    qcIssues: row?.qc_issues ?? 0,
    consolidationItems: row?.consolidation_items ?? 0,
    consolidationWeightG: Number(row?.consolidation_weight_g ?? 0),
    staleHauls: row?.stale_hauls ?? 0,
  };
}

/** Fulfillment detail of one order for the admin order page: per item batch lines, units, hauls; profit state. */
export async function getOrderFulfillment(order: { id: string; status: string }, itemIds: string[]) {
  const [batchLines, units] = await Promise.all([
    itemIds.length === 0
      ? []
      : db
          .select({
            orderItemId: schema.purchasingBatchItems.orderItemId,
            quantity: schema.purchasingBatchItems.quantity,
            status: schema.purchasingBatchItems.status,
            batchId: schema.purchasingBatches.id,
            batchCode: schema.purchasingBatches.code,
            supplierName: schema.suppliers.name,
            actualUnitCostFen: schema.purchasingBatchItems.actualUnitCostFen,
          })
          .from(schema.purchasingBatchItems)
          .innerJoin(schema.purchasingBatches, eq(schema.purchasingBatches.id, schema.purchasingBatchItems.batchId))
          .leftJoin(schema.supplierOrders, eq(schema.supplierOrders.id, schema.purchasingBatchItems.supplierOrderId))
          .leftJoin(schema.suppliers, eq(schema.suppliers.id, schema.supplierOrders.supplierId))
          .where(and(inArray(schema.purchasingBatchItems.orderItemId, itemIds), ne(schema.purchasingBatchItems.status, "cancelled")))
          .orderBy(asc(schema.purchasingBatches.code)),
    haulsForOrderItems(db, itemIds),
  ]);

  let profit: {
    frozen: boolean;
    recorded: boolean;
    incomplete: boolean;
    missing: string[];
    figures: { revenueCents: number; acquisitionCents: number; freightCents: number; servicesCents: number; otherCostsCents: number; grossProfitCents: number } | null;
  };
  if (order.status === "completed") {
    const [o] = await db.select().from(schema.orders).where(eq(schema.orders.id, order.id));
    const [ev] = await db
      .select({ data: schema.orderEvents.data })
      .from(schema.orderEvents)
      .where(and(eq(schema.orderEvents.orderId, order.id), eq(schema.orderEvents.toStatus, "completed")))
      .orderBy(desc(schema.orderEvents.createdAt))
      .limit(1);
    // The reopen note (type "note") carries the latest figures if the profit was re-opened.
    const [reopen] = await db
      .select({ data: schema.orderEvents.data })
      .from(schema.orderEvents)
      .where(and(eq(schema.orderEvents.orderId, order.id), eq(schema.orderEvents.type, "note"), sql`${schema.orderEvents.message} = 'Actual profit was re-opened and recomputed.'`))
      .orderBy(desc(schema.orderEvents.createdAt))
      .limit(1);
    const data = (reopen?.data ?? ev?.data) as { incomplete?: boolean; missing?: string[] } | null;
    const recorded = o?.actualGrossProfitCents !== null && o?.actualGrossProfitCents !== undefined;
    profit = {
      frozen: true,
      recorded,
      incomplete: data?.incomplete ?? true,
      missing: data?.missing ?? [],
      figures: recorded
        ? {
            revenueCents: o!.actualRevenueCents ?? 0,
            acquisitionCents: o!.actualAcquisitionCents ?? 0,
            freightCents: o!.actualFreightCents ?? 0,
            servicesCents: o!.actualServicesCents ?? 0,
            otherCostsCents: o!.actualOtherCostsCents ?? 0,
            grossProfitCents: o!.actualGrossProfitCents ?? 0,
          }
        : null,
    };
  } else {
    const live = await computeOrderActual(db, order.id);
    const data = actualEventData(live);
    profit = {
      frozen: false,
      recorded: live.recorded,
      incomplete: live.incomplete,
      missing: live.missing.map((m: MissingInput) => m.label),
      figures: data.actualProfit,
    };
  }
  return { batchLines, units, profit };
}
export type OrderFulfillment = Awaited<ReturnType<typeof getOrderFulfillment>>;
