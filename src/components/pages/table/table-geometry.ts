/** Where the rows and columns of a drawn table are, for the handles. */
import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { TableMap } from "@tiptap/pm/tables";

import { isHeaderColumn, isHeaderRow, isTable } from "./table-model";

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface TableGeometry {
  /** The visible frame (it scrolls sideways when the table is wide). */
  frame: Box;
  rows: Box[];
  columns: Box[];
}

export type Axis = "row" | "column";

/** The position of the table a `tbody` draws, or null when it is gone. */
export function tablePosOf(editor: Editor, body: HTMLElement): number | null {
  if (!body.isConnected || editor.isDestroyed) return null;
  let pos: number;
  try {
    pos = editor.view.posAtDOM(body, 0) - 1;
  } catch {
    return null;
  }
  return pos >= 0 && isTable(editor.state.doc.nodeAt(pos)) ? pos : null;
}

/** The `tbody` of the table at `tablePos`. */
export function tableBodyAt(
  editor: Editor,
  tablePos: number
): HTMLElement | null {
  const dom = editor.view.nodeDOM(tablePos);
  return dom instanceof HTMLElement ? dom.querySelector("tbody") : null;
}

/** Boxes are relative to `origin`, the layer the handles are drawn in. */
export function measureTable(
  editor: Editor,
  body: HTMLElement,
  origin: Element
): TableGeometry | null {
  const tablePos = tablePosOf(editor, body);
  if (tablePos === null) return null;
  const table = editor.state.doc.nodeAt(tablePos)!;
  const map = TableMap.get(table);
  const base = origin.getBoundingClientRect();
  const box = (rect: DOMRect): Box => ({
    left: rect.left - base.left,
    top: rect.top - base.top,
    width: rect.width,
    height: rect.height,
  });
  const frame = body.closest(".tableWrapper") ?? body.parentElement!;
  const rows = Array.from(body.children, (row) =>
    box(row.getBoundingClientRect())
  );
  const columns = Array.from({ length: map.width }, (_, column) => {
    // A cell one column wide says where the column is; a merged one is shared.
    for (let row = 0; row < map.height; row += 1) {
      const offset = map.map[row * map.width + column];
      if (table.nodeAt(offset)?.attrs.colspan !== 1) continue;
      const cell = editor.view.nodeDOM(tablePos + 1 + offset);
      if (cell instanceof HTMLElement) return box(cell.getBoundingClientRect());
    }
    const all = box(body.getBoundingClientRect());
    const width = all.width / map.width;
    return { ...all, left: all.left + width * column, width };
  });
  return { frame: box(frame.getBoundingClientRect()), rows, columns };
}

/** The row or column under a coordinate, clamped to the table. */
export function indexAt(boxes: readonly Box[], axis: Axis, value: number) {
  for (let i = 0; i < boxes.length; i += 1) {
    const end =
      axis === "row"
        ? boxes[i].top + boxes[i].height
        : boxes[i].left + boxes[i].width;
    if (value < end) return i;
  }
  return boxes.length - 1;
}

/**
 * Where a dragged row or column would land, and where to draw the line that
 * says so. Null when dropping there would change nothing.
 */
export function dropTarget(
  boxes: readonly Box[],
  axis: Axis,
  from: number,
  value: number,
  first: number
): { to: number; line: number } | null {
  const start = (box: Box) => (axis === "row" ? box.top : box.left);
  const size = (box: Box) => (axis === "row" ? box.height : box.width);
  const gap = boxes.filter((box) => start(box) + size(box) / 2 < value).length;
  const to = Math.max(gap > from ? gap - 1 : gap, first);
  if (to === from || to >= boxes.length) return null;
  const box = boxes[to];
  return { to, line: to > from ? start(box) + size(box) : start(box) };
}

/** What a row or column holds, to find it again after someone else's edit. */
export function fingerprint(
  table: ProseMirrorNode,
  axis: Axis,
  index: number
): string {
  if (axis === "row") return JSON.stringify(table.maybeChild(index)?.toJSON());
  const map = TableMap.get(table);
  if (index >= map.width) return "";
  return JSON.stringify(
    Array.from({ length: map.height }, (_, row) =>
      table.nodeAt(map.map[row * map.width + index])?.toJSON()
    )
  );
}

/** `index` again in a table that may have changed, or -1 when it is gone. */
export function refind(
  table: ProseMirrorNode,
  axis: Axis,
  index: number,
  print: string
): number {
  if (fingerprint(table, axis, index) === print) return index;
  const count = axis === "row" ? table.childCount : TableMap.get(table).width;
  for (let i = 0; i < count; i += 1) {
    if (fingerprint(table, axis, i) === print) return i;
  }
  return -1;
}

export const firstMovable = (table: ProseMirrorNode, axis: Axis) =>
  (axis === "row" ? isHeaderRow(table) : isHeaderColumn(table)) ? 1 : 0;
