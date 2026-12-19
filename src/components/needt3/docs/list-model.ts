/**
 * The Docs grid's quick functions that are not the sort: which documents are
 * shown (filter), whether pinned ones lead, the person's own order (Manual),
 * multi-select ranges and the grid's keyboard. Pure, so it is tested without
 * a DOM; the screen owns the state and the writes.
 */
import type { V3Doc } from "@/lib/needt3/map";

export type DocFilter = "all" | "pinned" | "ai";

export const DOC_FILTERS: [DocFilter, string][] = [
  ["all", "All documents"],
  ["pinned", "Pinned"],
  ["ai", "Written by AI"],
];

type Filterable = Pick<V3Doc, "isFavorite" | "byAi">;

export function filterDocs<T extends Filterable>(
  list: readonly T[],
  filter: DocFilter
): T[] {
  if (filter === "pinned") return list.filter((d) => d.isFavorite);
  if (filter === "ai") return list.filter((d) => d.byAi);
  return [...list];
}

/** Pinned documents first, each part in the order it came in. */
export function pinnedFirst<T extends Pick<V3Doc, "isFavorite">>(
  list: readonly T[]
): T[] {
  return [
    ...list.filter((d) => d.isFavorite),
    ...list.filter((d) => !d.isFavorite),
  ];
}

export interface DocListPrefs {
  filter: DocFilter;
  pinnedTop: boolean;
}

export const DEFAULT_LIST_PREFS: DocListPrefs = {
  filter: "all",
  pinnedTop: false,
};

export const LIST_PREFS_KEY = "needt.docsList";

/** Stored prefs, or the defaults for anything missing or malformed. */
export function parseListPrefs(raw: string | null | undefined): DocListPrefs {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<DocListPrefs>) : null;
    if (!v || typeof v !== "object") return DEFAULT_LIST_PREFS;
    return {
      filter: DOC_FILTERS.some(([k]) => k === v.filter)
        ? (v.filter as DocFilter)
        : DEFAULT_LIST_PREFS.filter,
      pinnedTop:
        typeof v.pinnedTop === "boolean"
          ? v.pinnedTop
          : DEFAULT_LIST_PREFS.pinnedTop,
    };
  } catch {
    return DEFAULT_LIST_PREFS;
  }
}

/** One step of the person's own order. */
const STEP = 1024;

/**
 * The positions to write when `id` moves to `toIndex` of `list` (the list as
 * shown, in Manual order). One write when the new neighbours leave room
 * between them; otherwise the whole list is renumbered in steps, so equal
 * positions (every page is born at 0) never trap a move. Unchanged ids are
 * left out; an impossible move returns {}.
 */
export function reorderPositions(
  list: readonly { id: string; position?: number }[],
  id: string,
  toIndex: number
): Record<string, number> {
  const from = list.findIndex((d) => d.id === id);
  if (from < 0) return {};
  const to = Math.max(0, Math.min(Math.trunc(toIndex), list.length - 1));
  if (to === from) return {};
  const rest = list.filter((d) => d.id !== id);
  const order = [...rest.slice(0, to), list[from], ...rest.slice(to)];
  const pos = (d: { position?: number } | undefined) => d?.position ?? 0;
  const before = order[to - 1];
  const after = order[to + 1];
  const lo = before ? pos(before) : after ? pos(after) - 2 * STEP : 0;
  const hi = after ? pos(after) : lo + 2 * STEP;
  const mid = (lo + hi) / 2;
  if (lo < mid && mid < hi && Number.isFinite(mid)) {
    return { [id]: mid };
  }
  const out: Record<string, number> = {};
  order.forEach((d, i) => {
    const next = (i + 1) * STEP;
    if (pos(d) !== next || d.id === id) out[d.id] = next;
  });
  return out;
}

/**
 * The selection after a click on `id`: a plain click in select mode toggles
 * it; Shift adds the range from the last clicked document (the anchor);
 * ⌘/Ctrl toggles. `ids` is the shown order.
 */
export function clickSelection(
  current: ReadonlySet<string>,
  ids: readonly string[],
  id: string,
  anchor: string | null,
  shift: boolean
): Set<string> {
  const next = new Set(current);
  if (shift && anchor && ids.includes(anchor)) {
    const a = ids.indexOf(anchor);
    const b = ids.indexOf(id);
    const [lo, hi] = a < b ? [a, b] : [b, a];
    for (let i = lo; i <= hi; i++) next.add(ids[i]);
    return next;
  }
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** What a key on a focused document asks for. */
export type GridKeyAction =
  | { kind: "move"; to: number }
  | { kind: "reorder"; to: number }
  | { kind: "open"; newTab: boolean }
  | { kind: "rename" }
  | { kind: "pin" }
  | { kind: "duplicate" }
  | { kind: "trash" }
  | { kind: "copy-link" }
  | { kind: "toggle-select" }
  | { kind: "select-all" }
  | { kind: "clear" }
  | { kind: "new" };

export interface GridKey {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}

/**
 * The grid's shortcuts, decided once: arrows move between documents (Up and
 * Down by a row of `cols`), Alt+arrows move the document itself in Manual
 * order, Enter opens (⌘Enter in a new tab), F2 renames, P pins, ⌘D
 * duplicates, Delete or ⌘⌫ sends to Trash, ⌘C copies the link, X or Space
 * selects, ⌘A selects all, Escape clears, N makes a new doc. `null` is a key
 * the grid leaves alone.
 */
export function gridKeyAction(
  e: GridKey,
  index: number,
  count: number,
  cols: number,
  manual: boolean
): GridKeyAction | null {
  const mod = Boolean(e.metaKey || e.ctrlKey);
  const step: Record<string, number> = {
    ArrowLeft: -1,
    ArrowRight: 1,
    ArrowUp: -Math.max(1, cols),
    ArrowDown: Math.max(1, cols),
  };
  if (e.key in step && !mod && !e.shiftKey) {
    const to = Math.max(0, Math.min(count - 1, index + step[e.key]));
    if (e.altKey)
      return manual && to !== index ? { kind: "reorder", to } : null;
    return to === index ? null : { kind: "move", to };
  }
  if (e.key === "Home" && !mod) return index ? { kind: "move", to: 0 } : null;
  if (e.key === "End" && !mod)
    return index < count - 1 ? { kind: "move", to: count - 1 } : null;
  if (e.altKey || e.shiftKey) return null;
  if (e.key === "Enter") return { kind: "open", newTab: mod };
  if (e.key === "Escape" && !mod) return { kind: "clear" };
  if (e.key === "Delete" || (mod && e.key === "Backspace"))
    return { kind: "trash" };
  const k = e.key.toLowerCase();
  if (mod) {
    if (k === "d") return { kind: "duplicate" };
    if (k === "c") return { kind: "copy-link" };
    if (k === "a") return { kind: "select-all" };
    return null;
  }
  if (e.key === "F2") return { kind: "rename" };
  if (k === "p") return { kind: "pin" };
  if (k === "x" || e.key === " ") return { kind: "toggle-select" };
  if (k === "n") return { kind: "new" };
  return null;
}
