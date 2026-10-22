import type { Metadata } from "next";
import { TrackForm } from "@/components/store/track-form";

export const metadata: Metadata = { title: "Track your order", robots: { index: false } };

export default function Page() {
  return (
    <div className="max-w-xl">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Track your order</h1>
      <p className="mt-3 text-muted-foreground">
        Enter your order number and the email address you used. If they match, we&apos;ll email you your private tracking link. You can also use the link from your original confirmation email.
      </p>
      <TrackForm />
    </div>
  );
}
