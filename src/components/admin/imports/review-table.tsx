"use client";

import { useRouter } from "next/navigation";
import { Fragment, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { publicImageUrl } from "@/lib/client/images";
import { yupooStoreOf } from "@/lib/yupoo-store";
import type { ActionResult } from "@/contracts/results";
import { ResultMessage } from "../action-form";
import { cad } from "../format";
import { InternalBadge } from "../fields";
import { TrashButton } from "../trash-button";
import { cn } from "@/lib/utils";
import { useSelection } from "./selection-context";

type Issue = { field: string; severity: "warning" | "error"; message: string };
export type ReviewRow = {
  id: string;
  rowNumber: number;
  status: string;
  selected: boolean;
  issues: Issue[];
  normalized: Record<string, string | undefined>;
  productId: string | null;
  /** Storage keys of the row's first uploaded photos (up to 3). */
  thumbKeys: string[];
  /** Every uploaded photo (ref name + storage key) in image_refs order; the first is the cover. */
  photos: { ref: string; key: string }[];
  preview: {
    acquisitionCents: number;
    recommendedCents: number;
    effectiveCents: number;
    marginCents: number;
    overridden: boolean;
    standaloneLogisticsCents: number | null;
  } | null;
};

type Act<T> = (input: unknown) => Promise<ActionResult<T>>;

const EDIT_FIELDS: { key: string; label: string; wide?: boolean }[] = [
  { key: "product_name", label: "Product name", wide: true },
  { key: "category", label: "Category" },
  { key: "subcategory", label: "Subcategory" },
  { key: "quality_tier", label: "Quality tier / colour name" },
  { key: "product_key", label: "Product key" },
  { key: "cny_cost", label: "CNY cost" },
  { key: "china_domestic_shipping", label: "CN domestic shipping" },
  { key: "public_selling_price", label: "Selling price (CAD)" },
  { key: "comparable_retail", label: "Comparable retail" },
  { key: "value_tier", label: "Value tier" },
  { key: "weight_g", label: "Weight (g)" },
  { key: "bulk_class", label: "Bulk class" },
  { key: "audience", label: "Audience" },
  { key: "brand", label: "Brand" },
  { key: "verified", label: "Verified" },
  { key: "availability", label: "Availability" },
  { key: "size_options", label: "Sizes (|)" },
  { key: "colour_options", label: "Colours (|)" },
  { key: "supplier", label: "Supplier" },
  { key: "platform", label: "Platform" },
  { key: "private_source_url", label: "Source URL", wide: true },
  { key: "image_refs", label: "Image refs (|)", wide: true },
  { key: "description", label: "Description", wide: true },
];

const CHIP: Record<string, string> = {
  valid: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  warning: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  error: "bg-red-500/10 text-red-700 dark:text-red-400",
  published: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  skipped: "bg-muted text-muted-foreground",
};

const input = "w-full rounded-lg border border-input bg-background px-2 py-1 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export function ReviewTable({
  batchId,
  rows,
  open,
  editRow,
  selectRows,
  deleteRow,
}: {
  batchId: string;
  rows: ReviewRow[];
  /** False once the batch is completed: nothing is editable. */
  open: boolean;
  editRow: Act<{ status: string }>;
  selectRows: Act<{ changed: number }>;
  deleteRow: Act<void>;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [, startSelect] = useTransition();
  const [editing, setEditing] = useState<string | null>(null);
  const [result, setResult] = useState<ActionResult<unknown> | null>(null);
  // The tick shows at once; the server call and refresh run in the background and settle the real state.
  const selection = useSelection();

  function toggle(row: ReviewRow, selected: boolean, was: boolean) {
    startSelect(async () => {
      selection.pick({ kind: "row", id: row.id, now: selected, was });
      const res = await selectRows({ batchId, rowIds: [row.id], selected });
      setResult(res.ok ? null : res);
      router.refresh();
    });
  }

  function save(row: ReviewRow, form: HTMLFormElement) {
    const data = new FormData(form);
    const changed: Record<string, string> = {};
    for (const f of EDIT_FIELDS) {
      const v = String(data.get(f.key) ?? "").trim();
      if (v !== (row.normalized[f.key] ?? "")) changed[f.key] = v;
    }
    const create = data.get("create_supplier") === "on" ? "yes" : "";
    if (create !== (row.normalized.create_supplier === "yes" ? "yes" : "")) changed.create_supplier = create;
    if (Object.keys(changed).length === 0) return setEditing(null);
    start(async () => {
      const res = await editRow({ rowId: row.id, normalized: changed });
      setResult(res);
      if (res.ok) setEditing(null);
      router.refresh();
    });
  }

  /** Moves one photo to the front of image_refs: it becomes the product's (or colourway's) cover. */
  function makeCover(row: ReviewRow, ref: string) {
    const refs = (row.normalized.image_refs ?? "").split("|").filter(Boolean);
    const at = refs.findIndex((r) => r.toLowerCase() === ref);
    if (at <= 0) return;
    const next = [refs[at]!, ...refs.slice(0, at), ...refs.slice(at + 1)].join("|");
    start(async () => {
      const res = await editRow({ rowId: row.id, normalized: { image_refs: next } });
      setResult(res.ok ? null : res);
      router.refresh();
    });
  }

  return (
    <div className="space-y-2">
      <ResultMessage result={result} />
      <div className="overflow-x-auto rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8">Sel</TableHead>
              <TableHead>#</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>
                <span className="sr-only">Photo</span>
              </TableHead>
              <TableHead>Product</TableHead>
              <TableHead>Category</TableHead>
              <TableHead>
                CNY cost <InternalBadge />
              </TableHead>
              <TableHead>
                Acquisition <InternalBadge />
              </TableHead>
              <TableHead>Recommended</TableHead>
              <TableHead>Effective</TableHead>
              <TableHead>
                Margin <InternalBadge />
              </TableHead>
              <TableHead>Logistics est.</TableHead>
              <TableHead>Issues</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={14} className="py-8 text-center text-muted-foreground">
                  No rows match.
                </TableCell>
              </TableRow>
            ) : null}
            {rows.map((r) => {
              const selectable = open && (r.status === "valid" || r.status === "warning");
              const p = r.preview;
              const checked = selection.shown(r.id, r.selected, selectable);
              return (
                <Fragment key={r.id}>
                  <TableRow className={cn(r.status === "error" && "bg-red-500/5")}>
                    <TableCell>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!selectable}
                        onChange={(e) => toggle(r, e.target.checked, checked)}
                        aria-label={`Select row ${r.rowNumber}`}
                      />
                    </TableCell>
                    <TableCell>{r.rowNumber}</TableCell>
                    <TableCell>
                      <span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-medium", CHIP[r.status] ?? "bg-muted")}>{r.status}</span>
                    </TableCell>
                    <TableCell>
                      {r.thumbKeys.length ? (
                        <div className="flex gap-1">
                          {r.thumbKeys.map((key) => (
                            // eslint-disable-next-line @next/next/no-img-element -- pre-sized WebP from our bucket, no optimizer (ARCHITECTURE.md §7)
                            <img
                              key={key}
                              src={publicImageUrl(key, 400)}
                              alt=""
                              width={56}
                              height={56}
                              loading="lazy"
                              decoding="async"
                              // max-w-none: a table squeezes a max-width:100% image to nothing.
                              className="size-14 max-w-none shrink-0 rounded-md border bg-muted object-cover"
                            />
                          ))}
                        </div>
                      ) : (
                        <div className="flex size-14 items-center justify-center rounded-md border bg-muted text-[10px] text-muted-foreground">No photo</div>
                      )}
                    </TableCell>
                    <TableCell className="min-w-48">
                      <div className="font-medium">
                        {r.normalized.product_name || "(no name)"}
                        {r.normalized.ai_suggested === "yes" ? (
                          <span className="ml-1.5 rounded bg-violet-500/15 px-1 py-0.5 align-middle text-[10px] font-semibold text-violet-700 dark:text-violet-300">AI</span>
                        ) : r.normalized.ai_suggested === "failed" ? (
                          <span className="ml-1.5 rounded bg-muted px-1 py-0.5 align-middle text-[10px] font-semibold text-muted-foreground">AI failed</span>
                        ) : null}
                      </div>
                      {r.normalized.option_axis === "colour" ? (
                        <div className="text-xs">
                          <span className="rounded bg-sky-500/15 px-1 py-0.5 font-medium text-sky-800 dark:text-sky-300">Colour: {r.normalized.quality_tier ?? "?"}</span>
                        </div>
                      ) : null}
                      {r.normalized.source_title ? <div className="text-xs text-muted-foreground">Was: {r.normalized.source_title}</div> : null}
                      {r.normalized.size_options ? <div className="text-xs text-muted-foreground">Sizes: {r.normalized.size_options.split("|").join(", ")}</div> : null}
                      <div className="text-xs text-muted-foreground">
                        {r.normalized.quality_tier ? `${r.normalized.quality_tier} · ` : ""}
                        {r.normalized.supplier ?? yupooStoreOf(r.normalized.private_source_url) ?? "no supplier"}
                      </div>
                    </TableCell>
                    <TableCell>
                      {r.normalized.category}
                      {r.normalized.subcategory ? ` / ${r.normalized.subcategory}` : ""}
                    </TableCell>
                    <TableCell>{r.normalized.cny_cost ? `CNY ${r.normalized.cny_cost}` : "-"}</TableCell>
                    <TableCell>{p ? cad(p.acquisitionCents) : "-"}</TableCell>
                    <TableCell>{p ? cad(p.recommendedCents) : "-"}</TableCell>
                    <TableCell>
                      {p ? cad(p.effectiveCents) : "-"}
                      {p?.overridden ? <span className="ml-1 text-xs text-amber-700 dark:text-amber-400">override</span> : null}
                    </TableCell>
                    <TableCell>{p ? cad(p.marginCents) : "-"}</TableCell>
                    <TableCell>{p ? cad(p.standaloneLogisticsCents) : "-"}</TableCell>
                    <TableCell className="min-w-56 text-xs">
                      {r.issues.length === 0 ? (
                        <span className="text-muted-foreground">None</span>
                      ) : (
                        <ul className="space-y-0.5">
                          {r.issues.map((i, n) => (
                            <li key={n} className={i.severity === "error" ? "text-destructive" : "text-amber-700 dark:text-amber-400"}>
                              <span className="font-medium">{i.field}:</span> {i.message}
                            </li>
                          ))}
                        </ul>
                      )}
                    </TableCell>
                    <TableCell>
                      {r.productId ? (
                        <a className="text-sm underline-offset-4 hover:underline" href={`/admin/products/${r.productId}`}>
                          Open
                        </a>
                      ) : open ? (
                        <span className="inline-flex items-center gap-1">
                          {r.status !== "skipped" ? (
                            <Button type="button" size="sm" variant="outline" onClick={() => setEditing(editing === r.id ? null : r.id)}>
                              {editing === r.id ? "Close" : "Edit"}
                            </Button>
                          ) : null}
                          <TrashButton
                            action={() => deleteRow({ batchId, rowId: r.id })}
                            label={`Delete row ${r.rowNumber}`}
                            confirmText={`Delete row ${r.rowNumber}${r.normalized.product_name ? ` "${r.normalized.product_name}"` : ""} and its photos from this import? This cannot be undone.`}
                          />
                        </span>
                      ) : null}
                    </TableCell>
                  </TableRow>
                  {editing === r.id ? (
                    <TableRow>
                      <TableCell colSpan={14} className="bg-muted/30">
                        <form
                          className="space-y-3"
                          onSubmit={(e) => {
                            e.preventDefault();
                            save(r, e.currentTarget);
                          }}
                        >
                          {r.photos.length ? (
                            <div className="space-y-1">
                              <p className="text-xs font-medium">Photos: click one to make it the cover (shown first, and as the colour thumbnail)</p>
                              <div className="flex flex-wrap gap-2">
                                {r.photos.map((p, i) => (
                                  <button
                                    key={p.ref}
                                    type="button"
                                    disabled={pending || i === 0}
                                    onClick={() => makeCover(r, p.ref)}
                                    aria-label={i === 0 ? `Photo ${i + 1}, the cover` : `Make photo ${i + 1} the cover`}
                                    className={cn("relative rounded-md border-2", i === 0 ? "border-foreground" : "border-transparent hover:border-muted-foreground")}
                                  >
                                    {/* eslint-disable-next-line @next/next/no-img-element -- pre-sized WebP from our bucket, no optimizer (ARCHITECTURE.md §7) */}
                                    <img src={publicImageUrl(p.key, 400)} alt="" width={80} height={80} loading="lazy" className="size-20 max-w-none rounded object-cover" />
                                    {i === 0 ? <span className="absolute bottom-0.5 left-0.5 rounded bg-foreground px-1 text-[10px] text-background">Cover</span> : null}
                                  </button>
                                ))}
                              </div>
                            </div>
                          ) : null}
                          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
                            {EDIT_FIELDS.map((f) => (
                              <label key={f.key} className={cn("flex flex-col gap-1", f.wide && "sm:col-span-2")}>
                                <span className="text-xs font-medium">{f.label}</span>
                                {f.key === "description" ? (
                                  <textarea name={f.key} rows={3} defaultValue={r.normalized[f.key] ?? ""} className={input} />
                                ) : (
                                  <input name={f.key} defaultValue={r.normalized[f.key] ?? ""} className={input} />
                                )}
                              </label>
                            ))}
                            <label className="flex items-center gap-2 text-sm">
                              <input type="checkbox" name="create_supplier" defaultChecked={r.normalized.create_supplier === "yes"} /> Create this supplier if missing
                            </label>
                          </div>
                          <div className="flex gap-2">
                            <Button type="submit" size="sm" disabled={pending}>
                              {pending ? "Saving…" : "Save and re-check"}
                            </Button>
                            <Button type="button" size="sm" variant="outline" onClick={() => setEditing(null)}>
                              Cancel
                            </Button>
                          </div>
                        </form>
                      </TableCell>
                    </TableRow>
                  ) : null}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
