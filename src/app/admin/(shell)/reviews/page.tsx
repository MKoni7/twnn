import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/admin/action-form";
import { FIT_LABEL, privateImageUrl } from "@/components/admin/crm-labels";
import { InternalBadge, StatusChip } from "@/components/admin/fields";
import { dateTime } from "@/components/admin/format";
import { REVIEW_STATUS } from "@/contracts/enums";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { listReviewsAdmin } from "@/server/services/reviews-admin";
import { moderateReviewAction } from "./actions";

export const metadata: Metadata = { title: "Reviews", robots: { index: false, follow: false } };

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const LABEL: Record<string, string> = { pending: "Pending approval", approved: "Approved", rejected: "Rejected" };

async function Reviews({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage();
  const sp = await searchParams;
  const data = await listReviewsAdmin(Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, first(v)])));
  const { query } = data;
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const href = (status: string, page = 1) => `/admin/reviews?status=${status}${page > 1 ? `&page=${page}` : ""}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">Reviews</h1>
        <InternalBadge />
      </div>

      <nav aria-label="Review status" className="flex flex-wrap gap-1.5">
        {REVIEW_STATUS.values.map((s) => (
          <Link key={s} href={href(s)} aria-current={query.status === s ? "page" : undefined} className={`rounded-full border px-3 py-1 text-sm ${query.status === s ? "bg-foreground text-background" : "hover:bg-muted"}`}>
            {LABEL[s]} <span className="text-xs opacity-70">{data.counts[s] ?? 0}</span>
          </Link>
        ))}
      </nav>

      {data.rows.length === 0 ? <p className="rounded-xl border p-6 text-center text-sm text-muted-foreground">No {LABEL[query.status]?.toLowerCase()} reviews.</p> : null}

      <ul className="space-y-3">
        {data.rows.map((r) => (
          <li key={r.id} className="space-y-3 rounded-xl border p-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">{r.productName}</span>
              <StatusChip value={r.status} label={LABEL[r.status]} />
              <span className="text-muted-foreground">
                by {r.displayName} · order{" "}
                <Link href={`/admin/orders/${r.orderNumber}`} className="underline underline-offset-4">
                  #{r.orderNumber}
                </Link>{" "}
                ·{" "}
                <Link href={`/admin/customers/${r.customerId}`} className="underline underline-offset-4">
                  customer
                </Link>{" "}
                · {dateTime(r.createdAt)}
              </span>
            </div>
            <p className="text-sm">
              <span className="font-medium">{r.stars} / 5</span> overall · quality {r.qualityRating} / 5 · value {r.valueRating} / 5 · fit: {FIT_LABEL[r.fitFeedback] ?? r.fitFeedback}
            </p>
            {r.text ? <p className="whitespace-pre-line text-sm">{r.text}</p> : <p className="text-sm text-muted-foreground">No written review.</p>}
            {r.images.length > 0 ? (
              <ul className="flex flex-wrap gap-2">
                {r.images.map((img, i) => (
                  <li key={img.id}>
                    <a href={privateImageUrl(img.storageKey, 1600)} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-lg border">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={privateImageUrl(img.storageKey, 400)} alt={`Review photo ${i + 1} of ${r.images.length}`} loading="lazy" className="size-24 object-cover" />
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="flex flex-wrap gap-3">
              {r.status !== "approved" ? (
                <ActionForm action={moderateReviewAction} submitLabel="Approve" success="Approved. It is now public." className="flex items-center gap-2">
                  <input type="hidden" name="id" value={r.id} />
                  <input type="hidden" name="decision" value="approve" />
                </ActionForm>
              ) : null}
              {r.status !== "rejected" ? (
                <ActionForm action={moderateReviewAction} submitLabel={r.status === "approved" ? "Take down" : "Reject"} variant="destructive" success="Rejected." className="flex items-center gap-2">
                  <input type="hidden" name="id" value={r.id} />
                  <input type="hidden" name="decision" value="reject" />
                </ActionForm>
              ) : null}
            </div>
            {r.status === "pending" ? <p className="text-xs text-muted-foreground">Approving publishes the review with a Verified Purchase badge and copies its photos to the public bucket.</p> : null}
          </li>
        ))}
      </ul>

      {pages > 1 ? (
        <nav aria-label="Pagination" className="flex items-center gap-3 text-sm">
          {query.page > 1 ? <Link href={href(query.status, query.page - 1)}>Previous</Link> : null}
          <span>
            Page {query.page} of {pages}
          </span>
          {query.page < pages ? <Link href={href(query.status, query.page + 1)}>Next</Link> : null}
        </nav>
      ) : null}
    </div>
  );
}

export default function ReviewsPage({ searchParams }: PageProps<"/admin/reviews">) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <Reviews searchParams={searchParams} />
    </Suspense>
  );
}
