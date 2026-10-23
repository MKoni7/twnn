"use server";

import type { ActionResult } from "@/contracts/results";
import { runAdminAction } from "@/server/admin-action";
import { moderateReview } from "@/server/services/reviews-admin";
import { str } from "../../_lib/form";

type Prev = ActionResult<unknown> | null;

/** Approve or reject; the storefront review lists and summaries are tagged "reviews" / "catalogue". */
export async function moderateReviewAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  return runAdminAction((admin) => moderateReview(admin, { id: str(fd, "id"), decision: str(fd, "decision") }), { paths: ["/admin/reviews", "/admin"], tags: ["reviews", "catalogue"] });
}
