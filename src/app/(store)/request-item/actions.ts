"use server";

import { headers } from "next/headers";
import { fail, type ActionResult } from "@/contracts/results";
import { getClientIp } from "@/lib/request";
import { submitCustomRequest } from "@/server/services/custom-requests-public";

export async function submitCustomRequestAction(input: unknown): Promise<ActionResult<{ reference: string }>> {
  try {
    return await submitCustomRequest(input, { ip: getClientIp(await headers()) });
  } catch {
    return fail("INTERNAL", "We couldn't send your request. Please try again.");
  }
}
