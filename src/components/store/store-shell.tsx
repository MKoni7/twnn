import type { ReactNode } from "react";
import { Toaster } from "@/components/ui/sonner";
import { AnalyticsInit } from "./analytics-init";
import { SiteFooter } from "./site-footer";
import { SiteHeader } from "./site-header";

/** Shared page chrome for the (store) group and /order. */
export function StoreShell({ children }: { children: ReactNode }) {
  return (
    // Geist is applied here: the root theme maps --font-sans to itself, so Tailwind's font-sans does not resolve (follow-up).
    <div className="flex flex-1 flex-col" style={{ fontFamily: "var(--font-geist-sans), ui-sans-serif, system-ui, sans-serif" }}>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-foreground focus:px-3 focus:py-2 focus:text-sm focus:text-background"
      >
        Skip to content
      </a>
      <SiteHeader />
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 pt-8 outline-none">
        {children}
      </main>
      <SiteFooter />
      <Toaster position="bottom-center" />
      <AnalyticsInit />
    </div>
  );
}
