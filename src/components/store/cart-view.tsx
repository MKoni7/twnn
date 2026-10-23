"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition, type FormEvent, type ReactNode } from "react";
import { quoteCartAction, submitOrderRequestAction } from "@/app/(store)/cart/actions";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { CartLineIssue, CartQuote } from "@/contracts/public";
import { cn } from "@/lib/utils";
import { cartItemCount, parseCart, type StoredCartLine } from "./cart-storage";
import { contactPayload, mapFieldErrors, validateContact, type ContactErrors, type ContactValues, type PreferredContact } from "./contact-validation";
import { formatMoney } from "./format";
import { CART_KEY, useRawStore, writeRaw } from "./local-store";
import { track } from "./track";
import { TurnstileWidget } from "./turnstile-widget";

const BLOCKING: readonly CartLineIssue[] = ["NOT_FOUND", "INACTIVE", "UNAVAILABLE"];
const ISSUE_TEXT: Record<CartLineIssue, string> = {
  NOT_FOUND: "This item is no longer listed. It is excluded from your request.",
  INACTIVE: "This item is no longer available. It is excluded from your request.",
  UNAVAILABLE: "This option is currently unavailable. It is excluded from your request.",
  CHECK_AVAILABILITY: "We will confirm availability when we prepare your quote.",
};

const lineKey = (l: { productId: string; tierId: string; variantId: string }) => `${l.productId}|${l.tierId}|${l.variantId}`;
const emptySubscribe = () => () => {};
const textareaClass =
  "min-h-24 w-full rounded-lg border border-input bg-background px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive";

function setLines(lines: StoredCartLine[]) {
  writeRaw(CART_KEY, JSON.stringify(lines));
}

function QuantityField({ id, value, max, label, onCommit }: { id: string; value: number; max: number; label: string; onCommit: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  const [synced, setSynced] = useState(value);
  if (synced !== value) {
    setSynced(value);
    setText(String(value));
  }
  return (
    <Input
      id={id}
      aria-label={label}
      type="number"
      inputMode="numeric"
      min={1}
      max={max}
      step={1}
      value={text}
      className="h-11 w-20"
      onChange={(e) => {
        setText(e.target.value);
        const n = Number.parseInt(e.target.value, 10);
        if (Number.isInteger(n) && n >= 1) onCommit(Math.min(n, max));
      }}
      onBlur={() => setText(String(value))}
    />
  );
}

function Field({ id, label, error, hint, children }: { id: string; label: string; error?: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

const describedBy = (id: string, error?: string, hint?: string) => [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") || undefined;

export function CartView({ taxNote, quantityMax, noteMax }: { taxNote: string; quantityMax: number; noteMax: number }) {
  const router = useRouter();
  const isClient = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const raw = useRawStore(CART_KEY);
  const lines = useMemo(() => parseCart(raw), [raw]);
  const key = useMemo(() => JSON.stringify(lines), [lines]);

  const [quote, setQuote] = useState<{ key: string; data: CartQuote | null; error: string | null } | null>(null);
  const startedFor = useRef(false);

  useEffect(() => {
    if (lines.length === 0) return;
    let cancelled = false;
    void quoteCartAction({ lines })
      .then((res) => {
        if (cancelled) return;
        setQuote({ key, data: res.ok ? res.data : null, error: res.ok ? null : res.error.message });
      })
      .catch(() => {
        if (!cancelled) setQuote({ key, data: null, error: "We couldn't price your request just now. Please try again." });
      });
    return () => {
      cancelled = true;
    };
    // `lines` is derived from `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    if (lines.length > 0 && !startedFor.current) {
      startedFor.current = true;
      track("request_started", { lineCount: lines.length });
    }
  }, [lines.length]);

  // ── submission form state ──
  const [values, setValues] = useState<ContactValues>({ firstName: "", lastName: "", email: "", phone: "", preferredContact: "email", instagram: "" });
  const [note, setNote] = useState("");
  const [urgent, setUrgent] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [widgetKey, setWidgetKey] = useState(0);
  const [pending, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);
  const errorSummary = useRef<HTMLDivElement>(null);

  if (!isClient) {
    return <p className="text-muted-foreground">Loading your request…</p>;
  }

  if (lines.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border px-6 py-14 text-center">
        <p className="font-medium">Your request is empty.</p>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
          Add items from the shop to build a request. Nothing is charged when you send it.{" "}
          <Link href="/shop" className="underline underline-offset-4">
            Browse the shop
          </Link>
          .
        </p>
      </div>
    );
  }

  const current = quote && quote.key === key ? quote : null;
  const stale = quote && quote.key !== key ? quote : null;
  const shown = current?.data ?? stale?.data ?? null;
  const loading = !current;
  const quoteByKey = new Map((shown?.lines ?? []).map((l) => [lineKey(l), l]));
  const sendable = lines.filter((l) => {
    const q = quoteByKey.get(lineKey(l));
    return q ? !(q.issue && BLOCKING.includes(q.issue)) : false;
  });
  const canSubmit = !loading && !!current?.data && sendable.length > 0 && !pending;

  function updateQuantity(line: StoredCartLine, quantity: number) {
    setLines(lines.map((l) => (lineKey(l) === lineKey(line) ? { ...l, quantity } : l)));
  }
  function remove(line: StoredCartLine) {
    setLines(lines.filter((l) => lineKey(l) !== lineKey(line)));
  }
  function set<K extends keyof ContactValues>(k: K, v: ContactValues[K]) {
    setValues((prev) => ({ ...prev, [k]: v }));
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError(null);
    const clientErrors: ContactErrors = validateContact(values);
    if (Object.keys(clientErrors).length > 0) {
      setErrors(clientErrors as Record<string, string>);
      requestAnimationFrame(() => errorSummary.current?.focus());
      return;
    }
    setErrors({});
    if (!canSubmit) return;
    const turnstileToken = String(new FormData(e.currentTarget).get("turnstileToken") ?? "");
    if (!turnstileToken) {
      setFormError("Please complete the verification check, then send your request again.");
      return;
    }
    const payload = {
      lines: sendable.map(({ productId, tierId, variantId, quantity }) => ({ productId, tierId, variantId, quantity })),
      contact: contactPayload(values),
      ...(note.trim() ? { customerNote: note.trim() } : {}),
      urgent,
      turnstileToken,
    };
    startTransition(async () => {
      let res;
      try {
        res = await submitOrderRequestAction(payload);
      } catch {
        res = null;
      }
      if (res?.ok) {
        track("request_submitted", { lineCount: payload.lines.length, itemCount: cartItemCount(payload.lines) });
        setLines([]);
        router.replace(res.data.trackingPath);
        return;
      }
      setWidgetKey((k) => k + 1); // Turnstile tokens are single-use
      if (res) {
        setErrors(mapFieldErrors(res.error.fieldErrors));
        setFormError(res.error.message);
      } else {
        setFormError("We couldn't send your request. Please try again.");
      }
      requestAnimationFrame(() => errorSummary.current?.focus());
    });
  }

  const errorList = Object.values(errors);
  const err = (k: string) => errors[k];

  return (
    <div className="grid gap-12 lg:grid-cols-[1fr_24rem] lg:items-start">
      <section aria-labelledby="items-heading" aria-busy={loading}>
        <h2 id="items-heading" className="sr-only">
          Items in your request
        </h2>
        {current?.error ? (
          <Alert variant="destructive" className="mb-4">
            <AlertTitle>We couldn&apos;t price your request</AlertTitle>
            <AlertDescription>{current.error}</AlertDescription>
          </Alert>
        ) : null}
        <ul className={cn("divide-y divide-border border-y border-border", loading && "opacity-60")}>
          {lines.map((l) => {
            const q = quoteByKey.get(lineKey(l));
            const blocked = !!q?.issue && BLOCKING.includes(q.issue);
            const id = `qty-${lineKey(l)}`;
            return (
              <li key={lineKey(l)} className="grid gap-3 py-5 sm:grid-cols-[1fr_auto]">
                <div className="space-y-1">
                  <p className={cn("font-medium", blocked && "text-muted-foreground line-through")}>{q?.productName ?? "Loading item…"}</p>
                  {q ? (
                    <p className="text-sm text-muted-foreground">
                      {[q.tierDisplayName, q.size, q.colour].filter(Boolean).join(" · ")}
                      {!blocked ? ` · ${formatMoney(q.unitPriceCents)} each` : ""}
                    </p>
                  ) : null}
                  {q?.issue ? (
                    <p className={cn("text-sm", blocked ? "text-destructive" : "text-muted-foreground")} role={blocked ? "alert" : undefined}>
                      {ISSUE_TEXT[q.issue]}
                    </p>
                  ) : null}
                </div>
                <div className="flex items-center gap-4 sm:justify-end">
                  {!blocked ? (
                    <QuantityField id={id} value={l.quantity} max={quantityMax} label={`Quantity for ${q?.productName ?? "item"}`} onCommit={(n) => updateQuantity(l, n)} />
                  ) : null}
                  {q && !blocked ? <p className="w-20 text-right font-medium">{formatMoney(q.lineTotalCents)}</p> : null}
                  <Button type="button" variant="ghost" size="lg" className="h-11" onClick={() => remove(l)} aria-label={`Remove ${q?.productName ?? "item"}`}>
                    Remove
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>

        <dl className="mt-6 max-w-sm space-y-2 text-sm sm:ml-auto">
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Product subtotal</dt>
            <dd>{shown ? formatMoney(shown.subtotalCents) : "…"}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Estimated logistics</dt>
            <dd>{shown ? formatMoney(shown.estimatedLogisticsCents) : "…"}</dd>
          </div>
          <div className="flex justify-between gap-4 border-t border-border pt-2 text-base font-semibold">
            <dt>Estimated total</dt>
            <dd>{shown ? formatMoney(shown.estimatedTotalCents) : "…"}</dd>
          </div>
        </dl>
        <div className="mt-4 space-y-1 text-sm sm:ml-auto sm:max-w-sm">
          <p className="font-medium">Pricing and availability are confirmed before payment.</p>
          <p className="text-muted-foreground">{taxNote}</p>
        </div>
      </section>

      <section aria-labelledby="send-heading" className="rounded-lg border border-border p-5">
        <h2 id="send-heading" className="text-xl font-semibold tracking-tight">
          Send your request
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">Sending a request doesn&apos;t charge you. We reply with a confirmed quote that you can accept or decline.</p>

        <form ref={formRef} onSubmit={onSubmit} noValidate className="mt-5 space-y-4">
          {errorList.length > 0 || formError ? (
            <div ref={errorSummary} tabIndex={-1} role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive outline-none focus-visible:ring-3 focus-visible:ring-ring/60">
              {formError ? <p>{formError}</p> : <p>Please fix the following:</p>}
              {errorList.length > 0 ? (
                <ul className="mt-1 list-disc pl-5">
                  {errorList.map((m, i) => (
                    <li key={i}>{m}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            <Field id="c-first" label="First name" error={err("firstName")}>
              <Input className="h-11" id="c-first" name="firstName" autoComplete="given-name" maxLength={80} value={values.firstName} onChange={(e) => set("firstName", e.target.value)} aria-invalid={!!err("firstName")} aria-describedby={describedBy("c-first", err("firstName"))} aria-required />
            </Field>
            <Field id="c-last" label="Last name" error={err("lastName")}>
              <Input className="h-11" id="c-last" name="lastName" autoComplete="family-name" maxLength={80} value={values.lastName} onChange={(e) => set("lastName", e.target.value)} aria-invalid={!!err("lastName")} aria-describedby={describedBy("c-last", err("lastName"))} aria-required />
            </Field>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Preferred contact method</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {(
                [
                  ["email", "Email"],
                  ["sms", "SMS"],
                  ["whatsapp", "WhatsApp"],
                ] as [PreferredContact, string][]
              ).map(([v, label]) => (
                <label key={v} className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="radio" name="preferredContact" value={v} checked={values.preferredContact === v} onChange={() => set("preferredContact", v)} className="size-4 accent-[var(--brand)] outline-none focus-visible:ring-3 focus-visible:ring-ring/60" />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>

          <Field id="c-email" label={values.preferredContact === "email" ? "Email (required)" : "Email"} error={err("email")}>
            <Input className="h-11" id="c-email" name="email" type="email" autoComplete="email" maxLength={254} value={values.email} onChange={(e) => set("email", e.target.value)} aria-invalid={!!err("email")} aria-describedby={describedBy("c-email", err("email"))} />
          </Field>
          <Field id="c-phone" label={values.preferredContact !== "email" ? "Phone (required)" : "Phone"} error={err("phone")} hint="Include your area code.">
            <Input className="h-11" id="c-phone" name="phone" type="tel" autoComplete="tel" maxLength={20} value={values.phone} onChange={(e) => set("phone", e.target.value)} aria-invalid={!!err("phone")} aria-describedby={describedBy("c-phone", err("phone"), "hint")} />
          </Field>
          <Field id="c-ig" label="Instagram username (optional)" error={err("instagram")}>
            <Input className="h-11" id="c-ig" name="instagram" maxLength={60} value={values.instagram} onChange={(e) => set("instagram", e.target.value)} aria-invalid={!!err("instagram")} aria-describedby={describedBy("c-ig", err("instagram"))} />
          </Field>
          <Field id="c-note" label="Notes (optional)" error={err("customerNote")}>
            <textarea id="c-note" name="customerNote" maxLength={noteMax} value={note} onChange={(e) => setNote(e.target.value)} className={textareaClass} aria-invalid={!!err("customerNote")} aria-describedby={describedBy("c-note", err("customerNote"))} />
          </Field>
          <div className="flex items-start gap-2">
            <input id="c-urgent" type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} className="mt-0.5 size-4 accent-[var(--brand)] outline-none focus-visible:ring-3 focus-visible:ring-ring/60" aria-describedby="c-urgent-hint" />
            <div>
              <Label htmlFor="c-urgent">I need this urgently</Label>
              <p id="c-urgent-hint" className="text-xs text-muted-foreground">
                This is a note for us. Faster shipping is arranged with you in your quote.
              </p>
            </div>
          </div>

          <TurnstileWidget key={widgetKey} />

          <Button type="submit" size="lg" className="h-11 w-full text-base" disabled={!canSubmit}>
            {pending ? "Sending…" : "Submit Order Request"}
          </Button>
          {sendable.length === 0 && !loading ? <p className="text-sm text-muted-foreground">Add at least one available item to send a request.</p> : null}
          <Link href="/shop" className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "h-11 w-full")}>
            Keep browsing
          </Link>
        </form>
      </section>
    </div>
  );
}
