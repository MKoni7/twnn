import type { PublicReview } from "@/contracts/public";
import { publicImageUrl } from "@/lib/client/images";

const FIT_LABEL: Record<PublicReview["fitFeedback"], string> = {
  runs_small: "Runs small",
  true_to_size: "True to size",
  runs_large: "Runs large",
  not_applicable: "",
};

const DATE = new Intl.DateTimeFormat("en-CA", { dateStyle: "medium", timeZone: "UTC" });

export function ReviewList({ reviews }: { reviews: PublicReview[] }) {
  if (reviews.length === 0) {
    return <p className="mt-4 text-muted-foreground">No reviews yet. Reviews appear here after customers receive their orders.</p>;
  }
  return (
    <ul className="mt-4 divide-y divide-border">
      {reviews.map((r) => (
        <li key={r.id} className="space-y-2 py-6 first:pt-2">
          <p className="text-sm font-medium">
            <span role="img" aria-label={`${r.stars} out of 5 stars`} className="tracking-wider">
              <span className="text-brand">{"★".repeat(r.stars)}</span>
              <span className="text-muted-foreground">{"☆".repeat(5 - r.stars)}</span>
            </span>
            <span className="ml-2">{r.displayName}</span>
            <span className="ml-2 text-xs font-normal text-muted-foreground">Verified Purchase</span>
          </p>
          <p className="text-xs text-muted-foreground">
            Quality {r.qualityRating}/5 · Value {r.valueRating}/5{FIT_LABEL[r.fitFeedback] ? ` · ${FIT_LABEL[r.fitFeedback]}` : ""} ·{" "}
            <time dateTime={r.createdAt}>{DATE.format(new Date(r.createdAt))}</time>
          </p>
          {r.text ? <p className="whitespace-pre-line text-sm">{r.text}</p> : null}
          {r.imageKeys.length > 0 ? (
            <ul className="flex flex-wrap gap-2 pt-1" aria-label="Customer photos">
              {r.imageKeys.map((key, i) => (
                <li key={key}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- approved review photo from the public bucket */}
                  <img src={publicImageUrl(key, 400)} alt={`Customer photo ${i + 1} from ${r.displayName}`} width={96} height={96} loading="lazy" className="size-24 rounded-md bg-muted object-cover" />
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
