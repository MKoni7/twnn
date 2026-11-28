"use server";

import { redirect } from "next/navigation";
import type { ActionResult } from "@/contracts/results";
import { runAdminAction } from "@/server/admin-action";
import * as svc from "@/server/services/imports";

// Every action: requireAdmin() (inside runAdminAction) -> service (Zod parse, transaction, audit) ->
// revalidate the "catalogue" cache tag. The client calls these directly (not as <form action>) so the
// review table can update rows in place and the publish loop can run chunk by chunk.

const TAGS = { tags: ["catalogue"] };

export async function editRowAction(input: unknown): Promise<ActionResult<{ status: string; issues: svc.RowView["issues"] }>> {
  return runAdminAction((admin) => svc.editRow(admin, input), { paths: ["/admin/imports"] });
}

export async function mapValueAction(input: unknown): Promise<ActionResult<{ rows: number }>> {
  return runAdminAction((admin) => svc.mapValue(admin, input));
}

export async function selectRowsAction(input: unknown): Promise<ActionResult<{ changed: number }>> {
  return runAdminAction((admin) => svc.setRowsSelected(admin, input));
}

export async function selectAllValidAction(input: unknown): Promise<ActionResult<{ changed: number }>> {
  return runAdminAction((admin) => svc.setAllValidSelected(admin, input));
}

export async function revalidateBatchAction(input: unknown): Promise<ActionResult<{ changed: number }>> {
  return runAdminAction((admin) => svc.revalidateBatch(admin, input));
}

/** One chunk of <= 50 rows; the client loops until `done`. Product pages and the storefront cache are refreshed each time. */
export async function publishChunkAction(input: unknown): Promise<ActionResult<svc.PublishSummary>> {
  return runAdminAction((admin) => svc.publishChunk(admin, input), { ...TAGS, paths: ["/admin/products"] });
}

/** AI name/size suggestions (D-D35): a few rows per call; the client loops until `done`. */
export async function suggestChunkAction(input: unknown): Promise<ActionResult<svc.SuggestSummary>> {
  return runAdminAction((admin) => svc.suggestChunk(admin, input), { paths: ["/admin/imports"] });
}

/** One name and/or size preset applied to a list of rows. */
export async function groupColourwaysAction(input: unknown): Promise<ActionResult<{ rows: number }>> {
  return runAdminAction((admin) => svc.groupColourways(admin, input), { paths: ["/admin/imports"] });
}

export async function quickFillAction(input: unknown): Promise<ActionResult<{ rows: number }>> {
  return runAdminAction((admin) => svc.quickFill(admin, input), { paths: ["/admin/imports"] });
}

/** <form action> variant (useActionState signature): discards the batch and returns to the list. */
export async function discardBatchAction(_prev: ActionResult<unknown> | null, fd: FormData): Promise<ActionResult<unknown>> {
  const batchId = fd.get("batchId");
  const result = await runAdminAction(async (admin) => {
    await svc.discardBatch(admin, { batchId });
    return null;
  });
  if (result.ok) redirect("/admin/imports");
  return result;
}

export async function deleteRowAction(input: unknown): Promise<ActionResult<void>> {
  return runAdminAction((admin) => svc.deleteRow(admin, input), { paths: ["/admin/imports"] });
}

/** Trash button in the imports list (bound to the batch on the server); stays on the list. */
export async function discardBatchFromListAction(batchId: string): Promise<ActionResult<void>> {
  return runAdminAction((admin) => svc.discardBatch(admin, { batchId }), { paths: ["/admin/imports"] });
}
