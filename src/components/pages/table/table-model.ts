/**
 * Reading a table node: header row and column, merged cells, the column specs
 * kept on the first row, and where the caret is. Pure ProseMirror, so it runs
 * on the server too (nothing here touches the DOM or React).
 */
import type { Node as ProseMirrorNode, ResolvedPos } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { TableMap } from "@tiptap/pm/tables";

import {
  COLUMN_OPTIONS_ATTR,
  COLUMN_TYPE_ATTR,
  type TableColumnSpec,
  columnSpec,
} from "@/lib/pages/table-columns";

/** Marks a transaction that writes the column types itself. */
export const TYPES_META = "needtColumnTypes";

/** The two cell attributes, as they are stored (null when the column is text). */
export interface ColumnAttrs {
  colType: unknown;
  colOptions: unknown;
}

export const EMPTY_COLUMN_ATTRS: ColumnAttrs = {
  colType: null,
  colOptions: null,
};

export const isTable = (node: ProseMirrorNode | null | undefined) =>
  node?.type.spec.tableRole === "table";

export const isCell = (node: ProseMirrorNode) =>
  node.type.spec.tableRole === "cell" ||
  node.type.spec.tableRole === "header_cell";

const isHeaderCell = (node: ProseMirrorNode | null | undefined) =>
  node?.type.spec.tableRole === "header_cell";

/** Every cell of the first row is a header cell. */
export function isHeaderRow(table: ProseMirrorNode): boolean {
  const row = table.firstChild;
  if (!row || row.childCount === 0) return false;
  for (let i = 0; i < row.childCount; i += 1) {
    if (!isHeaderCell(row.child(i))) return false;
  }
  return true;
}

/** Every body row starts with a header cell. */
export function isHeaderColumn(table: ProseMirrorNode): boolean {
  const from = isHeaderRow(table) ? 1 : 0;
  if (table.childCount <= from) return false;
  const map = TableMap.get(table);
  for (let row = from; row < map.height; row += 1) {
    if (!isHeaderCell(table.nodeAt(map.map[row * map.width]))) return false;
  }
  return true;
}

export function hasMergedCells(table: ProseMirrorNode): boolean {
  let merged = false;
  table.forEach((row) =>
    row.forEach((cell) => {
      if (cell.attrs.colspan > 1 || cell.attrs.rowspan > 1) merged = true;
    })
  );
  return merged;
}

/** The type attributes of each column, read from the first row. */
export function columnAttrs(table: ProseMirrorNode): ColumnAttrs[] {
  const map = TableMap.get(table);
  return Array.from({ length: map.width }, (_, column) => {
    const cell = table.nodeAt(map.map[column]);
    return {
      colType: cell?.attrs[COLUMN_TYPE_ATTR] ?? null,
      colOptions: cell?.attrs[COLUMN_OPTIONS_ATTR] ?? null,
    };
  });
}

export function columnSpecs(table: ProseMirrorNode): TableColumnSpec[] {
  return columnAttrs(table).map((attrs) =>
    columnSpec(attrs as unknown as Record<string, unknown>)
  );
}

const sameAttrs = (cell: ProseMirrorNode, attrs: ColumnAttrs) =>
  (cell.attrs.colType ?? null) === (attrs.colType ?? null) &&
  JSON.stringify(cell.attrs.colOptions ?? null) ===
    JSON.stringify(attrs.colOptions ?? null);

/**
 * Put the column types on the first row of the table at `tablePos` and take
 * them off every other row. True when something changed.
 */
export function writeColumnAttrs(
  tr: Transaction,
  tablePos: number,
  columns: readonly ColumnAttrs[]
): boolean {
  const table = tr.doc.nodeAt(tablePos);
  if (!table || !isTable(table)) return false;
  const map = TableMap.get(table);
  const firstRow = new Map<number, ColumnAttrs>();
  for (let column = 0; column < map.width; column += 1) {
    const offset = map.map[column];
    if (!firstRow.has(offset)) {
      firstRow.set(offset, columns[column] ?? EMPTY_COLUMN_ATTRS);
    }
  }
  let changed = false;
  table.descendants((cell, offset) => {
    if (cell.type.spec.tableRole === "row") return true;
    if (!isCell(cell)) return false;
    const wanted = firstRow.get(offset) ?? EMPTY_COLUMN_ATTRS;
    if (!sameAttrs(cell, wanted)) {
      tr.setNodeMarkup(tablePos + 1 + offset, undefined, {
        ...cell.attrs,
        colType: wanted.colType ?? null,
        colOptions: wanted.colOptions ?? null,
      });
      changed = true;
    }
    return false;
  });
  return changed;
}

/** The table and cell around a position, the innermost ones. */
export interface CellContext {
  table: ProseMirrorNode;
  tablePos: number;
  cell: ProseMirrorNode;
  cellPos: number;
  row: number;
  column: number;
}

export function cellContext($pos: ResolvedPos): CellContext | null {
  for (let depth = $pos.depth; depth > 1; depth -= 1) {
    const node = $pos.node(depth);
    if (!isCell(node)) continue;
    const table = $pos.node(depth - 2);
    if (!isTable(table)) return null;
    const tablePos = $pos.before(depth - 2);
    const cellPos = $pos.before(depth);
    const rect = TableMap.get(table).findCell(cellPos - tablePos - 1);
    return {
      table,
      tablePos,
      cell: node,
      cellPos,
      row: rect.top,
      column: rect.left,
    };
  }
  return null;
}

/** The context of the cell at (row, column) of the table at `tablePos`. */
export function cellAt(
  doc: ProseMirrorNode,
  tablePos: number,
  row: number,
  column: number
): CellContext | null {
  const table = doc.nodeAt(tablePos);
  if (!table || !isTable(table)) return null;
  const map = TableMap.get(table);
  if (row < 0 || row >= map.height || column < 0 || column >= map.width) {
    return null;
  }
  const offset = map.map[row * map.width + column];
  const cell = table.nodeAt(offset);
  if (!cell) return null;
  return { table, tablePos, cell, cellPos: tablePos + 1 + offset, row, column };
}

/**
 * A cell's value when it is one paragraph of plain text (what a typed column
 * draws), else null. Line breaks, images, lists and so on are left as they are.
 */
export function plainCellText(cell: ProseMirrorNode): string | null {
  if (cell.childCount !== 1) return null;
  const paragraph = cell.firstChild!;
  if (paragraph.type.name !== "paragraph") return null;
  let plain = true;
  paragraph.forEach((child) => {
    if (!child.isText) plain = false;
  });
  return plain ? paragraph.textContent : null;
}
