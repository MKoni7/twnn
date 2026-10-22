import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { getStorefrontSettings } from "@/server/public";

export const metadata: Metadata = {
  title: "How it works",
  description: "From request to quote, payment, purchasing, warehouse, shipping and tracking: how the service works.",
};

const STEPS = [
  {
    title: "Choose what you want",
    text: "Browse the catalogue and pick a quality option, size, colour and quantity. If you can't find an item, use Request an Item and tell us what you are after.",
  },
  {
    title: "Send an order request",
    text: "Add items to your request and send it with your contact details. This is a request, not a purchase: nothing is charged and nothing is bought yet.",
  },
  {
    title: "Receive your confirmed quote",
    text: "We check availability and prices, then confirm a quote for your request. You'll find it on your private tracking page, and you can ask us questions before deciding.",
  },
  {
    title: "Accept and pay",
    text: "If the quote works for you, accept it on your tracking page and pay by Interac e-Transfer or cash. We confirm on the same page once your payment is recorded.",
  },
  {
    title: "Purchasing batches",
    text: "Standard orders are consolidated into regular China purchasing batches, typically every 7–14 days, to help keep shipping costs lower.",
  },
  {
    title: "China warehouse",
    text: "Your items are received at our China warehouse and checked. Each item in your order is tracked separately, so some items may arrive before others.",
  },
  {
    title: "Consolidated international shipping",
    text: "Items that are ready are packed together into an international shipment. Once it ships, the shipping tracking number appears on your tracking page.",
  },
  {
    title: "Pickup or delivery",
    text: "When your items have arrived, we contact you using your preferred method to arrange pickup or delivery.",
  },
] as const;

const FAQ = [
  {
    q: "Do I need an account?",
    a: "No. There are no customer accounts. When you send a request you get a private tracking link, and that link is how you follow your order and accept your quote. Keep it somewhere safe: anyone with the link can view the order.",
  },
  {
    q: "Is the price I see the final price?",
    a: "No. Prices in the catalogue are estimates. Pricing and availability are confirmed before payment, and the price in your confirmed quote is the one you pay.",
  },
  {
    q: "What is the logistics estimate?",
    a: "It's the estimated cost of getting your items from China to you, shown separately from the item price. On a product page it covers one item on its own. For your request we estimate logistics once for the whole order, so a combined order can differ from the sum of single-item estimates. The final amount is confirmed in your quote.",
  },
  {
    q: "What does Quality Verified mean?",
    a: "This exact product or source has previously been ordered and personally inspected. The badge only appears when that is true for the product.",
  },
  {
    q: "Are taxes or duties included?",
    a: "Taxes or import duties, if any apply, are shown in your confirmed quote.",
  },
  {
    q: "How long does it take?",
    a: "Orders are purchased in batches roughly every 7–14 days, and we can sometimes buy earlier. International transit time depends on the shipping route, so we don't promise a delivery date. Your tracking page shows where each item is.",
  },
  {
    q: "Can I cancel?",
    a: "Yes. Cancellation before payment is free. See the refunds and cancellations page for what happens after payment.",
  },
] as const;

async function PickupNote() {
  const { pickupDeliveryNote } = await getStorefrontSettings();
  if (!pickupDeliveryNote) return null;
  return <p className="mt-6 max-w-2xl text-sm text-muted-foreground">{pickupDeliveryNote}</p>;
}

export default function Page() {
  return (
    <>
      <header className="max-w-2xl">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-5xl">How it works</h1>
        <p className="mt-4 text-lg text-muted-foreground">
          This is a request-and-quote service, not an instant checkout. You tell us what you want, we confirm the price, and you decide.
        </p>
      </header>

      <ol className="mt-12 max-w-2xl space-y-8">
        {STEPS.map((s, i) => (
          <li key={s.title} className="grid grid-cols-[2.5rem_1fr] gap-x-3 border-t border-border pt-5">
            <span className="text-sm text-muted-foreground" aria-hidden>
              {String(i + 1).padStart(2, "0")}
            </span>
            <div>
              <h2 className="font-medium tracking-tight">
                <span className="sr-only">Step {i + 1}: </span>
                {s.title}
              </h2>
              <p className="mt-1.5 text-muted-foreground">{s.text}</p>
            </div>
          </li>
        ))}
      </ol>
      <Suspense fallback={null}>
        <PickupNote />
      </Suspense>

      <section aria-labelledby="faq-heading" className="mt-16 max-w-2xl">
        <h2 id="faq-heading" className="text-2xl font-semibold tracking-tight">
          Questions
        </h2>
        <div className="mt-4 divide-y divide-border border-y border-border">
          {FAQ.map((f) => (
            <details key={f.q} className="group py-4">
              <summary className="cursor-pointer list-none rounded-sm font-medium outline-none marker:hidden focus-visible:ring-3 focus-visible:ring-ring/60 [&::-webkit-details-marker]:hidden">
                <span className="mr-2 inline-block text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden>
                  ›
                </span>
                {f.q}
              </summary>
              <p className="mt-2 pl-5 text-muted-foreground">{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      <div className="mt-12 flex flex-wrap gap-3">
        <Link href="/shop" className={cn(buttonVariants({ size: "lg" }), "h-11 px-6 text-base")}>
          Browse the shop
        </Link>
        <Link href="/request-item" className={cn(buttonVariants({ variant: "outline", size: "lg" }), "h-11 px-6 text-base")}>
          Request an Item
        </Link>
      </div>
    </>
  );
}
