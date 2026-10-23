"use client";

import { useActionState, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/contracts/results";
import { ResultMessage } from "./action-form";
import { CheckField } from "./fields";

type TokenResult = { action: "regenerate"; path: string; emailed: boolean } | { action: "revoke"; revoked: number } | { action: "reveal"; path: string | null };
type Action = (prev: ActionResult<unknown> | null, formData: FormData) => Promise<ActionResult<TokenResult>>;

// window is undefined while the panel is server-rendered: the origin is empty there and filled in on hydration.
const noSubscribe = () => () => {};
const useOrigin = () => useSyncExternalStore(noSubscribe, () => window.location.origin, () => "");

/**
 * Tracking link tools. The current link is stored encrypted (D-D17) and revealed to admins only on demand, with an
 * audit entry (D-D22); links issued before encryption cannot be recovered and can only be replaced. "Regenerate"
 * revokes the active link.
 */
export function OrderTokenPanel({ orderId, number, hasActive, hasEmail, recoverable, action }: { orderId: string; number: number; hasActive: boolean; hasEmail: boolean; recoverable: boolean; action: Action }) {
  const [result, formAction, pending] = useActionState(action, null);
  const [copied, setCopied] = useState(false);
  const origin = useOrigin();
  const data = result?.ok ? result.data : null;
  const link = data?.action === "regenerate" ? `${origin}${data.path}` : null;
  const current = data?.action === "reveal" && data.path ? `${origin}${data.path}` : null;

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {hasActive ? "One tracking link is active." : "No active tracking link: the customer's link returns a 404."}{hasActive && !recoverable ? " It was issued before links were stored encrypted, so it can only be replaced, not copied." : ""}
      </p>
      {current ? (
        <div className="space-y-2 rounded-lg border p-3">
          <p className="text-xs font-medium">Current link (admins only)</p>
          <input readOnly value={current} aria-label="Current tracking link" className="w-full rounded-md border bg-background px-2 py-1 font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={async () => {
              await navigator.clipboard.writeText(current);
              setCopied(true);
            }}
          >
            {copied ? "Copied" : "Copy current link"}
          </Button>
        </div>
      ) : null}
      <form action={formAction} className="space-y-3">
        <input type="hidden" name="orderId" value={orderId} />
        <input type="hidden" name="number" value={number} />
        {hasEmail ? <CheckField label="Email the new link to the customer" name="sendEmail" /> : <p className="text-xs text-muted-foreground">No email on file: copy the link and send it manually.</p>}
        <div className="flex flex-wrap gap-2">
          {hasActive && recoverable ? (
            <Button type="submit" name="action" value="reveal" size="sm" variant="secondary" disabled={pending}>
              Show current link
            </Button>
          ) : null}
          <Button type="submit" name="action" value="regenerate" size="sm" variant="outline" disabled={pending}>
            Regenerate link
          </Button>
          <Button type="submit" name="action" value="revoke" size="sm" variant="destructive" disabled={pending || !hasActive}>
            Revoke link
          </Button>
        </div>
      </form>
      <ResultMessage result={result} success={data?.action === "revoke" ? `Revoked ${data.revoked} link(s).` : data?.action === "reveal" ? (data.path ? "Current link shown (logged)." : "The link can no longer be recovered.") : data?.emailed ? "New link generated and emailed." : "New link generated."} />
      {link ? (
        <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
          <p className="text-xs font-medium">New link. Copy it now.</p>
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
