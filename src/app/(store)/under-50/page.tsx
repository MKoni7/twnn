import type { Metadata } from "next";
import { ShopPage } from "@/components/store/shop-view";

export const metadata: Metadata = {
  title: "Under $50",
  description: "Items with an estimated price under $50, before logistics.",
};

export default function Page({ searchParams }: PageProps<"/under-50">) {
  return <ShopPage mode={{ kind: "under" }} searchParams={searchParams} />;
}
