"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { type ActionResult, fail } from "@/contracts/results";
import { ResultMessage } from "../action-form";
import { CheckField, SelectField } from "../fields";
import { useSelection } from "./selection-context";

type Summary = { created: number; updated: number; draftedInstead: number; skipped: number; failed: number; remaining: number; done: boolean };
type Act<T> = (input: unknown) => Promise<ActionResult<T>>;

/** Select all / clear, publish options and the chunked publish loop (<= 50 rows per call) with progress. */
/** Longest wait for one publish call (up to 50 rows); after it the panel stops waiting instead of showing "Publishing…" forever. */
const CALL_TIMEOUT_MS = 150_000;
const TIMED_OUT = Symbol("timed out");
const timeout = (ms: number) => new Promise<typeof TIMED_OUT>((resolve) => setTimeout(() => resolve(TIMED_OUT), ms));

export function PublishPanel({
  batchId,
  selected,
  selectable,
  open,
  selectAll,
  publish,
}: {
  batchId: string;
  selected: number;
  selectable: number;
  open: boolean;
  selectAll: Act<{ changed: number }>;
  publish: Act<Summary>;
}) {
  const router = useRouter();
  const [, start] = useTransition();
  const selection = useSelection();
  const shownSelected = selection.count(selected, selectable);
  const [result, setResultState] = useState<ActionResult<unknown> | null>(null);
  const resultRef = useRef<ActionResult<unknown> | null>(null);
  const setResult = (r: ActionResult<unknown> | null) => {
    resultRef.current = r;
    setResultState(r);
  };
  const [running, setRunning] = useState(false);
  const [total, setTotal] = useState(0);
  const [totals, setTotals] = useState<Summary | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const stop = useRef(false);
  const savedKey = `twnn-publish-${batchId}`;

  // The summary of a publish that just finished, carried across the reload below.
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(savedKey);
      if (!raw) return;
      sessionStorage.removeItem(savedKey);
      const saved = JSON.parse(raw) as { totals: Summary; result: ActionResult<unknown> | null };
      // Browser-only storage, so it can only be read after hydration.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setTotals(saved.totals);
      setRemaining(saved.totals.remaining);
      setResult(saved.result);
    } catch {
      // Storage blocked or bad data: the table still shows what was published.
    }
  }, [savedKey]);

  function setAll(value: boolean) {
    start(async () => {
      selection.pick({ kind: "all", selected: value });
      const res = await selectAll({ batchId, selected: value });
      setResult(res.ok ? null : res);
      router.refresh();
    });
  }

  async function onPublish(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const status = data.get("status") === "active" ? "active" : "draft";
    const updateExisting = data.get("updateExisting") === "on";
    stop.current = false;
    setRunning(true);
    setResult(null);
    setTotal(shownSelected);
    const acc: Summary = { created: 0, updated: 0, draftedInstead: 0, skipped: 0, failed: 0, remaining: shownSelected, done: false };
    setTotals({ ...acc });
    let guard = 0;
    try {
      while (!stop.current && guard++ < 400) {
        const res = await Promise.race([publish({ batchId, limit: 50, status, updateExisting }), timeout(CALL_TIMEOUT_MS)]);
        if (res === TIMED_OUT) {
          // Not retried: the slow call may still be running on the server. The table is refreshed below.
          setResult(fail("UNAVAILABLE", "Publishing is taking longer than expected. The table now shows what was published; publish again to continue."));
          break;
        }
        if (!res.ok) {
          setResult(res);
          break;
        }
        const s = res.data;
        acc.created += s.created;
        acc.updated += s.updated;
        acc.draftedInstead += s.draftedInstead;
        acc.skipped += s.skipped;
        acc.failed += s.failed;
        acc.remaining = s.remaining;
        acc.done = s.done;
        setTotals({ ...acc });
        setRemaining(s.remaining);
        if (s.done) break;
      }
    } catch {
      // The request itself failed (network, or the server timed out). Rows already published stay published.
      setResult(fail("UNAVAILABLE", "The server did not answer. Nothing was lost: reload the page and publish again to continue."));
    } finally {
      setRunning(false);
      const touched = acc.created + acc.updated + acc.draftedInstead + acc.skipped + acc.failed;
      if (touched > 0) {
        // A full reload, not router.refresh(): a refresh that fails is silent and left rows showing "valid" after
        // they were published (2026-11-26). A failed reload shows the admin error screen, which retries.
        try {
          sessionStorage.setItem(savedKey, JSON.stringify({ totals: acc, result: resultRef.current }));
        } catch {
          // The summary is lost; the table still shows the published rows.
        }
        window.location.reload();
      } else {
        router.refresh();
      }
    }
  }

  if (!open) return <p className="text-sm text-muted-foreground">This import is finished.</p>;

  const processed = total > 0 && remaining !== null ? Math.max(0, total - remaining) : 0;
  return (
    <div className="space-y-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">Publish</h2>
        <span className="text-sm text-muted-foreground">
          {shownSelected} of {selectable} valid or warning rows selected
        </span>
        <Button type="button" size="sm" variant="outline" disabled={running} onClick={() => setAll(true)}>
          Select all valid
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={running} onClick={() => setAll(false)}>
          Clear selection
        </Button>
      </div>
      <form onSubmit={onPublish} className="flex flex-wrap items-end gap-4">
        <SelectField
          label="Publish as"
          name="status"
          defaultValue="draft"
          options={[
            { value: "draft", label: "Draft (review before going live)" },
            { value: "active", label: "Active, if publish rules pass" },
          ]}
          hint="Products that fail a rule (image, weight, brand attestation) are saved as draft with the reason."
        />
        <CheckField label="Update existing products" name="updateExisting" hint="Rows whose URL slug matches a product update it; otherwise they are skipped." />
        <Button type="submit" size="sm" disabled={running || shownSelected === 0}>
          {running ? "Publishing…" : `Publish ${shownSelected} selected`}
        </Button>
        {running ? (
          <Button type="button" size="sm" variant="outline" onClick={() => (stop.current = true)}>
            Pause after this chunk
          </Button>
        ) : null}
      </form>
      {totals ? (
        <div role="status" className="space-y-1 text-sm">
          {running || !totals.done ? (
            <progress className="h-2 w-full" max={total || 1} value={processed} aria-label="Publish progress" />
          ) : null}
          <p>
            {totals.created} created, {totals.updated} updated
            {totals.draftedInstead ? `, ${totals.draftedInstead} saved as draft instead of active` : ""}
            {totals.skipped ? `, ${totals.skipped} skipped` : ""}
            {totals.failed ? `, ${totals.failed} failed` : ""}. {totals.remaining} remaining.
            {totals.done ? " Done." : ""}
          </p>
        </div>
      ) : null}
      <ResultMessage result={result} />
    </div>
  );
}
