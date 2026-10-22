import "server-only";
import type { PublicCustomRequestActions } from "@/contracts/public-actions";
import { fail } from "@/contracts/results";

// PLACEHOLDER (M5 not built yet): exists only so the committed storefront action compiles. It stores
// nothing and always reports the feature as unavailable; replace with the real implementation in M5.
export const submitCustomRequest: PublicCustomRequestActions["submitCustomRequest"] = async () =>
  fail("UNAVAILABLE", "Item requests are not open yet. Please check back soon.");
