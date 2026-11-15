"use client";

import { Check } from "lucide-react";
import { useEffect, useRef, useState, useTransition, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import { submitCustomRequestAction } from "@/app/(store)/request-item/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { PublicCategory } from "@/contracts/public";
import type { UploadResponse } from "@/contracts/public-actions";
import { CONTACT_LABEL, ContactFields, Field, describedBy } from "./contact-fields";
import { contactPayload, mapFieldErrors, validateContact, type ContactValues, type PreferredContact } from "./contact-validation";
import { FormSuccess, PendingSpinner } from "./form-status";
import { ACCEPTED_TYPES, formatBytes, isAcceptedType, prepareImage } from "./image-prep";
import { track } from "./track";
import { TurnstileWidget } from "./turnstile-widget";

const BUDGETS = [
  ["under_50", "Under $50"],
  ["50_100", "$50–100"],
  ["100_150", "$100–150"],
  ["150_250", "$150–250"],
  ["250_plus", "$250+"],
  ["no_strict", "No strict budget"],
] as const;

const selectClass =
  "h-11 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const textareaClass =
  "min-h-24 w-full rounded-lg border border-input bg-background px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive";

type Img = { id: string; name: string; preview: string; status: "preparing" | "uploading" | "done" | "error"; uploadId?: string; error?: string; blob?: Blob };

function SectionHeading({ id, step, children }: { id: string; step: number; children: ReactNode }) {
  return (
    <h2 id={id} className="flex items-center gap-3 text-xl font-semibold tracking-tight">
      <span aria-hidden className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-medium text-accent-foreground tabular-nums">
        {step}
      </span>
      {children}
    </h2>
  );
}

function isHttps(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

async function uploadBlob(blob: Blob): Promise<UploadResponse> {
  const body = new FormData();
  body.append("file", blob, "image.webp");
  try {
    const res = await fetch("/api/uploads/request-image", { method: "POST", body });
    return (await res.json()) as UploadResponse;
  } catch {
    return { ok: false, error: { code: "NETWORK", message: "Upload failed. Check your connection and retry." } };
  }
}

export function RequestItemForm({ categories, limits }: { categories: PublicCategory[]; limits: { images: number; imageBytes: number; notes: number } }) {
  const [contact, setContact] = useState<ContactValues>({ firstName: "", lastName: "", email: "", phone: "", preferredContact: "email", instagram: "" });
  const [itemName, setItemName] = useState("");
  const [link, setLink] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [size, setSize] = useState("");
  const [colour, setColour] = useState("");
  const [quality, setQuality] = useState("");
  const [budget, setBudget] = useState("");
  const [notes, setNotes] = useState("");
  const [images, setImages] = useState<Img[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pickerNote, setPickerNote] = useState<string | null>(null);
  const [widgetKey, setWidgetKey] = useState(0);
  const [done, setDone] = useState<{ reference: string; via: PreferredContact } | null>(null);
  const [pending, startTransition] = useTransition();
  const summary = useRef<HTMLDivElement>(null);
  const confirmation = useRef<HTMLDivElement>(null);
  const previews = useRef<string[]>([]);

  useEffect(() => {
    const urls = previews.current;
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, []);
  useEffect(() => {
    if (done) confirmation.current?.focus();
  }, [done]);

  const tops = categories.filter((c) => c.parentId === null);
  const busy = images.some((i) => i.status === "preparing" || i.status === "uploading");
  const patch = (id: string, p: Partial<Img>) => setImages((prev) => prev.map((i) => (i.id === id ? { ...i, ...p } : i)));

  async function process(id: string, file: File) {
    try {
      const blob = await prepareImage(file, limits.imageBytes);
      patch(id, { status: "uploading", blob });
      const res = await uploadBlob(blob);
      if (res.ok) patch(id, { status: "done", uploadId: res.uploadId, blob: undefined });
      else patch(id, { status: "error", error: res.error.message });
    } catch {
      patch(id, { status: "error", error: "We couldn't read this image. Try a different photo." });
    }
  }

  function onPick(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    setPickerNote(null);
    const room = limits.images - images.length;
    const accepted = files.filter((f) => isAcceptedType(f.type));
    const msgs: string[] = [];
    if (accepted.length < files.length) msgs.push("Only JPEG, PNG and WebP images are accepted.");
    if (accepted.length > room) msgs.push(`You can add up to ${limits.images} images.`);
    if (msgs.length) setPickerNote(msgs.join(" "));
    for (const file of accepted.slice(0, Math.max(0, room))) {
      const id = crypto.randomUUID();
      const preview = URL.createObjectURL(file);
      previews.current.push(preview);
      setImages((prev) => [...prev, { id, name: file.name, preview, status: "preparing" }]);
      void process(id, file);
    }
  }

  async function retry(img: Img) {
    patch(img.id, { status: "uploading", error: undefined });
    if (!img.blob) return patch(img.id, { status: "error", error: "Please remove this image and add it again." });
    const res = await uploadBlob(img.blob);
    if (res.ok) patch(img.id, { status: "done", uploadId: res.uploadId, blob: undefined });
    else patch(img.id, { status: "error", error: res.error.message });
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError(null);
    const next: Record<string, string> = { ...validateContact(contact) } as Record<string, string>;
    if (!itemName.trim()) next.itemName = "Tell us what you are looking for.";
    if (link.trim() && !isHttps(link.trim())) next.link = "Enter a link starting with https://";
    if (!budget) next.budgetBucket = "Choose a budget.";
    if (images.some((i) => i.status === "error")) next.images = "Remove or retry the images that failed to upload.";
    setErrors(next);
    if (Object.keys(next).length > 0) {
      requestAnimationFrame(() => summary.current?.focus());
      return;
    }
    if (busy) return setFormError("Please wait for your images to finish uploading.");
    const turnstileToken = String(new FormData(e.currentTarget).get("turnstileToken") ?? "");
    if (!turnstileToken) return setFormError("Please complete the verification check, then send your request again.");

    const imageUploadIds = images.flatMap((i) => (i.uploadId ? [i.uploadId] : []));
    const payload = {
      contact: contactPayload(contact),
      itemName: itemName.trim(),
      ...(link.trim() ? { link: link.trim() } : {}),
      ...(categoryId ? { categoryId } : {}),
      ...(size.trim() ? { size: size.trim() } : {}),
      ...(colour.trim() ? { colour: colour.trim() } : {}),
      ...(quality.trim() ? { qualityPreference: quality.trim() } : {}),
      budgetBucket: budget,
      ...(notes.trim() ? { notes: notes.trim() } : {}),
      imageUploadIds,
      turnstileToken,
    };
    startTransition(async () => {
      let res;
      try {
        res = await submitCustomRequestAction(payload);
      } catch {
        res = null;
      }
      if (res?.ok) {
        track("custom_request_submitted", { hasLink: !!payload.link, imageCount: imageUploadIds.length });
        setDone({ reference: res.data.reference, via: contact.preferredContact });
        return;
      }
      setWidgetKey((k) => k + 1);
      if (res) {
        setErrors(mapFieldErrors(res.error.fieldErrors));
        setFormError(res.error.message);
      } else setFormError("We couldn't send your request. Please try again.");
      requestAnimationFrame(() => summary.current?.focus());
    });
  }

  if (done) {
    return (
      <FormSuccess ref={confirmation} title="Request received" className="mt-8">
        <p>
          Your reference is <span className="font-semibold">{done.reference}</span>. Please keep it if you contact us about this request.
        </p>
        <p>We&apos;ll contact you via {CONTACT_LABEL[done.via]}.</p>
      </FormSuccess>
    );
  }

  const errorList = Object.values(errors);
  const e = errors;

  return (
    <form onSubmit={onSubmit} noValidate className="mt-10 space-y-10">
      {errorList.length > 0 || formError ? (
        <div ref={summary} tabIndex={-1} role="alert" className="animate-enter rounded-lg border border-destructive/40 p-3 text-sm text-destructive outline-none focus-visible:ring-3 focus-visible:ring-ring/60">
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

      <section aria-labelledby="item-heading" className="space-y-5">
        <SectionHeading id="item-heading" step={1}>
          The item
        </SectionHeading>
        <Field id="r-name" label="What are you looking for?" error={e.itemName}>
          <Input className="h-11" id="r-name" name="itemName" maxLength={200} value={itemName} onChange={(ev) => setItemName(ev.target.value)} aria-required aria-invalid={!!e.itemName} aria-describedby={describedBy("r-name", e.itemName)} />
        </Field>

        <fieldset className="space-y-2" aria-describedby="r-img-hint">
          <legend className="text-sm font-medium">Photos (optional)</legend>
          <p id="r-img-hint" className="text-xs text-muted-foreground">
            Up to {limits.images} images, JPEG, PNG or WebP. Large photos are resized in your browser before upload.
          </p>
          {images.length > 0 ? (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {images.map((img) => (
                <li key={img.id} className="animate-enter space-y-1.5 rounded-lg border border-border p-2">
                  {/* eslint-disable-next-line @next/next/no-img-element -- local object URL preview */}
                  <img src={img.preview} alt={`Preview of ${img.name}`} className="aspect-square w-full rounded-md bg-muted object-cover" />
                  <p className="truncate text-xs font-medium" title={img.name}>
                    {img.name}
                  </p>
                  <p className="flex min-h-4 items-center gap-1.5 text-xs text-muted-foreground" role={img.status === "error" ? "alert" : "status"}>
                    {img.status === "preparing" || img.status === "uploading" ? <PendingSpinner className="size-3" /> : null}
                    {img.status === "done" ? <Check aria-hidden className="size-3 text-foreground" /> : null}
                    {img.status === "preparing" ? "Preparing…" : null}
                    {img.status === "uploading" ? `Uploading${img.blob ? ` (${formatBytes(img.blob.size)})` : ""}…` : null}
                    {img.status === "done" ? "Uploaded" : null}
                    {img.status === "error" ? <span className="text-destructive">{img.error}</span> : null}
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {img.status === "error" && img.blob ? (
                      <Button type="button" variant="outline" size="sm" className="h-11 px-3" onClick={() => void retry(img)}>
                        Retry
                      </Button>
                    ) : null}
                    <Button type="button" variant="ghost" size="sm" className="h-11 px-3" onClick={() => setImages((prev) => prev.filter((i) => i.id !== img.id))} aria-label={`Remove ${img.name}`}>
                      Remove
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
          {images.length < limits.images ? (
            <div>
              <Label htmlFor="r-files" className="sr-only">
                Add photos
              </Label>
              <input
                id="r-files"
                type="file"
                multiple
                accept={ACCEPTED_TYPES.join(",")}
                onChange={onPick}
                className="block w-full text-sm file:mr-3 file:h-11 file:cursor-pointer file:rounded-lg file:border file:border-border file:bg-background file:px-3 file:text-sm hover:file:bg-muted"
              />
            </div>
          ) : null}
          <p role="status" className="text-sm text-muted-foreground">
            {pickerNote}
          </p>
        </fieldset>

        <Field id="r-link" label="Link to the item (optional)" error={e.link} hint="A product page or listing, starting with https://">
          <Input className="h-11" id="r-link" name="link" type="url" inputMode="url" maxLength={2000} value={link} onChange={(ev) => setLink(ev.target.value)} aria-invalid={!!e.link} aria-describedby={describedBy("r-link", e.link, "hint")} />
        </Field>
      </section>

      <section aria-labelledby="details-heading" className="space-y-5 border-t border-border pt-8">
        <SectionHeading id="details-heading" step={2}>
          Details
        </SectionHeading>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="r-cat" label="Category (optional)" error={e.categoryId}>
            <select id="r-cat" name="categoryId" value={categoryId} onChange={(ev) => setCategoryId(ev.target.value)} className={selectClass}>
              <option value="">Not sure</option>
              {tops.map((top) => {
                const subs = categories.filter((c) => c.parentId === top.id);
                return subs.length === 0 ? (
                  <option key={top.id} value={top.id}>
                    {top.name}
                  </option>
                ) : (
                  <optgroup key={top.id} label={top.name}>
                    <option value={top.id}>All {top.name}</option>
                    {subs.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </optgroup>
                );
              })}
            </select>
          </Field>
          <Field id="r-quality" label="Quality preference (optional)" error={e.qualityPreference}>
            <Input className="h-11" id="r-quality" name="qualityPreference" maxLength={200} value={quality} onChange={(ev) => setQuality(ev.target.value)} aria-describedby={describedBy("r-quality", e.qualityPreference)} />
          </Field>
          <Field id="r-size" label="Size (optional)" error={e.size}>
            <Input className="h-11" id="r-size" name="size" maxLength={40} value={size} onChange={(ev) => setSize(ev.target.value)} aria-describedby={describedBy("r-size", e.size)} />
          </Field>
          <Field id="r-colour" label="Colour (optional)" error={e.colour}>
            <Input className="h-11" id="r-colour" name="colour" maxLength={40} value={colour} onChange={(ev) => setColour(ev.target.value)} aria-describedby={describedBy("r-colour", e.colour)} />
          </Field>
        </div>

        <fieldset className="space-y-2" aria-describedby={e.budgetBucket ? "r-budget-error" : undefined}>
          <legend className="text-sm font-medium">
            Budget <span className="sr-only">(required)</span>
          </legend>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {BUDGETS.map(([v, label]) => (
              <label key={v} className="flex min-h-11 items-center gap-2 text-sm">
                <input type="radio" name="budgetBucket" value={v} checked={budget === v} onChange={() => setBudget(v)} className="size-4 accent-[var(--brand)] outline-none focus-visible:ring-3 focus-visible:ring-ring/60" />
                {label}
              </label>
            ))}
          </div>
          {e.budgetBucket ? (
            <p id="r-budget-error" className="animate-enter text-sm text-destructive">
              {e.budgetBucket}
            </p>
          ) : null}
        </fieldset>

        <Field id="r-notes" label="Notes (optional)" error={e.notes}>
          <textarea id="r-notes" name="notes" maxLength={limits.notes} value={notes} onChange={(ev) => setNotes(ev.target.value)} className={textareaClass} aria-invalid={!!e.notes} aria-describedby={describedBy("r-notes", e.notes)} />
        </Field>
      </section>

      <section aria-labelledby="contact-heading" className="space-y-5 border-t border-border pt-8">
        <SectionHeading id="contact-heading" step={3}>
          How can we reach you?
        </SectionHeading>
        <ContactFields prefix="r" values={contact} errors={e} onChange={(k, v) => setContact((prev) => ({ ...prev, [k]: v }))} />
      </section>

      <div className="space-y-4 border-t border-border pt-8">
        <TurnstileWidget key={widgetKey} />

        <Button type="submit" size="lg" className="h-11 gap-2 px-6 text-base" disabled={pending || busy} aria-busy={pending || busy || undefined}>
          {pending || busy ? <PendingSpinner /> : null}
          {pending ? "Sending…" : busy ? "Uploading images…" : "Send request"}
        </Button>
      </div>
    </form>
  );
}
