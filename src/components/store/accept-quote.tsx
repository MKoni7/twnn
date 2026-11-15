"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { acceptQuoteAction } from "@/app/order/[number]/actions";
import { Button } from "@/components/ui/button";
import { PendingSpinner } from "./form-status";
import { track } from "./track";

/** Fires `order_tracking_viewed` (no properties: the URL carries the token, so nothing from it is sent). */
export function TrackingViewed() {
  useEffect(() => {
    track("order_tracking_viewed", {});
  }, []);
  return null;
}

/**
 * Accept button. The token is read from the current URL only at click time and is sent to the server action;
 * it is never rendered, stored, logged or put in another link.
 */
export function AcceptQuote({ orderNumber, revision }: { orderNumber: number; revision: number }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ text: string; reload: boolean } | null>(null);

  function accept() {
    setMessage(null);
    const token = new URLSearchParams(window.location.search).get("t") ?? "";
    startTransition(async () => {
      let res;
      try {
        res = await acceptQuoteAction({ orderNumber, token, revision });
      } catch {
        res = null;
      }
      if (res?.ok) {
        router.refresh();
        return;
      }
      const code = res?.error.code;
      if (code === "CONFLICT") setMessage({ text: "This quote was updated while you were viewing it. Reload to see the latest version.", reload: true });
      else if (code === "ILLEGAL_TRANSITION") setMessage({ text: "This quote can no longer be accepted. It may have expired. Reload to see its current state.", reload: true });
      else if (code === "RATE_LIMITED") setMessage({ text: "Too many attempts. Please wait a moment and try again.", reload: false });
      else setMessage({ text: "We couldn't accept the quote. Please try again.", reload: false });
    });
  }

  return (
    <div className="space-y-3">
      <Button type="button" size="lg" className="h-11 w-full gap-2 px-6 text-base sm:w-auto" onClick={accept} disabled={pending} aria-busy={pending || undefined}>
        {pending ? <PendingSpinner /> : null}
        {pending ? "Accepting…" : "Accept quote"}
      </Button>
      <p className="text-sm text-muted-foreground">Accepting confirms you want to go ahead at the quoted total. You&apos;ll then see payment instructions here.</p>
      <div role="alert" aria-live="assertive">
        {message ? (
          <p key={message.text} className="animate-enter rounded-lg border border-destructive/40 p-3 text-sm text-destructive">
            {message.text}{" "}
            {message.reload ? (
              <button type="button" className="underline underline-offset-4" onClick={() => router.refresh()}>
                Reload
              </button>
            ) : null}
          </p>
        ) : null}
      </div>
    </div>
  );
}
