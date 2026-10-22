"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/contracts/results";
import { ResultMessage } from "./action-form";
import { CheckField } from "./fields";

type TokenResult = { action: "regenerate"; path: string; emailed: boolean } | { action: "revoke"; revoked: number };
type Action = (prev: ActionResult<unknown> | null, formData: FormData) => Promise<ActionResult<TokenResult>>;

/**
 * Tracking link tools. Only hashes are stored, so the current link cannot be shown again: "Regenerate"
 * revokes it and displays the new link exactly once (and can email it to the customer).
 */
export function OrderTokenPanel({ orderId, number, hasActive, hasEmail, action }: { orderId: string; number: number; hasActive: boolean; hasEmail: boolean; action: Action }) {
  const [result, formAction, pending] = useActionState(action, null);
  const [copied, setCopied] = useState(false);
  const data = result?.ok ? result.data : null;
  const link = data?.action === "regenerate" ? `${window.location.origin}${data.path}` : null;

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {hasActive ? "One tracking link is active." : "No active tracking link: the customer's link returns a 404."} Links are stored hashed, so an existing link can only be replaced, not copied.
      </p>
      <form action={formAction} className="space-y-3">
        <input type="hidden" name="orderId" value={orderId} />
        <input type="hidden" name="number" value={number} />
        {hasEmail ? <CheckField label="Email the new link to the customer" name="sendEmail" /> : <p className="text-xs text-muted-foreground">No email on file: copy the link and send it manually.</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" name="action" value="regenerate" size="sm" variant="outline" disabled={pending}>
            Regenerate link
          </Button>
          <Button type="submit" name="action" value="revoke" size="sm" variant="destructive" disabled={pending || !hasActive}>
            Revoke link
          </Button>
        </div>
      </form>
      <ResultMessage result={result} success={data?.action === "revoke" ? `Revoked ${data.revoked} link(s).` : data?.emailed ? "New link generated and emailed." : "New link generated."} />
      {link ? (
        <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
          <p className="text-xs font-medium">Shown once. Copy it now.</p>
          <input readOnly value={link} aria-label="New tracking link" className="w-full rounded-md border bg-background px-2 py-1 font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={async () => {
              await navigator.clipboard.writeText(link);
              setCopied(true);
            }}
          >
            {copied ? "Copied" : "Copy link"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
