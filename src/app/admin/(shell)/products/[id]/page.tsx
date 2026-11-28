import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/admin/action-form";
import { TrashButton } from "@/components/admin/trash-button";
import { CoverPicker } from "@/components/admin/cover-picker";
import { LazyDetails } from "@/components/admin/lazy-details";
import { cad, amountText } from "@/components/admin/format";
import { CheckField, Section, SelectField, StatusChip, TextField } from "@/components/admin/fields";
import { ImageUploader } from "@/components/admin/image-uploader";
import { ProductForm } from "@/components/admin/product-form";
import { SourceForm } from "@/components/admin/source-form";
import { TierForm } from "@/components/admin/tier-form";
import { Button } from "@/components/ui/button";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { publicImageUrl } from "@/lib/client/images";
import { listCategoriesAdmin } from "@/server/services/categories";
import { getProductAdmin } from "@/server/services/products";
import { listSuppliers } from "@/server/services/suppliers";
import {
  attachImageAction,
  attestBrandAction,
  deactivateSourceAction,
  deleteImageAction,
  deleteTierAction,
  generateVariantsAction,
  moveImageAction,
  renameTierAction,
  showTierFirstAction,
  setCoverImageAction,
  previewEngineAction,
  saveProductAction,
  saveSourceAction,
  saveTierAction,
  setStatusAction,
  updateImageAltAction,
  updateVariantAction,
} from "../actions";

export const metadata: Metadata = { title: "Edit product", robots: { index: false, follow: false } };

const AVAILABILITY = [
  { value: "available", label: "Available" },
  { value: "check_availability", label: "Check availability" },
  { value: "unavailable", label: "Unavailable" },
];

async function Editor({ params }: { params: Promise<{ id: string }> }) {
  await requireAdminPage();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [detail, categories, suppliers] = await Promise.all([getProductAdmin(id), listCategoriesAdmin(), listSuppliers()]);
  if (!detail) notFound();
  const { product, internal, tiers, variants, images, publishIssues } = detail;
  const activeCats = categories.filter((c) => c.active || c.id === product.categoryId);
  const live = product.status === "active";
  // Cover picker: click the cover (or a colour's thumbnail) to choose another photo in a pop-up.
  const colourway = product.optionAxis === "colour";
  const tierName = new Map(tiers.map((t) => [t.tier.id, t.tier.displayName]));
  const pickerImage = (i: (typeof images)[number]) => ({
    id: i.id,
    url: publicImageUrl(i.storageKey, 400),
    alt: i.alt,
    label: colourway && i.tierId ? tierName.get(i.tierId) : undefined,
  });
  const allChoices = images.map(pickerImage);
  type TierEntry = (typeof tiers)[number];
  // Colour rows show the money at a glance; acquisition comes from the same engine run as the live price panel.
  const costCny = ({ sources }: TierEntry) => {
    const primary = sources.find((s) => s.role === "primary" && s.active);
    return primary ? `¥${amountText(primary.costFen)}` : "—";
  };
  const acquisitionCad = ({ acquisitionCents }: TierEntry) => (acquisitionCents === null ? "—" : cad(acquisitionCents));
  const tierHeader = ({ tier, pricing }: TierEntry) => (
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="font-semibold">{tier.displayName}</h3>
      {tier.isCustomerFacing ? null : <StatusChip value="draft" label="Hidden default" />}
      {!tier.active ? <StatusChip value="inactive" label="Inactive" /> : null}
      <span className="text-sm text-muted-foreground">
        Current {cad(tier.currentPriceCents)} · recommended {cad(pricing.recommendedPriceCents)} · margin {cad(pricing.expectedMarginCents)}
      </span>
    </div>
  );
  const tierBody = ({ tier, pricing, sources }: TierEntry) => {
    const primary = sources.find((s) => s.role === "primary" && s.active);
    return (
      <>
    <TierForm
      save={saveTierAction}
      preview={previewEngineAction}
      values={{
        id: tier.id,
        productId: product.id,
        code: tier.code,
        displayName: tier.displayName,
        description: tier.description,
        isCustomerFacing: tier.isCustomerFacing,
        sortOrder: tier.sortOrder,
        active: tier.active,
        valueTier: pricing.valueTier,
        comparableRetail: amountText(pricing.comparableRetailCents),
        manualOverridePrice: amountText(pricing.manualOverridePriceCents),
        overrideReason: pricing.overrideReason ?? "",
        primaryCostCny: primary ? amountText(primary.costFen) : null,
        primaryDomesticCny: primary ? amountText(primary.estimatedDomesticFen) : null,
        categoryId: product.categoryId,
        estimatedWeightG: internal?.estimatedWeightG ?? null,
      }}
    />
    <div className="space-y-2">
      <h4 className="text-sm font-semibold">Sources</h4>
      {sources.map((s) => (
        <div key={s.id}>
          <p className="mb-1 text-xs text-muted-foreground">
            {s.supplierName} · {s.role}
            {s.active ? "" : " · inactive"}
          </p>
          <SourceForm
            tierId={tier.id}
            productId={product.id}
            suppliers={suppliers}
            save={saveSourceAction}
            deactivate={deactivateSourceAction}
            values={{
              id: s.id,
              supplierId: s.supplierId,
              role: s.role,
              platform: s.platform ?? "other",
              sourceUrl: s.sourceUrl ?? "",
              costFen: s.costFen,
              estimatedDomesticFen: s.estimatedDomesticFen,
              notes: s.notes ?? "",
              active: s.active,
            }}
          />
        </div>
      ))}
      <details className="rounded-lg border p-2">
        <summary className="cursor-pointer text-sm font-medium">Add source</summary>
        <div className="mt-2">
          <SourceForm tierId={tier.id} productId={product.id} suppliers={suppliers} save={saveSourceAction} />
        </div>
      </details>
    </div>
      </>
    );
  };


  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/admin/products" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
          Products
        </Link>
        <h1 className="text-2xl font-semibold">{product.name}</h1>
        <StatusChip value={product.status} />
        {live ? (
          <Link href={`/product/${product.slug}`} className="text-sm underline-offset-4 hover:underline">
            View on storefront
          </Link>
        ) : null}
      </div>

      <Section title="Publishing" description="A product goes live only when every rule below is met.">
        {publishIssues.length === 0 ? (
          <p className="text-sm text-emerald-700 dark:text-emerald-400">All publish rules are met.</p>
        ) : (
          <ul className="list-disc space-y-1 pl-5 text-sm text-destructive">
            {publishIssues.map((i) => (
              <li key={i.code}>{i.message}</li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-2">
          {(["active", "inactive", "draft", "archived"] as const)
            .filter((s) => s !== product.status)
            .map((s) => (
              <ActionForm key={s} action={setStatusAction} hideSubmit className="inline" success="Status updated.">
                <input type="hidden" name="productId" value={product.id} />
                <Button type="submit" name="status" value={s} size="sm" variant={s === "active" ? "default" : "outline"} disabled={s === "active" && publishIssues.length > 0}>
                  {s === "active" ? "Publish" : s === "inactive" ? "Deactivate" : s === "draft" ? "Move to draft" : "Archive"}
                </Button>
              </ActionForm>
            ))}
        </div>
      </Section>

      <ProductForm
        action={saveProductAction}
        categories={activeCats}
        values={{
          id: product.id,
          name: product.name,
          slug: product.slug,
          description: product.description,
          categoryId: product.categoryId,
          audience: product.audience,
          brand: product.brand ?? "",
          isVerifiedQuality: product.isVerifiedQuality,
          estimatedWeightG: internal?.estimatedWeightG ?? null,
          actualWarehouseWeightG: internal?.actualWarehouseWeightG ?? null,
          bulkClass: internal?.bulkClass ?? "normal",
          shippingClass: internal?.shippingClass ?? "standard",
          boxRemoval: internal?.boxRemoval ?? false,
          notes: internal?.notes ?? "",
        }}
      />

      {product.brand ? (
        <Section title="Brand attestation" internal description="Branded goods must be legitimate and authorized (no counterfeits). Required before the product can go live.">
          {internal?.brandAttestedAt ? (
            <p className="text-sm">Attested for “{product.brand}” on {new Date(internal.brandAttestedAt).toLocaleDateString("en-CA")}.</p>
          ) : (
            <ActionForm action={attestBrandAction} submitLabel="Attest legitimate goods" success="Attestation recorded.">
              <input type="hidden" name="productId" value={product.id} />
              <CheckField label={`I confirm “${product.brand}” goods sold here are genuine or authorized, not counterfeit.`} name="confirm" required />
            </ActionForm>
          )}
        </Section>
      ) : null}

      {colourway ? (
        <Section title={`Colours (${tiers.length})`} internal description="Click a photo to choose the one customers see for that colour. Show first: the colour the product page opens on (its photo is the cover).">
          <ul className="divide-y rounded-xl border bg-background">
            {tiers.map((t, idx) => {
              const photos = allChoices.filter((_, i) => images[i]!.tierId === t.tier.id);
              return (
                <li key={t.tier.id} className="p-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="w-12 shrink-0">
                      {photos.length > 0 ? (
                        <CoverPicker productId={product.id} scope="tier" size="sm" current={photos[0]!} choices={photos} title={t.tier.displayName} setCover={setCoverImageAction} />
                      ) : (
                        <div className="flex h-15 w-12 items-center justify-center rounded-md border text-[10px] text-muted-foreground">No photo</div>
                      )}
                    </div>
                    <ActionForm action={renameTierAction} submitLabel="Save" success="Saved." className="flex min-w-56 flex-1 items-center gap-2">
                      <input type="hidden" name="productId" value={product.id} />
                      <input type="hidden" name="tierId" value={t.tier.id} />
                      <input
                        name="displayName"
                        defaultValue={t.tier.displayName}
                        required
                        maxLength={80}
                        aria-label="Colour name"
                        className="min-w-0 flex-1 rounded-lg border border-input bg-background px-2 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                      />
                    </ActionForm>
                    <dl className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs tabular-nums">
                      <div>
                        <dt className="text-muted-foreground">Price</dt>
                        <dd className="text-sm font-medium">{cad(t.tier.currentPriceCents)}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Cost</dt>
                        <dd className="text-sm">{costCny(t)}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Acquisition</dt>
                        <dd className="text-sm">{acquisitionCad(t)}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Margin</dt>
                        <dd className="text-sm">{cad(t.pricing.expectedMarginCents)}</dd>
                      </div>
                    </dl>
                    {idx === 0 ? (
                      <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">Shown first</span>
                    ) : (
                      <ActionForm action={showTierFirstAction} hideSubmit className="inline">
                        <input type="hidden" name="productId" value={product.id} />
                        <input type="hidden" name="tierId" value={t.tier.id} />
                        <Button type="submit" size="xs" variant="outline">
                          Show first
                        </Button>
                      </ActionForm>
                    )}
                    {!t.tier.active ? <StatusChip value="inactive" label="Inactive" /> : null}
                    <span className="ml-auto">
                      <TrashButton
                        action={deleteTierAction.bind(null, product.id, t.tier.id)}
                        label={`Delete colour ${t.tier.displayName}`}
                        confirmText={`Delete the colour "${t.tier.displayName}" and its photos? This cannot be undone. (A colour that was already ordered is hidden from the shop instead, to keep order history.)`}
                      />
                    </span>
                  </div>
                  <LazyDetails summary="Details" className="mt-1">
                    <div className="mt-2 space-y-3">
                      {tierHeader(t)}
                      {tierBody(t)}
                    </div>
                  </LazyDetails>
                </li>
              );
            })}
          </ul>
        <details className="rounded-xl border p-3">
          <summary className="cursor-pointer text-sm font-semibold">Add quality tier</summary>
          <div className="mt-3">
            <TierForm
              save={saveTierAction}
              preview={previewEngineAction}
              values={{
                productId: product.id,
                code: "",
                displayName: "",
                description: "",
                isCustomerFacing: true,
                sortOrder: tiers.length,
                active: true,
                valueTier: "standard",
                comparableRetail: "",
                manualOverridePrice: "",
                overrideReason: "",
                primaryCostCny: null,
                primaryDomesticCny: null,
                categoryId: product.categoryId,
                estimatedWeightG: internal?.estimatedWeightG ?? null,
              }}
            />
          </div>
        </details>
        </Section>
      ) : null}

      <Section title="Images" description="First image is the cover. Customers see re-encoded WebP copies; originals are never stored.">
        {images.length === 0 ? <p className="text-sm text-muted-foreground">No images yet.</p> : null}
        {!colourway && images.length > 1 ? (
          <div className="flex items-center gap-3">
            <div className="w-16">
              <CoverPicker productId={product.id} scope="product" current={allChoices[0]!} choices={allChoices} title="Cover photo" setCover={setCoverImageAction} />
            </div>
            <p className="text-sm text-muted-foreground">
              <span className="font-medium text-foreground">Cover photo</span>: what customers see first. Click it to choose another.
            </p>
          </div>
        ) : null}
        <details open={images.length <= 12} className="rounded-lg border p-2">
        <summary className="cursor-pointer text-sm font-medium">All photos ({images.length}): alt text, order, delete</summary>
        <ul className="mt-2 grid gap-3 sm:grid-cols-2">
          {images.map((img, idx) => (
            <li key={img.id} className="flex gap-3 rounded-lg border p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={publicImageUrl(img.storageKey, 400)} alt={img.alt} width={64} height={80} className="h-20 w-16 rounded object-cover" />
              <div className="flex-1 space-y-2">
                <ActionForm action={updateImageAltAction} submitLabel="Save alt" success="Alt text saved." className="flex items-end gap-2">
                  <input type="hidden" name="productId" value={product.id} />
                  <input type="hidden" name="imageId" value={img.id} />
                  <TextField label="Alt text" name="alt" defaultValue={img.alt} required maxLength={200} className="flex-1" />
                </ActionForm>
                <div className="flex gap-2">
                  {(["up", "down"] as const).map((d) => (
                    <ActionForm key={d} action={moveImageAction} hideSubmit className="inline">
                      <input type="hidden" name="productId" value={product.id} />
                      <input type="hidden" name="imageId" value={img.id} />
                      <input type="hidden" name="direction" value={d} />
                      <Button type="submit" size="xs" variant="outline" disabled={(d === "up" && idx === 0) || (d === "down" && idx === images.length - 1)}>
                        Move {d}
                      </Button>
                    </ActionForm>
                  ))}
                  <ActionForm action={deleteImageAction} submitLabel="Delete" variant="destructive" success="Image deleted." className="inline">
                    <input type="hidden" name="productId" value={product.id} />
                    <input type="hidden" name="imageId" value={img.id} />
                  </ActionForm>
                </div>
              </div>
            </li>
          ))}
        </ul>
        </details>
        <ImageUploader productId={product.id} attach={attachImageAction} tiers={tiers.map((t) => ({ id: t.tier.id, name: t.tier.displayName }))} />
      </Section>

      <Section title="Variants" description="Sizes x colours. Existing combinations are kept; generating only adds missing ones.">
        <ActionForm action={generateVariantsAction} submitLabel="Generate variants" success="Variants generated.">
          <input type="hidden" name="productId" value={product.id} />
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField label="Sizes" name="sizes" placeholder="S, M, L, XL" hint="Comma separated. Leave empty for none." />
            <TextField label="Colours" name="colours" placeholder="Black, White" hint="Comma separated. Leave empty for none." />
          </div>
        </ActionForm>
        {variants.length ? (
          <div className="overflow-x-auto">
            <ul className="space-y-2">
              {variants.map((v) => (
                <li key={v.id} className="rounded-lg border p-2">
                  <ActionForm action={updateVariantAction} submitLabel="Save" success="Variant saved." className="flex flex-wrap items-end gap-3">
                    <input type="hidden" name="productId" value={product.id} />
                    <input type="hidden" name="id" value={v.id} />
                    <span className="w-40 pb-2 text-sm font-medium">{[v.size, v.colour].filter(Boolean).join(" / ")}</span>
                    <SelectField label="Availability" name="availability" defaultValue={v.availability} options={AVAILABILITY} />
                    <TextField label="Weight override (g) · Internal" name="weightOverrideG" type="number" min={1} defaultValue={v.weightOverrideG ?? ""} className="w-44" />
                    <TextField label="Sort" name="sortOrder" type="number" min={0} defaultValue={v.sortOrder} className="w-20" />
                    <CheckField label="Active" name="active" defaultChecked={v.active} />
                  </ActionForm>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No variants. Customers can still request the product without a size or colour.</p>
        )}
      </Section>

      {colourway ? null : (
      <Section title="Quality tiers, sources and pricing" internal description={`FX in use (read-only, from settings v${detail.settingsVersionId}): 1 CNY = ${detail.fxRate} CAD. Prices are CAD; costs are CNY.`}>
        {tiers.map((t) => (
          <div key={t.tier.id} className="space-y-3 rounded-xl border bg-background p-3">
            {tierHeader(t)}
            {tierBody(t)}
          </div>
        ))}
        <details className="rounded-xl border p-3">
          <summary className="cursor-pointer text-sm font-semibold">Add quality tier</summary>
          <div className="mt-3">
            <TierForm
              save={saveTierAction}
              preview={previewEngineAction}
              values={{
                productId: product.id,
                code: "",
                displayName: "",
                description: "",
                isCustomerFacing: true,
                sortOrder: tiers.length,
                active: true,
                valueTier: "standard",
                comparableRetail: "",
                manualOverridePrice: "",
                overrideReason: "",
                primaryCostCny: null,
                primaryDomesticCny: null,
                categoryId: product.categoryId,
                estimatedWeightG: internal?.estimatedWeightG ?? null,
              }}
            />
          </div>
        </details>
      </Section>
      )}
    </div>
  );
}

export default function EditProductPage({ params }: PageProps<"/admin/products/[id]">) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <Editor params={params} />
    </Suspense>
  );
}
