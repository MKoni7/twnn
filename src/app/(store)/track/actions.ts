"use server";

import { headers } from "next/headers";
import { fail, type ActionResult } from "@/contracts/results";
import { getClientIp } from "@/lib/request";
import { requestTrackingLink } from "@/server/services/public-orders";

export async function requestTrackingLinkAction(input: unknown): Promise<ActionResult<{ sent: true }>> {
  try {
    return await requestTrackingLink(input, { ip: getClientIp(await headers()) });
  } catch {
    return fail("INTERNAL", "Something went wrong. Please try again.");
  }
}
