"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/contracts/results";
import { ResultMessage } from "../action-form";

type Option = { value: string; label: string };
type MapAction = (input: unknown) => Promise<ActionResult<{ rows: number }>>;

const select = "rounded-lg border border-input bg-background px-2 py-1.5 text-sm";

function Item({ batchId, kind, label, rows, from, fromSub, options, map }: {
  batchId: string;
  kind: "category" | "supplier";
  label: string;
  rows: number;
  from: string;
  fromSub?: string;
  options: Option[];
  map: MapAction;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [value, setValue] = useState("");
  const [result, setResult] = useState<ActionResult<unknown> | null>(null);

  function apply() {
    if (!value) return;
    start(async () => {
      const input =
        kind === "category"
          ? { batchId, field: "category", from, fromSub: fromSub ?? "", categoryId: value }
          : { batchId, field: "supplier", from, to: value };
      setResult(await map(input));
      router.refresh();
    });
  }

  return (
    <li className="space-y-1 rounded-lg border p-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm">
          <span className="font-medium">{label}</span> <span className="text-muted-foreground">({rows} row{rows === 1 ? "" : "s"})</span>
        </span>
        <select value={value} onChange={(e) => setValue(e.target.value)} className={select} aria-label={`Map ${label}`}>
          <option value="">Choose…</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <Button type="button" size="sm" variant="outline" disabled={!value || pending} onClick={apply}>
          {pending ? "Applying…" : "Apply to all these rows"}
        </Button>
      </div>
      <ResultMessage result={result} />
    </li>
  );
}

/** Unknown category / supplier names found in the file, each mapped once for every row that uses it. */
export function MappingPanel({
  batchId,
  unresolved,
  categories,
  suppliers,
  map,
}: {
  batchId: string;
  unresolved: { category: { category: string; subcategory: string; rows: number }[]; supplier: { name: string; rows: number }[] };
  categories: Option[];
  suppliers: Option[];
  map: MapAction;
}) {
  if (unresolved.category.length === 0 && unresolved.supplier.length === 0) return null;
  return (
    <div className="space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4">
      <h2 className="text-base font-semibold">Fix unknown names</h2>
      {unresolved.category.length ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">These categories are missing or not in your catalogue. Map each to an existing category.</p>
          <ul className="space-y-2">
            {unresolved.category.map((c) => (
              <Item
                key={`${c.category}\u0000${c.subcategory}`}
                batchId={batchId}
                kind="category"
                label={c.category ? (c.subcategory ? `${c.category} / ${c.subcategory}` : c.category) : "No category given"}
                rows={c.rows}
                from={c.category}
                fromSub={c.subcategory}
                options={categories}
                map={map}
              />
            ))}
          </ul>
        </div>
      ) : null}
      {unresolved.supplier.length ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">These suppliers are not in your supplier list. Map to an existing supplier or create a new one.</p>
          <ul className="space-y-2">
            {unresolved.supplier.map((s) => (
              <Item key={s.name} batchId={batchId} kind="supplier" label={s.name} rows={s.rows} from={s.name} options={[{ value: "create", label: "Create new supplier" }, ...suppliers]} map={map} />
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
