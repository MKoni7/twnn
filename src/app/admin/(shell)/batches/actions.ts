"use server";

import { redirect } from "next/navigation";
import type { ActionResult } from "@/contracts/results";
import { runAdminAction } from "@/server/admin-action";
import { addItemsToBatch, createBatch, moveBatchItem, removeBatchItem, transitionBatch, updateBatch, updateSupplierOrder } from "@/server/services/batches-admin";
import { bool, nullStr, num, optStr, str } from "../../_lib/form";

// requireAdmin() runs inside runAdminAction; the services parse the input with the contract schemas.

type Prev = ActionResult<unknown> | null;

const batchPaths = (id: string) => [`/admin/batches/${id}`, "/admin/batches", "/admin"];

export async function createBatchAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const result = await runAdminAction((admin) => createBatch(admin, { code: optStr(fd, "code"), notes: optStr(fd, "notes") }), { paths: ["/admin/batches", "/admin"] });
  if (result.ok) redirect(`/admin/batches/${result.data.id}`);
  return result;
}

/** Form fields `item.{i}.id`, `item.{i}.qty`, `item.{i}.take` (checked rows only). */
export async function addItemsAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const items: unknown[] = [];
  for (let i = 0; i < 200; i++) {
    const id = str(fd, `item.${i}.id`);
    if (!id || !bool(fd, `item.${i}.take`)) continue;
    items.push({ orderItemId: id, quantity: num(fd, `item.${i}.qty`) });
  }
  const batchId = str(fd, "batchId");
  return runAdminAction((admin) => addItemsToBatch(admin, { batchId, items }), { paths: [...batchPaths(batchId), "/admin/orders"] });
}

export async function updateBatchAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const id = str(fd, "id");
  return runAdminAction((admin) => updateBatch(admin, { id, actualCnyToCadRate: nullStr(fd, "actualCnyToCadRate"), notes: optStr(fd, "notes") }), { paths: batchPaths(id) });
}

export async function transitionBatchAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const id = str(fd, "id");
  return runAdminAction((admin) => transitionBatch(admin, { id, to: str(fd, "to") }), { paths: batchPaths(id) });
}

/** Form fields `line.{i}.id` and `line.{i}.cost` for the supplier order's batch lines. */
export async function updateSupplierOrderAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const itemCosts: unknown[] = [];
  for (let i = 0; i < 200; i++) {
    const id = str(fd, `line.${i}.id`);
    if (!id) continue;
    itemCosts.push({ batchItemId: id, actualUnitCostCny: nullStr(fd, `line.${i}.cost`) });
  }
  const batchId = str(fd, "batchId");
  return runAdminAction(
    (admin) =>
      updateSupplierOrder(admin, {
        id: str(fd, "id"),
        platformOrderRef: optStr(fd, "platformOrderRef"),
        actualGoodsCny: nullStr(fd, "actualGoodsCny"),
        actualDomesticFreightCny: nullStr(fd, "actualDomesticFreightCny"),
        allocationMethod: str(fd, "allocationMethod"),
        status: str(fd, "status"),
        notes: optStr(fd, "notes"),
        itemCosts,
      }),
    { paths: [...batchPaths(batchId), "/admin/warehouse", "/admin/orders"] },
  );
}

export async function moveBatchItemAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const batchId = str(fd, "batchId");
  return runAdminAction((admin) => moveBatchItem(admin, { batchItemId: str(fd, "batchItemId"), supplierId: str(fd, "supplierId") }), { paths: batchPaths(batchId) });
}

export async function removeBatchItemAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const batchId = str(fd, "batchId");
  return runAdminAction((admin) => removeBatchItem(admin, { batchItemId: str(fd, "batchItemId") }), { paths: [...batchPaths(batchId), "/admin/orders"] });
}
