import type { Metadata } from "next";
import { ShopPage } from "@/components/store/shop-view";

export const metadata: Metadata = {
  title: "Shop",
  description: "Browse the catalogue. Prices are estimates until your quote is confirmed.",
};

export default function Page({ searchParams }: PageProps<"/shop">) {
  return <ShopPage mode={{ kind: "shop" }} searchParams={searchParams} />;
}
