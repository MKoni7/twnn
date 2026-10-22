import "server-only";
import { after } from "next/server";
import { logger } from "@/lib/logger";

/**
 * Runs `work` after the response has been sent when inside a Next request (Server Action / Route Handler),
 * and inline otherwise (scripts, tests). Used where doing the work before responding would make the response
 * time reveal whether something matched (Track Order lookup). Failures are logged, never thrown.
 */
export async function afterResponse(label: string, work: () => Promise<void>): Promise<void> {
  const safe = async () => {
    try {
      await work();
    } catch (e) {
      logger.error("deferred work failed", { label, message: e instanceof Error ? e.message : "unknown" });
    }
  };
  try {
    after(safe);
  } catch {
    await safe();
  }
}
