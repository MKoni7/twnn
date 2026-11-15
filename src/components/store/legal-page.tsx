import type { ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

/** Shared shell for the draft policy pages (D-D6). No legal text beyond facts from the project docs. */
export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <article className="max-w-[65ch] pt-2 sm:pt-6">
      <h1 className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">{title}</h1>
      <Alert className="mt-6">
        <AlertTitle>Draft — pending owner review</AlertTitle>
        <AlertDescription>
          This page describes how the service works today. It has not been reviewed by the owner or a legal adviser and may change.
        </AlertDescription>
      </Alert>
      {/* Prose: ~65ch measure, relaxed leading, headings clearly above body text, links underlined in the brand ink. */}
      <div className="mt-10 space-y-4 leading-relaxed text-pretty text-muted-foreground [&_a]:font-medium [&_a]:text-foreground [&_a]:underline [&_a]:decoration-brand/60 [&_a]:underline-offset-4 [&_a:hover]:decoration-brand [&_h2]:mt-10 [&_h2]:scroll-mt-20 [&_h2]:text-xl [&_h2]:leading-snug [&_h2]:font-semibold [&_h2]:tracking-tight [&_h2]:text-balance [&_h2]:text-foreground [&_h2:first-child]:mt-0 [&_h3]:mt-6 [&_h3]:font-semibold [&_h3]:text-foreground [&_li]:pl-1 [&_strong]:font-semibold [&_strong]:text-foreground [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5 [&_ul]:marker:text-brand">
        {children}
      </div>
    </article>
  );
}
