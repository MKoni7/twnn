import type { Metadata } from "next";
import { StoreShell } from "@/components/store/store-shell";
import { BRAND_NAME } from "@/lib/client/brand";

export const metadata: Metadata = {
  title: { default: "Your order", template: `%s | ${BRAND_NAME}` },
  robots: { index: false, follow: false },
};

export default function OrderLayout({ children }: LayoutProps<"/order">) {
  return <StoreShell>{children}</StoreShell>;
}
