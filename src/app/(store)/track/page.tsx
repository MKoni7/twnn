import { Link2, Mail } from "lucide-react";
import type { Metadata } from "next";
import { IntroFact } from "@/components/store/form-intro";
import { TrackForm } from "@/components/store/track-form";

export const metadata: Metadata = { title: "Track your order", robots: { index: false } };

export default function Page() {
  return (
    <div className="max-w-xl">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Track your order</h1>
      <p className="mt-3 max-w-prose text-muted-foreground">Enter your order number and the email address you used.</p>
      <ul className="stagger mt-5 grid gap-3 text-sm">
        <IntroFact icon={Mail}>If they match, we&apos;ll email you your private tracking link.</IntroFact>
        <IntroFact icon={Link2}>You can also use the link from your original confirmation email.</IntroFact>
      </ul>
      <TrackForm />
    </div>
  );
}
