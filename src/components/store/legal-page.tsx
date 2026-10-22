import type { ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

/** Shared shell for the draft policy pages (D-D6). No legal text beyond facts from the project docs. */
export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <article className="max-w-2xl">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
      <Alert className="mt-6">
        <AlertTitle>Draft — pending owner review</AlertTitle>
        <AlertDescription>
          This page describes how the service works today. It has not been reviewed by the owner or a legal adviser and may change.
        </AlertDescription>
      </Alert>
      <div className="mt-8 space-y-4 text-muted-foreground [&_h2]:mt-8 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:tracking-tight [&_h2]:text-foreground [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5">
        {children}
      </div>
    </article>
  );
}
