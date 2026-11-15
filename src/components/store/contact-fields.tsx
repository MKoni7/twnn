"use client";

import type { ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ContactValues, PreferredContact } from "./contact-validation";

export function Field({ id, label, error, hint, children }: { id: string; label: string; error?: string; hint?: string; children: ReactNode }) {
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

export const describedBy = (id: string, error?: string, hint?: string) =>
  [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") || undefined;

const CONTACT_CHOICES: [PreferredContact, string][] = [
  ["email", "Email"],
  ["sms", "SMS"],
  ["whatsapp", "WhatsApp"],
];

export const CONTACT_LABEL: Record<PreferredContact, string> = { email: "email", sms: "SMS", whatsapp: "WhatsApp" };

/** The shared contact block (same fields and rules as the cart form). */
export function ContactFields({
  prefix,
  values,
  errors,
  onChange,
}: {
  prefix: string;
  values: ContactValues;
  errors: Record<string, string>;
  onChange: <K extends keyof ContactValues>(key: K, value: ContactValues[K]) => void;
}) {
  const id = (n: string) => `${prefix}-${n}`;
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={id("first")} label="First name" error={errors.firstName}>
          <Input className="h-11" id={id("first")} name="firstName" autoComplete="given-name" maxLength={80} value={values.firstName} onChange={(e) => onChange("firstName", e.target.value)} aria-invalid={!!errors.firstName} aria-describedby={describedBy(id("first"), errors.firstName)} aria-required />
        </Field>
        <Field id={id("last")} label="Last name" error={errors.lastName}>
          <Input className="h-11" id={id("last")} name="lastName" autoComplete="family-name" maxLength={80} value={values.lastName} onChange={(e) => onChange("lastName", e.target.value)} aria-invalid={!!errors.lastName} aria-describedby={describedBy(id("last"), errors.lastName)} aria-required />
        </Field>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Preferred contact method</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {CONTACT_CHOICES.map(([v, label]) => (
            <label key={v} className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="radio"
                name={`${prefix}-preferredContact`}
                value={v}
                checked={values.preferredContact === v}
                onChange={() => onChange("preferredContact", v)}
                className="size-4 accent-[var(--brand)] outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={id("email")} label={values.preferredContact === "email" ? "Email (required)" : "Email"} error={errors.email}>
          <Input className="h-11" id={id("email")} name="email" type="email" autoComplete="email" maxLength={254} value={values.email} onChange={(e) => onChange("email", e.target.value)} aria-invalid={!!errors.email} aria-describedby={describedBy(id("email"), errors.email)} />
        </Field>
        <Field id={id("phone")} label={values.preferredContact !== "email" ? "Phone (required)" : "Phone"} error={errors.phone} hint="Include your area code.">
          <Input className="h-11" id={id("phone")} name="phone" type="tel" autoComplete="tel" maxLength={20} value={values.phone} onChange={(e) => onChange("phone", e.target.value)} aria-invalid={!!errors.phone} aria-describedby={describedBy(id("phone"), errors.phone, "hint")} />
        </Field>
      </div>
      <Field id={id("ig")} label="Instagram username (optional)" error={errors.instagram}>
        <Input className="h-11" id={id("ig")} name="instagram" maxLength={60} value={values.instagram} onChange={(e) => onChange("instagram", e.target.value)} aria-invalid={!!errors.instagram} aria-describedby={describedBy(id("ig"), errors.instagram)} />
      </Field>
    </>
  );
}
