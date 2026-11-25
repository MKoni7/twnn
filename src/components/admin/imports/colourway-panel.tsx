"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/contracts/results";
import { parseRowList } from "@/lib/product-naming";
import { ResultMessage } from "../action-form";

type Act<T> = (input: unknown) => Promise<ActionResult<T>>;

const field = "rounded-lg border border-input bg-background px-2 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/** Groups rows (one album each) into one product whose colours are those rows (D-D38). */
export function ColourwayPanel({ batchId, group }: { batchId: string; group: Act<{ rows: number }> }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [name, setName] = useState("");
  const [rowsText, setRowsText] = useState("");
  const [result, setResult] = useState<ActionResult<{ rows: number }> | null>(null);
  const rows = rowsText.trim() ? parseRowList(rowsText) : [];
  const canApply = name.trim().length >= 2 && rows !== null && !pending;

  function apply() {
    if (!rows) return;
    start(async () => {
      const res = await group({ batchId, name: name.trim(), rowNumbers: rows });
      setResult(res);
      router.refresh();
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-56 flex-1 flex-col gap-1">
          <span className="text-xs font-medium">Product name customers see</span>
          <input className={field} value={name} maxLength={120} placeholder="e.g. Low-Top Sneaker" onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="flex w-40 flex-col gap-1">
          <span className="text-xs font-medium">Rows (blank = all)</span>
          <input className={field} value={rowsText} placeholder="e.g. 3-20" onChange={(e) => setRowsText(e.target.value)} />
        </label>
        <Button type="button" size="sm" disabled={!canApply} onClick={apply}>
          {pending ? "Grouping…" : "Make one product"}
        </Button>
      </div>
      {rows === null ? <p className="text-xs text-destructive">Use row numbers like 3, 5, 8-12.</p> : null}
      <p className="text-xs text-muted-foreground">
        Each row becomes one colour of the product, with its own price, photos and supplier link. Then click Suggest names and sizes: the AI names each colour
        (&quot;Black / Red&quot;) and picks its cover photo.
      </p>
      <ResultMessage result={result} success={result?.ok ? `${result.data.rows} rows are now colours of one product.` : undefined} />
    </div>
  );
}
