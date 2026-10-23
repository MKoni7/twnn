import "server-only";
import { z } from "zod";
import { CUSTOM_REQUEST_STATUS, REVIEW_STATUS } from "@/contracts/enums";

// Admin-only input schemas for Custom Requests, Customers and Reviews that the frozen contracts do not
// cover (D-D16: admin-only schemas may live in src/server/services).

export const ADMIN_LIST_PAGE_SIZE = 25;

const page = z.coerce.number().int().min(1).max(1000).catch(1).default(1);

/** URL search params of /admin/custom-requests; unknown values fall back to defaults. */
export const CustomRequestListQuery = z.object({
  status: z.enum(["all", ...CUSTOM_REQUEST_STATUS.values]).catch("all").default("all"),
  q: z.string().trim().max(100).optional(),
  page,
});
export type CustomRequestListQuery = z.infer<typeof CustomRequestListQuery>;

export const CustomerListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  page,
});
export type CustomerListQuery = z.infer<typeof CustomerListQuery>;

export const ReviewListQuery = z.object({
  status: z.enum(REVIEW_STATUS.values).catch("pending").default("pending"),
  page,
});
export type ReviewListQuery = z.infer<typeof ReviewListQuery>;

export const ModerateReviewInput = z.strictObject({
  id: z.uuid(),
  decision: z.enum(["approve", "reject"]),
});
