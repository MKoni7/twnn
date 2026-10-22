import type { Metadata } from "next";
import { StoreShell } from "@/components/store/store-shell";
import { BRAND_NAME } from "@/lib/client/brand";

export const metadata: Metadata = {
  title: { default: BRAND_NAME, template: `%s | ${BRAND_NAME}` },
  description: "Browse lawful goods sourced from China, send an order request, and receive a confirmed quote before you pay.",
};

export default function StoreLayout({ children }: LayoutProps<"/">) {
  return <StoreShell>{children}</StoreShell>;
}
