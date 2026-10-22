import type { Metadata } from "next";
import { LegalPage } from "@/components/store/legal-page";

export const metadata: Metadata = { title: "Terms (draft)" };

export default function Page() {
  return (
    <LegalPage title="Terms">
      <h2>How the service works</h2>
      <p>This is a request-and-quote sourcing service. Sending an order request does not buy anything and does not oblige you to pay. A request becomes an order only when you accept the confirmed quote.</p>
      <h2>Prices</h2>
      <p>Prices on the site are estimates in Canadian dollars. Logistics is estimated separately. Pricing and availability are confirmed in your quote before payment. Taxes or import duties, if any apply, are shown in your confirmed quote.</p>
      <h2>Payment</h2>
      <p>Payment is made manually, by Interac e-Transfer or cash, after you accept a quote. We confirm on your tracking page once it has been received.</p>
      <h2>Tracking links</h2>
      <p>Your order is accessed through a private tracking link. Anyone who has the link can view the order, so please keep it private.</p>
      <h2>Lawful goods only</h2>
      <p>We only source lawful goods: unbranded items and legitimate branded items. We do not source counterfeit-branded goods, and we may decline any request.</p>
      <h2>Cancellations and refunds</h2>
      <p>See the refunds and cancellations page.</p>
    </LegalPage>
  );
}
