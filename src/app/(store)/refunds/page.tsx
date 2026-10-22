import type { Metadata } from "next";
import { LegalPage } from "@/components/store/legal-page";

export const metadata: Metadata = { title: "Refunds and cancellations (draft)" };

export default function Page() {
  return (
    <LegalPage title="Refunds and cancellations">
      <h2>Before you pay</h2>
      <p>Cancellation is free at any point before payment.</p>
      <h2>After you pay</h2>
      <ul>
        <li>Items we have not yet purchased from the supplier are refunded in full.</li>
        <li>Items that have already been purchased are handled case by case, depending on whether the supplier accepts returns.</li>
      </ul>
      <h2>Taxes and duties</h2>
      <p>Taxes or import duties, if any apply, are shown in your confirmed quote.</p>
    </LegalPage>
  );
}
