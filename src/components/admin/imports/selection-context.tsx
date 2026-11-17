"use client";

import { createContext, useContext, useOptimistic, type ReactNode } from "react";

// Instant (optimistic) row selection on the import review screen, shared by the row checkboxes and the publish
// panel's count. Each change is applied at once and the server call runs in a transition; when that transition
// ends (after router.refresh) the state falls back to what the server says, so a refused change undoes itself.

type State = { all: boolean | null; rows: Record<string, { now: boolean; was: boolean }> };
type Action = { kind: "all"; selected: boolean } | { kind: "row"; id: string; now: boolean; was: boolean };

const EMPTY: State = { all: null, rows: {} };

function reduce(s: State, a: Action): State {
  if (a.kind === "all") return { all: a.selected, rows: {} };
  return { ...s, rows: { ...s.rows, [a.id]: { now: a.now, was: s.rows[a.id]?.was ?? a.was } } };
}

type Ctx = {
  /** What a row's checkbox shows: a pending change, else a pending select-all/clear, else the server value. */
  shown: (id: string, serverSelected: boolean, selectable: boolean) => boolean;
  /** The selected-row count to show, given the server's count and how many rows can be selected. */
  count: (serverCount: number, selectable: number) => number;
  /** Must be called inside a transition. */
  pick: (a: Action) => void;
};

const SelectionCtx = createContext<Ctx | null>(null);

export function SelectionProvider({ children }: { children: ReactNode }) {
  const [state, pick] = useOptimistic<State, Action>(EMPTY, reduce);
  const shown: Ctx["shown"] = (id, serverSelected, selectable) => {
    const r = state.rows[id];
    if (r) return r.now;
    return state.all !== null && selectable ? state.all : serverSelected;
  };
  const count: Ctx["count"] = (serverCount, selectable) => {
    const base = state.all === null ? serverCount : state.all ? selectable : 0;
    const delta = Object.values(state.rows).reduce((n, r) => n + (r.now ? 1 : 0) - (r.was ? 1 : 0), 0);
    return Math.min(selectable, Math.max(0, base + delta));
  };
  return <SelectionCtx.Provider value={{ shown, count, pick }}>{children}</SelectionCtx.Provider>;
}

/** Falls back to plain server values when used outside the provider. */
export function useSelection(): Ctx {
  return (
    useContext(SelectionCtx) ?? {
      shown: (_id, serverSelected) => serverSelected,
      count: (serverCount) => serverCount,
      pick: () => {},
    }
  );
}
