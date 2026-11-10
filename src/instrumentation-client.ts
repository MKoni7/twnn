import "./lib/client/zod-jitless"; // first: before any module can construct a zod schema
import { publicEnv } from "./lib/client/public-env";

// Disabled without NEXT_PUBLIC_SENTRY_DSN. PostHog is initialised by storefront code, never here.
// The SDK is loaded on demand so builds without a DSN do not ship it on every page (D-D33); with a DSN,
// errors thrown before the SDK has loaded (the first moments of the first page) are not reported.

type SentryModule = typeof import("@sentry/nextjs");
let sentry: SentryModule | undefined;

if (publicEnv.sentryDsn) {
  const dsn = publicEnv.sentryDsn;
  void Promise.all([import("@sentry/nextjs"), import("./lib/client/sentry-sanitize"), import("./lib/client/sentry-options")])
    .then(([Sentry, { sanitizeSentryEvent }, { SENTRY_DATA_COLLECTION }]) => {
      Sentry.init({
        dsn,
        dataCollection: { ...SENTRY_DATA_COLLECTION, httpBodies: [] },
        beforeSend: (event) => sanitizeSentryEvent(event),
        beforeSendTransaction: (event) => sanitizeSentryEvent(event),
        beforeBreadcrumb: (b) => (b.category === "ui.input" ? null : b),
      });
      sentry = Sentry;
    })
    .catch(() => {});
}

export function onRouterTransitionStart(...args: Parameters<SentryModule["captureRouterTransitionStart"]>): void {
  sentry?.captureRouterTransitionStart(...args);
}
