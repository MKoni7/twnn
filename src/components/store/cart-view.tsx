"use client";

import { Minus, Plus, ShoppingBag, Trash2 } from "lucide-react";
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
import { EmptyState } from "./empty-state";
import { PendingSpinner } from "./form-status";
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

const stepClass = "press inline-flex size-11 shrink-0 items-center justify-center text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40";

function QuantityField({ id, value, max, label, name, onCommit }: { id: string; value: number; max: number; label: string; name: string; onCommit: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  const [synced, setSynced] = useState(value);
  if (synced !== value) {
    setSynced(value);
    setText(String(value));
  }
  return (
    <div className="inline-flex h-11 items-stretch overflow-hidden rounded-lg border border-input bg-background">
      <button type="button" className={stepClass} onClick={() => onCommit(Math.max(1, value - 1))} disabled={value <= 1} aria-label={`Decrease quantity of ${name}`}>
        <Minus aria-hidden className="size-4" />
      </button>
      <Input
        id={id}
        aria-label={label}
        type="number"
        inputMode="numeric"
        min={1}
        max={max}
        step={1}
        value={text}
        className="h-full w-14 rounded-none border-0 text-center tabular-nums [appearance:textfield] focus-visible:ring-inset [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        onChange={(e) => {
          setText(e.target.value);
          const n = Number.parseInt(e.target.value, 10);
          if (Number.isInteger(n) && n >= 1) onCommit(Math.min(n, max));
        }}
        onBlur={() => setText(String(value))}
      />
      <button type="button" className={stepClass} onClick={() => onCommit(Math.min(max, value + 1))} disabled={value >= max} aria-label={`Increase quantity of ${name}`}>
        <Plus aria-hidden className="size-4" />
      </button>
    </div>
  );
}

/** A server-provided money figure; a skeleton of reserved width while the quote is being refreshed. */
function Figure({ loading, cents, className }: { loading: boolean; cents: number | null | undefined; className?: string }) {
  if (loading) return <span aria-hidden className={cn("skeleton inline-block h-[0.9em] w-16 rounded-sm align-middle", className)} />;
  if (cents == null) return <>…</>;
  return (
    <span key={cents} className="animate-fade-in tabular-nums">
      {formatMoney(cents)}
    </span>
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
        <p id={`${id}-error`} className="animate-enter text-sm text-destructive">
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
      <EmptyState
        icon={ShoppingBag}
        title="Your request is empty."
        action={
          <div className="flex flex-col items-center gap-2 sm:flex-row">
            <Link href="/shop" className={cn(buttonVariants({ size: "lg" }), "h-11 px-6")}>
              Browse the shop
            </Link>
            <Link href="/request-item" className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "h-11 px-4")}>
              Request an Item
            </Link>
          </div>
        }
      >
        Add items from the shop to build a request. Nothing is charged when you send it.
      </EmptyState>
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
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start lg:gap-12">
      <section aria-labelledby="items-heading" aria-busy={loading}>
        <h2 id="items-heading" className="sr-only">
          Items in your request
        </h2>
        {current?.error ? (
          <Alert variant="destructive" className="animate-enter mb-4">
            <AlertTitle>We couldn&apos;t price your request</AlertTitle>
            <AlertDescription>{current.error}</AlertDescription>
          </Alert>
        ) : null}
        <ul className="divide-y divide-border border-y border-border">
          {lines.map((l) => {
            const q = quoteByKey.get(lineKey(l));
            const blocked = !!q?.issue && BLOCKING.includes(q.issue);
            const id = `qty-${lineKey(l)}`;
            const options = q ? [q.tierDisplayName, q.size, q.colour].filter(Boolean).join(" · ") : "";
            return (
              <li key={lineKey(l)} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-3 py-5 sm:grid-cols-[minmax(0,1fr)_auto_6rem] sm:items-center">
                <div className="col-start-1 row-start-1 min-w-0 space-y-1">
                  <p className={cn("font-medium leading-snug", blocked && "text-muted-foreground line-through", !q && "text-muted-foreground")}>{q?.productName ?? "Loading item…"}</p>
                  {q ? (
                    <p className="text-sm text-muted-foreground">
                      {options}
                      {!blocked ? (
                        <>
                          {options ? " · " : ""}
                          <Figure loading={loading} cents={q.unitPriceCents} className="w-12" /> each
                        </>
                      ) : null}
                    </p>
                  ) : null}
                  {q?.issue ? (
                    <p className={cn("text-sm", blocked ? "text-destructive" : "text-muted-foreground")} role={blocked ? "alert" : undefined}>
                      {ISSUE_TEXT[q.issue]}
                    </p>
                  ) : null}
                </div>
                <p className="col-start-2 row-start-1 min-w-16 text-right font-medium sm:col-start-3">
                  {!blocked && (q || loading) ? <Figure loading={loading} cents={q?.lineTotalCents} /> : null}
                </p>
                <div className="col-span-2 row-start-2 flex items-center justify-between gap-3 sm:col-span-1 sm:col-start-2 sm:row-start-1 sm:justify-end">
                  {!blocked ? (
                    <QuantityField id={id} value={l.quantity} max={quantityMax} label={`Quantity for ${q?.productName ?? "item"}`} name={q?.productName ?? "item"} onCommit={(n) => updateQuantity(l, n)} />
                  ) : (
                    <span />
                  )}
                  <Button type="button" variant="ghost" size="lg" className="press h-11 text-muted-foreground hover:text-foreground" onClick={() => remove(l)} aria-label={`Remove ${q?.productName ?? "item"}`}>
                    <Trash2 aria-hidden />
                    Remove
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <div className="space-y-6 lg:sticky lg:top-24">
        <section aria-labelledby="summary-heading" aria-busy={loading} className="rounded-lg border border-border bg-card p-5">
          <h2 id="summary-heading" className="text-sm font-medium text-muted-foreground">
            Summary
          </h2>
          <dl className="mt-3 space-y-2 text-sm">
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-muted-foreground">Product subtotal</dt>
              <dd className="tabular-nums">
                <Figure loading={loading} cents={shown?.subtotalCents} />
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-muted-foreground">Estimated logistics</dt>
              <dd className="tabular-nums">
                <Figure loading={loading} cents={shown?.estimatedLogisticsCents} />
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 border-t border-border pt-3">
              <dt className="text-base font-semibold">Estimated total</dt>
              <dd className="text-xl font-semibold tracking-tight tabular-nums">
                <Figure loading={loading} cents={shown?.estimatedTotalCents} className="w-24" />
              </dd>
            </div>
          </dl>
          <div className="mt-4 space-y-1 border-t border-border pt-4 text-sm">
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
            <div ref={errorSummary} tabIndex={-1} role="alert" className="animate-enter rounded-lg border border-destructive/40 p-3 text-sm text-destructive outline-none focus-visible:ring-3 focus-visible:ring-ring/60">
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

          <Button type="submit" size="lg" className="h-11 w-full gap-2 text-base" disabled={!canSubmit} aria-busy={pending || undefined}>
            {pending ? <PendingSpinner /> : null}
            {pending ? "Sending…" : "Submit Order Request"}
          </Button>
          {sendable.length === 0 && !loading ? <p className="text-sm text-muted-foreground">Add at least one available item to send a request.</p> : null}
          <Link href="/shop" className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "h-11 w-full")}>
            Keep browsing
          </Link>
        </form>
      </section>
      </div>
    </div>
  );
}
