"use client";

import { useActionState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/contracts/results";

type Action = (prev: ActionResult<unknown> | null, formData: FormData) => Promise<ActionResult<unknown>>;

/** Result banner used by every admin form: success message or the error with its field details. */
export function ResultMessage({ result, success }: { result: ActionResult<unknown> | null; success?: string }) {
  if (!result) return null;
  if (result.ok) return success ? <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">{success}</p> : null;
  const fields = Object.entries(result.error.fieldErrors ?? {});
  return (
    <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
      <p>{result.error.message}</p>
      {fields.length ? (
        <ul className="mt-1 list-disc pl-5">
          {fields.map(([name, msgs]) => (
            <li key={name}>
              {name === "_" ? "" : `${name}: `}
              {msgs.join(" ")}
            </li>
          ))}
        </ul>
      ) : null}
      {result.error.reference ? <p className="mt-1 text-xs">Reference {result.error.reference}</p> : null}
    </div>
  );
}

/** A form bound to a Server Action; shows pending state and the result. */
export function ActionForm({
  action,
  children,
  submitLabel = "Save",
  success = "Saved.",
  variant = "default",
  className,
  hideSubmit,
}: {
  action: Action;
  children?: ReactNode;
  submitLabel?: string;
  success?: string;
  variant?: "default" | "outline" | "destructive" | "secondary";
  className?: string;
  hideSubmit?: boolean;
}) {
  const [result, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className={className ?? "space-y-3"}>
      {children}
      <ResultMessage result={result} success={success} />
      {hideSubmit ? null : (
        <Button type="submit" variant={variant} size="sm" disabled={pending}>
          {pending ? "Working…" : submitLabel}
        </Button>
      )}
    </form>
  );
}
