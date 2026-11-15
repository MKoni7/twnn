import { CircleDollarSign, FileCheck, CircleCheck } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { IntroFact } from "@/components/store/form-intro";
import { RequestItemForm } from "@/components/store/request-item-form";
import { LIMITS } from "@/contracts/inputs";
import { listCategories } from "@/server/public";

export const metadata: Metadata = {
  title: "Request an Item",
  description: "Can't find what you want? Tell us about it and we will look for it.",
};

async function Form() {
  const categories = await listCategories();
  return (
    <RequestItemForm
      categories={categories}
      limits={{ images: LIMITS.imagesPerSubmissionMax, imageBytes: LIMITS.imageBytesMax, notes: LIMITS.noteMax }}
    />
  );
}

export default function Page() {
  return (
    <div className="max-w-2xl">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Request an Item</h1>
      <p className="mt-3 max-w-prose text-muted-foreground">Can&apos;t find what you are after? Tell us about it and add photos or a link if you have them.</p>
      <ul className="stagger mt-5 grid gap-3 text-sm sm:grid-cols-3">
        <IntroFact icon={CircleDollarSign}>Sending a request doesn&apos;t cost anything.</IntroFact>
        <IntroFact icon={CircleCheck}>It doesn&apos;t commit you to buy.</IntroFact>
        <IntroFact icon={FileCheck}>If we can source it, we&apos;ll come back to you with a confirmed quote.</IntroFact>
      </ul>
      <Suspense fallback={<p className="mt-8 text-muted-foreground">Loading the form…</p>}>
        <Form />
      </Suspense>
    </div>
  );
}
