import type { BudgetBucket, CustomRequestStatus } from "@/contracts/enums";

export const REQUEST_STATUS_LABEL: Record<CustomRequestStatus, string> = {
  new: "New",
  reviewing: "Reviewing",
  need_more_info: "Need more info",
  found_option: "Found option",
  accepted: "Accepted",
  cannot_source: "Cannot source",
  converted: "Converted",
  closed: "Closed",
};

export const BUDGET_LABEL: Record<BudgetBucket, string> = {
  under_50: "Under $50",
  "50_100": "$50 to $100",
  "100_150": "$100 to $150",
  "150_250": "$150 to $250",
  "250_plus": "$250 or more",
  no_strict: "No strict budget",
};

export const FIT_LABEL: Record<string, string> = {
  runs_small: "Runs small",
  true_to_size: "True to size",
  runs_large: "Runs large",
  not_applicable: "Not applicable",
};

/** Admin-only URL for a private-bucket photo (redirects to a short-lived signed URL, admins only). */
export const privateImageUrl = (key: string, width: 400 | 800 | 1600 = 800) => `/api/files/private/${key}/${width}.webp`;
