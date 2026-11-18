"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/contracts/results";
import { composeName, DETAILS, FITS, ITEM_TYPES, parseRowList, SIZE_PRESETS } from "@/lib/product-naming";
import { ResultMessage } from "../action-form";

type Act<T> = (input: unknown) => Promise<ActionResult<T>>;
type SuggestSummary = { suggested: number; failed: number; completed: number; remaining: number; done: boolean };

const field = "rounded-lg border border-input bg-background px-2 py-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/** AI suggestions (D-D35) plus a manual quick-fill that builds names on the same scheme and applies size presets. */
export function NamesSizesPanel({
  batchId,
  aiEnabled,
  suggest,
  quickFill,
}: {
  batchId: string;
  aiEnabled: boolean;
  suggest: Act<SuggestSummary>;
  quickFill: Act<{ rows: number }>;
}) {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ suggested: number; failed: number; completed: number; remaining: number } | null>(null);
  const [aiError, setAiError] = useState<ActionResult<unknown> | null>(null);

  async function runAi() {
    setRunning(true);
    setAiError(null);
    const total = { suggested: 0, failed: 0, completed: 0, remaining: 0 };
    let misses = 0;
    try {
      for (let i = 0; i < 200; i++) {
        // A call that dies on the way (timeout, dropped connection) is retried once; nothing is half-written.
        const res = await suggest({ batchId }).catch(() => null);
        if (!res) {
          if (++misses <= 1) continue;
          setAiError({ ok: false, error: { code: "INTERNAL", message: "The AI request did not finish. Click the button again to continue where it stopped." } });
          break;
        }
        misses = 0;
        if (!res.ok) {
          setAiError(res);
          break;
        }
        total.suggested += res.data.suggested;
        total.failed += res.data.failed;
        total.completed += res.data.completed;
        total.remaining = res.data.remaining;
        setProgress({ ...total });
        router.refresh();
        if (res.data.done) break;
      }
    } finally {
      setRunning(false);
    }
  }

  const [pending, start] = useTransition();
  const [rowsText, setRowsText] = useState("");
  const [fit, setFit] = useState("");
  const [detail, setDetail] = useState("");
  const [type, setType] = useState("");
  const [preset, setPreset] = useState("");
  const [overwrite, setOverwrite] = useState(false);
  const [fillResult, setFillResult] = useState<ActionResult<{ rows: number }> | null>(null);
  const rows = rowsText.trim() ? parseRowList(rowsText) : null;
  const name = composeName({ fit, detail, type });
  const canApply = rows !== null && (name !== "" || preset !== "") && !pending;

  function apply() {
    if (!rows) return;
    start(async () => {
      const res = await quickFill({ batchId, rowNumbers: rows, fit, detail, type, sizePreset: preset, overwriteSizes: overwrite });
      setFillResult(res);
      router.refresh();
    });
  }

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Suggest with AI</h3>
        {aiEnabled ? (
          <>
            <p className="text-sm text-muted-foreground">
              Looks at each row&apos;s uploaded photos and suggests a name, category, sizes (from a size chart, when there is one) and colours, plus a typical weight for that kind of item. Only fills empty fields and
              skips rows it already did. About US$0.001 per row. Check every row before publishing.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" size="sm" onClick={runAi} disabled={running}>
                {running ? "Suggesting…" : "Suggest names and sizes"}
              </Button>
              {progress ? (
                <span className="text-sm" role="status">
                  {progress.suggested} suggested{progress.failed ? `, ${progress.failed} failed` : ""}
                  {progress.completed ? `, ${progress.completed} given a weight or category` : ""}
                  {running && progress.remaining ? `, ${progress.remaining} to go` : running ? "" : ". Done."}
                </span>
              ) : null}
            </div>
            <ResultMessage result={aiError} />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">AI suggestions are off. Set ANTHROPIC_API_KEY in the environment to turn them on.</p>
        )}
      </div>

      <div className="space-y-3">
        <h3 className="text-sm font-semibold">Quick-fill</h3>
        <p className="text-sm text-muted-foreground">Build a name from the parts below and/or set sizes, then apply it to the row numbers you list.</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium">Rows</span>
            <input value={rowsText} onChange={(e) => setRowsText(e.target.value)} placeholder="e.g. 2-10, 14" className={field} aria-invalid={rowsText.trim() !== "" && rows === null} />
            {rowsText.trim() !== "" && rows === null ? <span className="text-xs text-destructive">Use row numbers and ranges, like 2-10, 14.</span> : null}
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium">Fit</span>
            <select value={fit} onChange={(e) => setFit(e.target.value)} className={field}>
              <option value="">None</option>
              {FITS.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium">Detail</span>
            <select value={detail} onChange={(e) => setDetail(e.target.value)} className={field}>
              <option value="">None</option>
              {DETAILS.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium">Item type</span>
            <select value={type} onChange={(e) => setType(e.target.value)} className={field}>
              <option value="">Keep current names</option>
              {ITEM_TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium">Sizes</span>
            <select value={preset} onChange={(e) => setPreset(e.target.value)} className={field}>
              <option value="">Keep current sizes</option>
              {SIZE_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} disabled={!preset} /> Replace sizes already set
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" size="sm" onClick={apply} disabled={!canApply}>
            {pending ? "Applying…" : rows ? `Apply to ${rows.length} row${rows.length === 1 ? "" : "s"}` : "Apply"}
          </Button>
          {name ? (
            <span className="text-sm">
              Name: <span className="font-medium">{name}</span>
            </span>
          ) : (fit || detail) && !type ? (
            <span className="text-sm text-muted-foreground">Pick an item type to build a name.</span>
          ) : null}
        </div>
        <ResultMessage result={fillResult} success={fillResult?.ok ? `Updated ${fillResult.data.rows} row${fillResult.data.rows === 1 ? "" : "s"}.` : undefined} />
      </div>
    </div>
  );
}
