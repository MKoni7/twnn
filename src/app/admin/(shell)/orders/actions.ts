"use server";

import type { ActionResult } from "@/contracts/results";
import { runAdminAction } from "@/server/admin-action";
import {
  addOrderNote,
  cancelItem,
  cancelOrder,
  confirmQuote,
  recordAcceptance,
  recordPayment,
  resendOrderEmail,
  retryFailedEmail,
  setDeliveryMethod,
  tokenAction,
  transitionOrder,
  updateQuote,
  type TokenActionResult,
} from "@/server/services/orders-admin";
import { reopenOrderProfit } from "@/server/services/order-profit";
import { bool, nullStr, num, optStr, str } from "../../_lib/form";

// Every action: requireAdmin() (inside runAdminAction) -> service (parses with the contract schema) -> revalidate.
// FormData only carries what the admin typed; the services ignore anything else and recompute server-side.

type Prev = ActionResult<unknown> | null;

/** Revalidate the order page, the list and the dashboard. */
const paths = (fd: FormData) => {
  const n = Number(str(fd, "number"));
  return [...(Number.isInteger(n) && n > 0 ? [`/admin/orders/${n}`] : []), "/admin/orders", "/admin"];
};

export async function saveQuoteAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const lines: unknown[] = [];
  for (let i = 0; i < 50; i++) {
    const id = str(fd, `line.${i}.id`);
    if (!id) continue;
    lines.push({ orderItemId: id, quantity: num(fd, `line.${i}.qty`), unitPrice: nullStr(fd, `line.${i}.price`), remove: bool(fd, `line.${i}.remove`) });
  }
  const adjustments: unknown[] = [];
  for (let i = 0; i < 20; i++) {
    const reason = str(fd, `adj.${i}.reason`);
    const amount = str(fd, `adj.${i}.amount`);
    if (!reason && !amount) continue;
    adjustments.push({ kind: str(fd, `adj.${i}.kind`) || "fee", amount, reason, customerVisible: true });
  }
  return runAdminAction(
    (admin) =>
      updateQuote(admin, {
        orderId: str(fd, "orderId"),
        expectedRevision: num(fd, "expectedRevision"),
        lines,
        shippingClass: str(fd, "shippingClass"),
        logistics: str(fd, "logistics"),
        priorityRouteCost: nullStr(fd, "priorityRouteCost"),
        priorityMultiplier: nullStr(fd, "priorityMultiplier"),
        adjustments,
        adminNotes: optStr(fd, "adminNotes"),
      }),
    { paths: paths(fd) },
  );
}

export async function confirmQuoteAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  return runAdminAction((admin) => confirmQuote(admin, { orderId: str(fd, "orderId"), expectedRevision: num(fd, "expectedRevision"), sendEmail: bool(fd, "sendEmail") }), { paths: paths(fd) });
}

export async function recordAcceptanceAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  return runAdminAction((admin) => recordAcceptance(admin, { orderId: str(fd, "orderId"), revision: num(fd, "revision"), note: str(fd, "note") }), { paths: paths(fd) });
}

export async function recordPaymentAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  return runAdminAction(
    (admin) =>
      recordPayment(admin, {
        orderId: str(fd, "orderId"),
        amount: str(fd, "amount"),
        method: str(fd, "method"),
        reference: optStr(fd, "reference"),
        notes: optStr(fd, "notes"),
        sendEmail: bool(fd, "sendEmail"),
      }),
    { paths: paths(fd) },
  );
}

export async function addNoteAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  return runAdminAction(
    (admin) => addOrderNote(admin, { orderId: str(fd, "orderId"), message: str(fd, "message"), customerVisible: bool(fd, "customerVisible"), sendEmail: bool(fd, "sendEmail") }),
    { paths: paths(fd) },
  );
}

export async function cancelOrderAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  return runAdminAction((admin) => cancelOrder(admin, { orderId: str(fd, "orderId"), reason: str(fd, "reason"), sendEmail: bool(fd, "sendEmail") }), { paths: paths(fd) });
}

export async function transitionAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  return runAdminAction(
    (admin) => transitionOrder(admin, { orderId: str(fd, "orderId"), action: str(fd, "action"), sendEmail: bool(fd, "sendEmail"), allowIncomplete: bool(fd, "allowIncomplete") }),
    { paths: paths(fd) },
  );
}

export async function cancelItemAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  return runAdminAction((admin) => cancelItem(admin, { orderItemId: str(fd, "orderItemId"), reason: str(fd, "reason"), refundAmount: nullStr(fd, "refundAmount") }), { paths: paths(fd) });
}

export async function deliveryMethodAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  return runAdminAction((admin) => setDeliveryMethod(admin, { orderId: str(fd, "orderId"), deliveryMethod: str(fd, "deliveryMethod") }), { paths: paths(fd) });
}

/** Regenerate returns the new path once; the page shows it and never stores it. */
export async function tokenActionAction(_prev: Prev, fd: FormData): Promise<ActionResult<TokenActionResult>> {
  return runAdminAction((admin) => tokenAction(admin, { orderId: str(fd, "orderId"), action: str(fd, "action"), sendEmail: bool(fd, "sendEmail") }), { paths: paths(fd) });
}

export async function resendEmailAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  return runAdminAction((admin) => resendOrderEmail(admin, { orderId: str(fd, "orderId"), template: str(fd, "template") }), { paths: paths(fd) });
}

export async function retryEmailAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  return runAdminAction((admin) => retryFailedEmail(admin, { emailLogId: str(fd, "emailLogId") }), { paths: paths(fd) });
}

/** Re-opens a completed order's frozen actual profit (audit-logged order.reopen_profit). */
export async function reopenProfitAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  return runAdminAction((admin) => reopenOrderProfit(admin, { orderId: str(fd, "orderId"), reason: str(fd, "reason") }), { paths: paths(fd) });
}
