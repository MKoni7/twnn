import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/admin/action-form";
import { BUDGET_LABEL, privateImageUrl, REQUEST_STATUS_LABEL } from "@/components/admin/crm-labels";
import { InternalBadge, Section, SelectField, StatusChip, TextAreaField } from "@/components/admin/fields";
import { dateTime } from "@/components/admin/format";
import type { BudgetBucket, CustomRequestStatus } from "@/contracts/enums";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { listCategoriesAdmin } from "@/server/services/categories";
import { getCustomRequest } from "@/server/services/custom-requests-admin";
import { convertRequestAction, updateRequestAction } from "../actions";

export const metadata: Metadata = { title: "Custom request", robots: { index: false, follow: false } };

async function RequestDetail({ params }: { params: Promise<{ id: string }> }) {
  await requireAdminPage();
  const { id } = await params;
  const data = await getCustomRequest(id);
  if (!data) notFound();
  const { request: r, customer, links } = { request: data.request, customer: data.customer, links: data.contactLinks };
  const status = r.status as CustomRequestStatus;
  const categories = await listCategoriesAdmin();
  const canConvert = status !== "converted" && status !== "closed" && status !== "cannot_source";
  const statusOptions = [status, ...data.allowedNext].map((s) => ({ value: s, label: REQUEST_STATUS_LABEL[s] }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/admin/custom-requests" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
          Custom requests
        </Link>
        <h1 className="text-2xl font-semibold">{r.reference}</h1>
        <StatusChip value={status} label={REQUEST_STATUS_LABEL[status]} />
        <InternalBadge />
        <span className="text-sm text-muted-foreground">Received {dateTime(r.createdAt)}</span>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Request" internal>
          <dl className="space-y-2 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">Item</dt>
              <dd className="font-medium">{r.itemName}</dd>
            </div>
            {r.link ? (
              <div>
                <dt className="text-xs text-muted-foreground">Link supplied by the customer</dt>
                <dd className="break-all">
                  <a href={r.link} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-4">
                    {r.link}
                  </a>
                </dd>
              </div>
            ) : null}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <dt className="text-xs text-muted-foreground">Category</dt>
                <dd>{data.categoryName ?? "-"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Budget</dt>
                <dd>{r.budgetBucket ? BUDGET_LABEL[r.budgetBucket as BudgetBucket] : "-"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Size</dt>
                <dd>{r.size ?? "-"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Colour</dt>
                <dd>{r.colour ?? "-"}</dd>
              </div>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Quality preference</dt>
              <dd>{r.qualityPreference ?? "-"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Notes</dt>
              <dd className="whitespace-pre-line">{r.notes ?? "-"}</dd>
            </div>
          </dl>
        </Section>

        <Section title="Customer" internal>
          <p className="font-medium">
            <Link href={`/admin/customers/${customer.id}`} className="underline-offset-4 hover:underline">
              {customer.firstName} {customer.lastName}
            </Link>
          </p>
          <dl className="space-y-1 text-sm">
            <div className="flex gap-2">
              <dt className="w-24 text-muted-foreground">Email</dt>
              <dd>{r.contactEmail ?? customer.email ?? "-"}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="w-24 text-muted-foreground">Phone</dt>
              <dd>{r.contactPhone ?? customer.phone ?? "-"}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="w-24 text-muted-foreground">Prefers</dt>
              <dd>{r.contactPreferred ?? customer.preferredContact}</dd>
            </div>
            {customer.instagram ? (
              <div className="flex gap-2">
                <dt className="w-24 text-muted-foreground">Instagram</dt>
                <dd>{customer.instagram}</dd>
              </div>
            ) : null}
          </dl>
          <div className="flex flex-wrap gap-2 text-sm">
            {links.mailto ? (
              <a className="rounded-lg border px-2.5 py-1 hover:bg-muted" href={links.mailto}>
                Email
              </a>
            ) : null}
            {links.sms ? (
              <a className="rounded-lg border px-2.5 py-1 hover:bg-muted" href={links.sms}>
                SMS
              </a>
            ) : null}
            {links.whatsapp ? (
              <a className="rounded-lg border px-2.5 py-1 hover:bg-muted" href={links.whatsapp} target="_blank" rel="noopener noreferrer">
                WhatsApp
              </a>
            ) : null}
            {!links.mailto && !links.sms && !links.whatsapp ? <span className="text-muted-foreground">No contact channels on file.</span> : null}
          </div>
          <p className="text-xs text-muted-foreground">Prefilled links open your own mail or messaging app. Nothing is sent automatically.</p>
        </Section>
      </div>

      <Section title={`Photos (${data.images.length})`} internal description="Private: only signed-in admins can open these, via short-lived links.">
        {data.images.length === 0 ? (
          <p className="text-sm text-muted-foreground">The customer did not attach photos.</p>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {data.images.map((img, i) => (
              <li key={img.id}>
                <a href={privateImageUrl(img.storageKey, 1600)} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-lg border">
                  {/* Plain <img>: the admin route redirects to a signed URL; next/image would proxy and cache it. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={privateImageUrl(img.storageKey, 400)} alt={`Customer photo ${i + 1} of ${data.images.length}`} width={img.width ?? undefined} height={img.height ?? undefined} loading="lazy" className="aspect-square w-full object-cover" />
                </a>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Status and notes" internal>
          <ActionForm action={updateRequestAction} submitLabel="Save" success="Saved.">
            <input type="hidden" name="id" value={r.id} />
            <SelectField label="Status" name="status" defaultValue={status} options={statusOptions} />
            <TextAreaField label="Admin notes (never shown to the customer)" name="adminNotes" defaultValue={r.adminNotes ?? ""} maxLength={2000} rows={5} />
          </ActionForm>
        </Section>

        <Section title="Convert to product" internal description="Creates a draft product prefilled from this request and links it here. Pricing, sources and photos are added in the product editor.">
          {r.convertedProductId ? (
            <p className="text-sm">
              Converted.{" "}
              <Link href={`/admin/products/${r.convertedProductId}`} className="underline underline-offset-4">
                Open the draft product
              </Link>
            </p>
          ) : canConvert ? (
            <ActionForm action={convertRequestAction} submitLabel="Convert to draft product" success="Draft product created. Reload to open it.">
              <input type="hidden" name="id" value={r.id} />
              <SelectField
                label="Category"
                name="categoryId"
                defaultValue={r.categoryId ?? ""}
                options={[{ value: "", label: r.categoryId ? "Use the request's category" : "Choose a category" }, ...categories.map((c) => ({ value: c.id, label: c.parentName ? `${c.parentName} / ${c.name}` : c.name }))]}
              />
            </ActionForm>
          ) : (
            <p className="text-sm text-muted-foreground">Reopen the request to convert it.</p>
          )}
        </Section>
      </div>
    </div>
  );
}

export default function CustomRequestPage({ params }: PageProps<"/admin/custom-requests/[id]">) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <RequestDetail params={params} />
    </Suspense>
  );
}
