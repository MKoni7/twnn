import type { Metadata } from "next";
import { LegalPage } from "@/components/store/legal-page";

export const metadata: Metadata = { title: "Privacy (draft)" };

export default function Page() {
  return (
    <LegalPage title="Privacy">
      <h2>No customer accounts</h2>
      <p>You don&apos;t create an account. We create a customer record from the details you give us when you send a request, and you follow your order with a private tracking link.</p>
      <h2>What we collect</h2>
      <p>When you send an order request or an item request we ask for:</p>
      <ul>
        <li>your first and last name</li>
        <li>your phone number and/or email address</li>
        <li>your preferred contact method (SMS, WhatsApp or email)</li>
        <li>optionally, your Instagram username</li>
        <li>any notes, links or photos you choose to include</li>
      </ul>
      <h2>How we use it</h2>
      <p>We use these details to prepare and confirm your quote, to contact you about your order using the method you prefer, and to send transactional emails such as your tracking link. Payments are arranged manually, so we don&apos;t collect card details on this site.</p>
      <h2>Your wishlist and request cart</h2>
      <p>Your wishlist and request cart are stored in your own browser (local storage) as product identifiers and quantities. They are not sent to us until you submit a request.</p>
      <h2>Analytics</h2>
      <p>We measure how the site is used with analytics that run without cookies and do not include your name, email or phone number.</p>
      <h2>Deleting your details</h2>
      <p>To ask for your personal details to be deleted, contact us through the Request an Item form. Financial records of past orders are kept in anonymised form.</p>
    </LegalPage>
  );
}
