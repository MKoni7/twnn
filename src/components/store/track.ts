"use client";

import type { AnalyticsEventName, AnalyticsEventProps } from "@/contracts/analytics";
import { publicEnv } from "@/lib/client/public-env";

/** Fire a storefront analytics event. No-op without a PostHog key; PostHog config sanitises properties again. */
export function track<E extends AnalyticsEventName>(event: E, props: AnalyticsEventProps<E>): void {
  if (!publicEnv.posthogKey) return;
  void import("posthog-js")
    .then(({ default: posthog }) => {
      if (posthog.__loaded) posthog.capture(event, props);
    })
    .catch(() => {});
}
