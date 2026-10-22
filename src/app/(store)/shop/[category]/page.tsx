import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ShopPage } from "@/components/store/shop-view";

async function CategoryShop({ params, searchParams }: PageProps<"/shop/[category]">) {
  const { category } = await params;
  if (!/^[a-z0-9-]{1,80}$/.test(category)) notFound();
  return <ShopPage mode={{ kind: "category", slug: category }} searchParams={searchParams} />;
}

export default function Page(props: PageProps<"/shop/[category]">) {
  return (
    <Suspense fallback={<h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Shop</h1>}>
      <CategoryShop {...props} />
    </Suspense>
  );
}
