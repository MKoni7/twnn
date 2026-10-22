import type { PublicReview } from "@/contracts/public";

const FIT_LABEL: Record<PublicReview["fitFeedback"], string> = {
  runs_small: "Runs small",
  true_to_size: "True to size",
  runs_large: "Runs large",
  not_applicable: "",
};

export function ReviewList({ reviews }: { reviews: PublicReview[] }) {
  if (reviews.length === 0) {
    return <p className="mt-3 text-muted-foreground">No reviews yet. Reviews appear here after customers receive their orders.</p>;
  }
  return (
    <ul className="mt-4 divide-y divide-border">
      {reviews.map((r) => (
        <li key={r.id} className="space-y-1.5 py-5">
          <p className="text-sm font-medium">
            <span aria-label={`${r.stars} out of 5 stars`}>{"★".repeat(r.stars)}{"☆".repeat(5 - r.stars)}</span>
            <span className="ml-2">{r.displayName}</span>
            <span className="ml-2 text-xs font-normal text-muted-foreground">Verified Purchase</span>
          </p>
          <p className="text-xs text-muted-foreground">
            Quality {r.qualityRating}/5 · Value {r.valueRating}/5{FIT_LABEL[r.fitFeedback] ? ` · ${FIT_LABEL[r.fitFeedback]}` : ""}
          </p>
          {r.text ? <p className="whitespace-pre-line text-sm">{r.text}</p> : null}
        </li>
      ))}
    </ul>
  );
}
