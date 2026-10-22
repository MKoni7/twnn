import "server-only";
import type { PublicReviewActions } from "@/contracts/public-actions";
import { fail } from "@/contracts/results";

// PLACEHOLDER (M7 not built yet): exists only so the committed tracking-page action compiles. It stores
// nothing and always reports the feature as unavailable; replace with the real implementation in M7.
export const submitReview: PublicReviewActions["submitReview"] = async () => fail("UNAVAILABLE", "Reviews are not open yet.");
