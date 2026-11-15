"use client";

import { Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type ChangeEvent, type FormEvent } from "react";
import { submitReviewAction } from "@/app/order/[number]/actions";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type { UploadResponse } from "@/contracts/public-actions";
import { PendingSpinner } from "./form-status";
import { ACCEPTED_TYPES, isAcceptedType, prepareImage } from "./image-prep";
import { RatingInput } from "./rating-input";
import { track } from "./track";

type Fit = "runs_small" | "true_to_size" | "runs_large" | "not_applicable";
const FIT: readonly (readonly [Fit, string])[] = [
  ["runs_small", "Runs small"],
  ["true_to_size", "True to size"],
  ["runs_large", "Runs large"],
  ["not_applicable", "Not applicable"],
];

type Img = { id: string; name: string; preview: string; status: "preparing" | "uploading" | "done" | "error"; uploadId?: string; error?: string; blob?: Blob };

const textareaClass =
  "min-h-28 w-full rounded-lg border border-input bg-background px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/** The access token is read from the current URL at the moment of use and never stored. */
const currentToken = () => new URLSearchParams(window.location.search).get("t") ?? "";

async function uploadReviewImage(blob: Blob, orderNumber: number): Promise<UploadResponse> {
  const body = new FormData();
  body.append("file", blob, "image.webp");
  body.append("orderNumber", String(orderNumber));
  body.append("token", currentToken());
  try {
    const res = await fetch("/api/uploads/review-image", { method: "POST", body });
    return (await res.json()) as UploadResponse;
  } catch {
    return { ok: false, error: { code: "NETWORK", message: "Upload failed. Check your connection and retry." } };
  }
}

export function ReviewForm({
  orderNumber,
  orderItemId,
  productName,
  limits,
}: {
  orderNumber: number;
  orderItemId: string;
  productName: string;
  limits: { textMax: number; images: number; imageBytes: number };
}) {
  const router = useRouter();
  const [stars, setStars] = useState(0);
  const [quality, setQuality] = useState(0);
  const [value, setValue] = useState(0);
  const [fit, setFit] = useState<Fit | "">("");
  const [text, setText] = useState("");
  const [images, setImages] = useState<Img[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [pickerNote, setPickerNote] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, startTransition] = useTransition();
  const alertRef = useRef<HTMLParagraphElement>(null);
  const previews = useRef<string[]>([]);

  useEffect(() => {
    const urls = previews.current;
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  const busy = images.some((i) => i.status === "preparing" || i.status === "uploading");
  const patch = (id: string, p: Partial<Img>) => setImages((prev) => prev.map((i) => (i.id === id ? { ...i, ...p } : i)));

  async function process(id: string, file: File) {
    try {
      const blob = await prepareImage(file, limits.imageBytes);
      patch(id, { status: "uploading", blob });
      const res = await uploadReviewImage(blob, orderNumber);
      if (res.ok) patch(id, { status: "done", uploadId: res.uploadId, blob: undefined });
      else patch(id, { status: "error", error: res.error.message });
    } catch {
      patch(id, { status: "error", error: "We couldn't read this image. Try a different photo." });
    }
  }

  function onPick(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    const room = limits.images - images.length;
    const accepted = files.filter((f) => isAcceptedType(f.type));
    const msgs: string[] = [];
    if (accepted.length < files.length) msgs.push("Only JPEG, PNG and WebP images are accepted.");
    if (accepted.length > room) msgs.push(`You can add up to ${limits.images} photos.`);
    setPickerNote(msgs.length ? msgs.join(" ") : null);
    for (const file of accepted.slice(0, Math.max(0, room))) {
      const id = crypto.randomUUID();
      const preview = URL.createObjectURL(file);
      previews.current.push(preview);
      setImages((prev) => [...prev, { id, name: file.name, preview, status: "preparing" }]);
      void process(id, file);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    const next: Record<string, string> = {};
    if (!stars) next.stars = "Choose an overall rating.";
    if (!quality) next.quality = "Rate the quality.";
    if (!value) next.value = "Rate the value.";
    if (!fit) next.fit = "Choose a fit option.";
    if (images.some((i) => i.status === "error")) next.images = "Remove or retry the photos that failed to upload.";
    setErrors(next);
    if (!fit || Object.keys(next).length > 0 || busy) {
      if (busy) setMessage("Please wait for your photos to finish uploading.");
      requestAnimationFrame(() => alertRef.current?.focus());
      return;
    }
    const imageUploadIds = images.flatMap((i) => (i.uploadId ? [i.uploadId] : []));
    startTransition(async () => {
      let res;
      try {
        res = await submitReviewAction({
          orderNumber,
          token: currentToken(),
          orderItemId,
          stars,
          qualityRating: quality,
          valueRating: value,
          fitFeedback: fit,
          text: text.trim(),
          imageUploadIds,
        });
      } catch {
        res = null;
      }
      if (res?.ok) {
        track("review_submitted", { stars, hasImages: imageUploadIds.length > 0 });
        setDone(true);
        router.refresh();
        return;
      }
      setMessage(
        !res
          ? "We couldn't send your review. Please try again."
          : res.error.code === "CONFLICT"
            ? "You've already reviewed this item."
            : res.error.code === "RATE_LIMITED"
              ? "Too many attempts. Please wait a moment and try again."
              : res.error.message,
      );
      requestAnimationFrame(() => alertRef.current?.focus());
    });
  }

  if (done) {
    return (
      <p role="status" className="animate-enter mt-3 flex items-center gap-2.5 text-sm">
        <span aria-hidden className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground">
          <Check className="animate-pop size-4" />
        </span>
        Thanks — your review will appear after approval.
      </p>
    );
  }

  const id = `rv-${orderItemId}`;
  const errorList = Object.values(errors);

  return (
    <details className="disclosure mt-3 rounded-lg border border-border p-3 open:pb-4">
      <summary className="-my-3 cursor-pointer rounded-sm py-3 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/60">
        Leave a review<span className="sr-only"> for {productName}</span>
      </summary>
      <form onSubmit={onSubmit} noValidate className="mt-4 space-y-4">
        {errorList.length > 0 || message ? (
          <p ref={alertRef} tabIndex={-1} role="alert" className="animate-enter rounded-lg border border-destructive/40 p-3 text-sm text-destructive outline-none">
            {message ?? "Please fix the following: "}
            {errorList.join(" ")}
          </p>
        ) : null}
        <RatingInput legend="Overall rating" value={stars} onChange={setStars} />
        <RatingInput legend="Quality" value={quality} onChange={setQuality} />
        <RatingInput legend="Value for money" value={value} onChange={setValue} />

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">
            How did it fit? <span className="sr-only">(required)</span>
          </legend>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {FIT.map(([v, label]) => (
              <label key={v} className="flex min-h-11 items-center gap-2 text-sm">
                <input type="radio" name={`${id}-fit`} value={v} checked={fit === v} onChange={() => setFit(v)} className="size-4 accent-[var(--brand)] outline-none focus-visible:ring-3 focus-visible:ring-ring/60" />
                {label}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="space-y-1.5">
          <Label htmlFor={`${id}-text`}>Your review (optional)</Label>
          <textarea id={`${id}-text`} maxLength={limits.textMax} value={text} onChange={(e) => setText(e.target.value)} className={textareaClass} />
          <p className="text-xs text-muted-foreground">
            {text.length} / {limits.textMax}
          </p>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Photos (optional)</legend>
          <p className="text-xs text-muted-foreground">Up to {limits.images} photos. Photos are checked before they are shown, and your review appears only after approval.</p>
          {images.length > 0 ? (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {images.map((img) => (
                <li key={img.id} className="animate-enter space-y-1.5 rounded-lg border border-border p-2">
                  {/* eslint-disable-next-line @next/next/no-img-element -- local object URL preview */}
                  <img src={img.preview} alt={`Preview of ${img.name}`} className="aspect-square w-full rounded-md bg-muted object-cover" />
                  <p className="text-xs" role={img.status === "error" ? "alert" : "status"}>
                    {img.status === "preparing" ? "Preparing…" : null}
                    {img.status === "uploading" ? "Uploading…" : null}
                    {img.status === "done" ? "Uploaded" : null}
                    {img.status === "error" ? <span className="text-destructive">{img.error}</span> : null}
                  </p>
                  <Button type="button" variant="ghost" size="sm" className="h-11 px-3" onClick={() => setImages((prev) => prev.filter((i) => i.id !== img.id))} aria-label={`Remove ${img.name}`}>
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          {images.length < limits.images ? (
            <>
              <Label htmlFor={`${id}-files`} className="sr-only">
                Add photos
              </Label>
              <input
                id={`${id}-files`}
                type="file"
                multiple
                accept={ACCEPTED_TYPES.join(",")}
                onChange={onPick}
                className="block w-full text-sm file:mr-3 file:h-11 file:cursor-pointer file:rounded-lg file:border file:border-border file:bg-background file:px-3 file:text-sm hover:file:bg-muted"
              />
            </>
          ) : null}
          <p role="status" className="text-sm text-muted-foreground">
            {pickerNote}
          </p>
        </fieldset>

        <Button type="submit" size="lg" className="h-11 gap-2 px-6" disabled={pending || busy} aria-busy={pending || busy || undefined}>
          {pending || busy ? <PendingSpinner /> : null}
          {pending ? "Sending…" : busy ? "Uploading photos…" : "Submit review"}
        </Button>
      </form>
    </details>
  );
}
