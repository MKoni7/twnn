import "./lib/client/zod-jitless"; // first: before any module can construct a zod schema
import * as Sentry from "@sentry/nextjs";
import { sanitizeSentryEvent } from "./lib/client/sentry-sanitize";
import { SENTRY_DATA_COLLECTION } from "./lib/client/sentry-options";
import { publicEnv } from "./lib/client/public-env";

// Disabled without NEXT_PUBLIC_SENTRY_DSN. PostHog is initialised by storefront code, never here.
if (publicEnv.sentryDsn) {
  Sentry.init({
    dsn: publicEnv.sentryDsn,
    dataCollection: { ...SENTRY_DATA_COLLECTION, httpBodies: [] },
    beforeSend: (event) => sanitizeSentryEvent(event),
    beforeSendTransaction: (event) => sanitizeSentryEvent(event),
    beforeBreadcrumb: (b) => (b.category === "ui.input" ? null : b),
  });
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
