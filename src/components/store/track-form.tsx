"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { requestTrackingLinkAction } from "@/app/(store)/track/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { mapFieldErrors } from "./contact-validation";
import { FormSuccess, PendingSpinner } from "./form-status";
import { TurnstileWidget } from "./turnstile-widget";

export const TRACK_CONFIRMATION = "If that order number and email match, we've emailed the tracking link.";

export function TrackForm() {
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [widgetKey, setWidgetKey] = useState(0);
  const [pending, startTransition] = useTransition();
  const status = useRef<HTMLDivElement>(null);

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const orderNumber = Number.parseInt(String(data.get("orderNumber") ?? ""), 10);
    const email = String(data.get("email") ?? "").trim();
    const turnstileToken = String(data.get("turnstileToken") ?? "");
    const next: Record<string, string> = {};
    if (!Number.isInteger(orderNumber) || orderNumber < 1001) next.orderNumber = "Enter your order number (it starts at 1001).";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) next.email = "Enter a valid email address.";
    setFields(next);
    setError(null);
    if (Object.keys(next).length > 0) {
      requestAnimationFrame(() => document.getElementById(next.orderNumber ? "t-number" : "t-email")?.focus());
      return;
    }
    if (!turnstileToken) return setError("Please complete the verification check, then try again.");
    startTransition(async () => {
      let res;
      try {
        res = await requestTrackingLinkAction({ orderNumber, email, turnstileToken });
      } catch {
        res = null;
      }
      if (res?.ok) {
        setDone(true);
        requestAnimationFrame(() => status.current?.focus());
        return;
      }
      setWidgetKey((k) => k + 1);
      if (res) {
        setFields(mapFieldErrors(res.error.fieldErrors));
        setError(res.error.message);
      } else setError("Something went wrong. Please try again.");
    });
  }

  if (done) {
    return (
      <FormSuccess ref={status} className="mt-8">
        <p>{TRACK_CONFIRMATION}</p>
      </FormSuccess>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="mt-8 space-y-5 rounded-lg border border-border bg-card p-5 sm:p-6">
      {error ? (
        <p role="alert" className="animate-enter rounded-lg border border-destructive/40 p-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="space-y-1.5">
        <Label htmlFor="t-number">Order number</Label>
        <Input className="h-11" id="t-number" name="orderNumber" inputMode="numeric" autoComplete="off" aria-invalid={!!fields.orderNumber} aria-describedby={fields.orderNumber ? "t-number-error" : undefined} />
        {fields.orderNumber ? (
          <p id="t-number-error" className="animate-enter text-sm text-destructive">
            {fields.orderNumber}
          </p>
        ) : null}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="t-email">Email</Label>
        <Input className="h-11" id="t-email" name="email" type="email" autoComplete="email" aria-invalid={!!fields.email} aria-describedby={fields.email ? "t-email-error" : undefined} />
        {fields.email ? (
          <p id="t-email-error" className="animate-enter text-sm text-destructive">
            {fields.email}
          </p>
        ) : null}
      </div>
      <TurnstileWidget key={widgetKey} />
      <Button type="submit" size="lg" className="h-11 gap-2 px-6 text-base" disabled={pending} aria-busy={pending || undefined}>
        {pending ? <PendingSpinner /> : null}
        {pending ? "Sending…" : "Email me my tracking link"}
      </Button>
    </form>
  );
}
