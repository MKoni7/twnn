import type { Metadata } from "next";
import { Toaster } from "@/components/ui/sonner";
import { AnalyticsInit } from "@/components/store/analytics-init";
import { SiteFooter } from "@/components/store/site-footer";
import { SiteHeader } from "@/components/store/site-header";
import { BRAND_NAME } from "@/lib/client/brand";

export const metadata: Metadata = {
  title: { default: BRAND_NAME, template: `%s | ${BRAND_NAME}` },
  description: "Browse lawful goods sourced from China, send an order request, and receive a confirmed quote before you pay.",
};

export default function StoreLayout({ children }: LayoutProps<"/">) {
  return (
    <>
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
    </>
  );
}
