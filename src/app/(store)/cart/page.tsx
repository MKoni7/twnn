import type { Metadata } from "next";
import { Suspense } from "react";
import { CartView } from "@/components/store/cart-view";
import { LIMITS } from "@/contracts/inputs";
import { getStorefrontSettings } from "@/server/public";

export const metadata: Metadata = { title: "Your request", robots: { index: false } };

async function Cart() {
  const settings = await getStorefrontSettings();
  return <CartView taxNote={settings.taxNote} quantityMax={LIMITS.quantityMax} noteMax={LIMITS.noteMax} />;
}

export default function Page() {
  return (
    <>
      <h1 className="mb-8 text-3xl font-semibold tracking-tight sm:text-4xl">Your request</h1>
      <Suspense fallback={<p className="text-muted-foreground">Loading your request…</p>}>
        <Cart />
      </Suspense>
    </>
  );
}
