"use client";

import { useEffect } from "react";
import { initAnalytics } from "@/lib/client/analytics";

/** Initialises cookieless PostHog on the storefront only (never mounted in admin). */
export function AnalyticsInit() {
  useEffect(() => {
    void initAnalytics().catch(() => {});
  }, []);
  return null;
}
