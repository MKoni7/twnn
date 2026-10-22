import * as Sentry from "@sentry/nextjs";
import { sanitizeSentryEvent } from "./lib/client/sentry-sanitize";
import { SENTRY_DATA_COLLECTION } from "./lib/client/sentry-options";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // Fail fast on missing/invalid required environment (names only in the error).
    const { serverEnv } = await import("./lib/env");
    const env = serverEnv();
    if (env.SENTRY_DSN) {
      Sentry.init({
        dsn: env.SENTRY_DSN,
        environment: env.APP_ENV,
        dataCollection: { ...SENTRY_DATA_COLLECTION, httpBodies: [] },
        beforeSend: (event) => sanitizeSentryEvent(event),
        beforeSendTransaction: (event) => sanitizeSentryEvent(event),
      });
    }
  }
}

export const onRequestError = Sentry.captureRequestError;
