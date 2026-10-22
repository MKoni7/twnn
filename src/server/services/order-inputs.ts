import "server-only";
import { z } from "zod";
import { ORDER_STATUS } from "@/contracts/enums";

// Admin-only input schemas for the Orders screens that the frozen contracts do not cover
// (D-D16: admin-only schemas may live in src/server/services).

export const RESENDABLE_EMAILS = ["order_request_received", "quote_confirmed", "payment_received", "order_ready"] as const;

export const ResendOrderEmailInput = z.strictObject({
  orderId: z.uuid(),
  template: z.enum(RESENDABLE_EMAILS),
});

export const RetryFailedEmailInput = z.strictObject({ emailLogId: z.uuid() });

export const ORDER_TABS = ["all", ...ORDER_STATUS.values, "in_fulfillment"] as const;
export type OrderTab = (typeof ORDER_TABS)[number];

export const ORDER_PAGE_SIZE = 25;

/** URL search params of /admin/orders. Unknown values fall back to defaults so shared links never 400. */
export const OrderListQuery = z.object({
  tab: z.enum(ORDER_TABS).catch("all").default("all"),
  q: z.string().trim().max(100).optional(),
  shipping: z.enum(["standard", "priority"]).optional().catch(undefined),
  urgent: z.literal("1").optional().catch(undefined),
  /** Quotes expiring within 48 hours. */
  expiring: z.literal("1").optional().catch(undefined),
  /** Quotes already expired (status quote_expired, or quote_confirmed past its expiry). */
  expired: z.literal("1").optional().catch(undefined),
  emailFailed: z.literal("1").optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(1000).catch(1).default(1),
});
export type OrderListQuery = z.infer<typeof OrderListQuery>;
