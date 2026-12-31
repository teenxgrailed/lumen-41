/**
 * Where the text formatting bar goes for selected cells. In its usual place,
 * over the selection, it hides the column names while the top rows are
 * selected; then it stands above the table, in line with the table's own bar.
 */
import type { Editor } from "@tiptap/core";
import { CellSelection } from "@tiptap/pm/tables";

import { tableElement } from "@/components/pages/page-table";
import { scrollParentOf } from "@/components/pages/phone-bar/bar-logic";

type Box = Pick<DOMRect, "left" | "top" | "right" | "bottom">;

/** The usual distance to the selection. */
const GAP = 10;
/** The table bar's distance to the table (PageTableBar). */
const TABLE_GAP = 8;

export interface BarPlace {
  selection: Box;
  /** The bar where it would stand without any distance. */
  bar: { left: number; width: number; height: number };
  /** The row with the column names, as wide as the table shows. */
  header: Box;
  /** The table's own bar, which ends at the table's right edge. */
  tableBar: { width: number; height: number };
  /** The top of what can be seen. */
  viewTop: number;
}

/** The distances up and to the right from `bar`, over the selection. */
export function barOffset(place: BarPlace) {
  const { selection, bar, header, tableBar, viewTop } = place;
  if (selection.top - GAP - bar.height >= header.bottom) return GAP;
  let top = header.top - TABLE_GAP - bar.height;
  // No room beside the table's bar: one row higher.
  if (bar.width + TABLE_GAP + tableBar.width > header.right - header.left) {
    top -= tableBar.height + TABLE_GAP;
  }
  // Nothing to see up there: under the selection.
  if (top < viewTop) {
    return -(selection.bottom - selection.top + bar.height + GAP);
  }
  return {
    mainAxis: selection.top - bar.height - top,
    crossAxis: header.left - bar.left,
  };
}

interface FloatingState {
  x: number;
  placement: string;
  rects: {
    reference: { x: number };
    floating: { width: number; height: number };
  };
  elements: { reference: { getBoundingClientRect(): Box } };
}

/** The `offset` option of the formatting bar's BubbleMenu. */
export function formatBarOffset(editor: Editor) {
  return ({ x, placement, rects, elements }: FloatingState) => {
    const { selection } = editor.state;
    if (!(selection instanceof CellSelection) || placement !== "top") {
      return GAP;
    }
    const table = tableElement(editor);
    const header = table?.querySelector("tr:first-child > th")?.parentElement;
    if (!table || !header) return GAP;
    const cells = elements.reference.getBoundingClientRect();
    const { left, right } = table.getBoundingClientRect();
    const { top, bottom } = header.getBoundingClientRect();
    const tableBar = document.querySelector<HTMLElement>(".needt-table-bar");
    const scroller = scrollParentOf(editor.view.dom);
    return barOffset({
      selection: cells,
      bar: {
        left: cells.left + x - rects.reference.x,
        width: rects.floating.width,
        height: rects.floating.height,
      },
      header: { left, right, top, bottom },
      tableBar: {
        width: tableBar?.offsetWidth ?? 0,
        height: tableBar?.offsetHeight ?? 0,
      },
      viewTop: scroller?.getBoundingClientRect().top ?? 0,
    });
  };
}
