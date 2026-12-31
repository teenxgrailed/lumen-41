/**
 * Writing a block of values into a table: what a paste, the fill handle and
 * fill down all come to. Only the cells that change are written, each on its
 * own, so what somebody else types into another cell survives; growing the
 * table goes out apart from the values, and all of it is one undo step.
 */
import type { Editor } from "@tiptap/core";
import {
  Fragment,
  type Node as ProseMirrorNode,
  type Schema,
} from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { CellSelection, TableMap } from "@tiptap/pm/tables";

import {
  TABLE_MAX_OPTIONS,
  TABLE_MAX_OPTION_LENGTH,
  type TableColumnOption,
  type TableColumnSpec,
  matchOption,
  optionColor,
} from "@/lib/pages/table-columns";
import {
  TABLE_MAX_CELL_LENGTH,
  TABLE_MAX_COLUMNS,
  TABLE_MAX_ROWS,
} from "@/lib/pages/table-data";

import { type SourceCell, convertCell } from "./cell-convert";
import { cellDisplayKey } from "./cell-display";
import { fillLine } from "./fill-series";
import {
  TYPES_META,
  columnSpecs,
  hasMergedCells,
  isHeaderColumn,
  isHeaderRow,
} from "./table-model";
import { childStart, commitStages, tableFor, writeColumn } from "./table-ops";

/** Rows and columns, the right and bottom ones excluded. */
export interface Rect {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export type FillDirection = "down" | "up" | "right" | "left";

export interface Written {
  /** Some of the block was beyond what a table holds. */
  clipped: boolean;
}

/** Text as a cell's content; "\n" becomes a line break. */
export function cellContent(
  schema: Schema,
  text: string,
  link?: string | null
): Fragment {
  const marks =
    link && schema.marks.link ? [schema.marks.link.create({ href: link })] : [];
  const inline: ProseMirrorNode[] = [];
  text.split("\n").forEach((line, index) => {
    if (index && schema.nodes.hardBreak) {
      inline.push(schema.nodes.hardBreak.create());
    }
    if (line) inline.push(schema.text(line, marks));
  });
  return Fragment.from(schema.nodes.paragraph.create(null, inline));
}

export const cellString = (cell: ProseMirrorNode) =>
  cell.textBetween(0, cell.content.size, "\n", "\n");

/** One empty paragraph: nothing anybody put there. */
export const isBlank = (cell: ProseMirrorNode) =>
  cell.childCount === 1 &&
  cell.firstChild!.type.name === "paragraph" &&
  cell.firstChild!.content.size === 0;

/** A table that can be written by row and column: nothing merged or missing. */
export function writable(table: ProseMirrorNode) {
  return !hasMergedCells(table) && !TableMap.get(table).problems;
}

/** Rows and columns added until the table is `rows` by `columns`. */
function grow(
  tr: Transaction,
  tablePos: number,
  rows: number,
  columns: number
) {
  const table = tr.doc.nodeAt(tablePos)!;
  const { tableRow, tableCell, tableHeader } = table.type.schema.nodes;
  const header = isHeaderRow(table);
  const headerColumn = isHeaderColumn(table);
  const width = TableMap.get(table).width;
  if (columns > width) {
    // Bottom up, so the positions of the rows above stay true.
    for (let row = table.childCount - 1; row >= 0; row -= 1) {
      const end =
        childStart(table, tablePos, row) + table.child(row).nodeSize - 1;
      const type = row === 0 && header ? tableHeader : tableCell;
      tr.insert(
        end,
        Array.from({ length: columns - width }, () => type.createAndFill()!)
      );
    }
  }
  if (rows > table.childCount) {
    const row = () =>
      tableRow.create(
        null,
        Array.from(
          { length: columns },
          (_, column) =>
            (column === 0 && headerColumn
              ? tableHeader
              : tableCell
            ).createAndFill()!
        )
      );
    tr.insert(
      tablePos + tr.doc.nodeAt(tablePos)!.nodeSize - 1,
      Array.from({ length: rows - table.childCount }, row)
    );
  }
}

/** Labels a select column lacks, added in the order the values bring them. */
function newLabels(spec: TableColumnSpec, values: string[]) {
  const options: TableColumnOption[] = [...spec.options];
  for (const value of values) {
    const label = value.trim();
    if (
      !label ||
      label.length > TABLE_MAX_OPTION_LENGTH ||
      label.includes("\n") ||
      options.length >= TABLE_MAX_OPTIONS ||
      matchOption({ type: "select", options }, label)
    ) {
      continue;
    }
    options.push({ label, color: optionColor(options.length) });
  }
  return options;
}

/**
 * Write `block` (rows of equal length) with its first cell at (top, left),
 * growing the table up to its limits, and select what was written, or
 * `select`. Null when the table cannot be written: nothing changes.
 */
export function writeBlock(
  editor: Editor,
  tablePos: number,
  top: number,
  left: number,
  block: readonly (readonly SourceCell[])[],
  select?: Rect
): Written | null {
  const table = tableFor(editor, tablePos);
  if (!table || !writable(table) || !block.length) return null;
  const map = TableMap.get(table);
  const header = isHeaderRow(table);
  const wantedRows = top + block.length;
  const wantedColumns = left + block[0].length;
  // A table already past a limit keeps its size.
  const rows = Math.max(
    map.height,
    Math.min(wantedRows, TABLE_MAX_ROWS + (header ? 1 : 0))
  );
  const columns = Math.max(
    map.width,
    Math.min(wantedColumns, TABLE_MAX_COLUMNS)
  );
  const bottom = Math.min(wantedRows, rows);
  const right = Math.min(wantedColumns, columns);
  const clipped = bottom < wantedRows || right < wantedColumns;
  if (bottom <= top || right <= left) return { clipped };

  const specs = columnSpecs(table);
  const labels = new Map<number, TableColumnOption[]>();
  for (let column = left; column < right; column += 1) {
    const spec = specs[column];
    if (spec?.type !== "select") continue;
    const values = block
      .slice(header && top === 0 ? 1 : 0, bottom - top)
      .map((row) => row[column - left].text);
    const options = newLabels(spec, values);
    if (options.length > spec.options.length) labels.set(column, options);
  }

  let cut = false;
  const stages: ((tr: Transaction) => void)[] = [];
  if (rows > map.height || columns > map.width) {
    stages.push((tr) => grow(tr, tablePos, rows, columns));
  }
  stages.push((tr) => {
    const current = tr.doc.nodeAt(tablePos)!;
    const now = TableMap.get(current);
    const { schema } = current.type;
    // Last cell first, so the positions of the others stay true.
    for (let row = bottom - 1; row >= top; row -= 1) {
      for (let column = right - 1; column >= left; column -= 1) {
        const offset = now.map[row * now.width + column];
        const cell = current.nodeAt(offset)!;
        const source = block[row - top][column - left];
        const spec = header && row === 0 ? undefined : specs[column];
        const type = spec?.type ?? "text";
        // A copy into the same kind of column is the cell as it is.
        let content =
          type === "text" || source.type === type ? source.content : undefined;
        if (!content) {
          let value = convertCell(source, type);
          if (spec?.type === "select") {
            const options = labels.get(column) ?? spec.options;
            value =
              matchOption({ type: "select", options }, value)?.label ?? value;
          }
          const link =
            type === "text" && value === source.text ? source.link : null;
          cut ||= value.length > TABLE_MAX_CELL_LENGTH;
          content = cellContent(
            schema,
            value.slice(0, TABLE_MAX_CELL_LENGTH),
            link
          );
        }
        if (content.eq(cell.content)) continue;
        const pos = tablePos + 1 + offset;
        tr.replaceWith(pos + 1, pos + cell.nodeSize - 1, content);
      }
    }
    labels.forEach((options, column) => {
      writeColumn(tr, tablePos, column, "select", options);
    });
    const area = select ?? { top, left, bottom, right };
    const fresh = TableMap.get(tr.doc.nodeAt(tablePos)!);
    const cellAtArea = (row: number, column: number) =>
      tr.doc.resolve(tablePos + 1 + fresh.map[row * fresh.width + column]);
    tr.setSelection(
      new CellSelection(
        cellAtArea(area.top, area.left),
        cellAtArea(
          Math.min(area.bottom, fresh.height) - 1,
          Math.min(area.right, fresh.width) - 1
        )
      )
    )
      .setMeta(cellDisplayKey, { cell: null })
      .scrollIntoView();
  });
  commitStages(
    editor,
    stages.map((stage) => (tr: Transaction) => {
      // The link extension reads every change against every other one for
      // addresses to link: seconds for a large block, and not asked for.
      tr.setMeta(TYPES_META, true).setMeta("preventAutolink", true);
      stage(tr);
    })
  );
  return { clipped: clipped || cut };
}

/** The cells inside `rect`, as a fill reads them. */
export function cellsIn(
  table: ProseMirrorNode,
  { top, left, bottom, right }: Rect
): SourceCell[][] {
  const map = TableMap.get(table);
  const header = isHeaderRow(table);
  const specs = columnSpecs(table);
  return Array.from({ length: bottom - top }, (_, row) =>
    Array.from({ length: right - left }, (_, column) => {
      const cell = table.nodeAt(
        map.map[(top + row) * map.width + left + column]
      )!;
      const type =
        header && top + row === 0
          ? ("text" as const)
          : specs[left + column].type;
      return { text: cellString(cell), content: cell.content, type };
    })
  );
}

/**
 * Carry the cells of `rect` on for `count` rows or columns in one direction,
 * inside the table, and select the whole of it.
 */
export function fillFrom(
  editor: Editor,
  tablePos: number,
  rect: Rect,
  direction: FillDirection,
  count: number
): boolean {
  const table = tableFor(editor, tablePos);
  if (!table || !writable(table)) return false;
  const map = TableMap.get(table);
  const vertical = direction === "down" || direction === "up";
  const back = direction === "up" || direction === "left";
  const room = {
    down: map.height - rect.bottom,
    up: rect.top,
    right: map.width - rect.right,
    left: rect.left,
  }[direction];
  const steps = Math.min(count, room);
  if (steps < 1) return false;
  const source = cellsIn(table, rect);
  /** One line of source cells along the fill. */
  const lines = vertical
    ? source[0].map((_, column) => source.map((row) => row[column]))
    : source;
  const filled = lines.map((line) => {
    const ordered = back ? [...line].reverse() : line;
    const next = fillLine(
      ordered.map((cell) => cell.text),
      steps
    ).map((value) =>
      "from" in value ? ordered[value.from] : { text: value.text }
    );
    // Written first cell first: a fill backwards runs the other way round.
    return back ? next.reverse() : next;
  });
  const block = vertical
    ? Array.from({ length: steps }, (_, i) => filled.map((line) => line[i]))
    : filled;
  const top =
    direction === "down"
      ? rect.bottom
      : direction === "up"
        ? rect.top - steps
        : rect.top;
  const left =
    direction === "right"
      ? rect.right
      : direction === "left"
        ? rect.left - steps
        : rect.left;
  return !!writeBlock(editor, tablePos, top, left, block, {
    top: Math.min(top, rect.top),
    left: Math.min(left, rect.left),
    bottom: Math.max(top + block.length, rect.bottom),
    right: Math.max(left + block[0].length, rect.right),
  });
}

/** The selected cells, when the selection is cells. */
export function selectedRect(editor: Editor) {
  const { selection } = editor.state;
  if (!(selection instanceof CellSelection)) return null;
  const table = selection.$anchorCell.node(-1);
  const start = selection.$anchorCell.start(-1);
  const rect: Rect = TableMap.get(table).rectBetween(
    selection.$anchorCell.pos - start,
    selection.$headCell.pos - start
  );
  return { table, tablePos: start - 1, rect };
}

/**
 * Ctrl or Cmd+D: the top row of the selection over the rows under it, or, for
 * one row, the row above over it. Copies only, never a series.
 */
export function fillDown(editor: Editor): boolean {
  const selected = selectedRect(editor);
  if (!selected) return false;
  const { table, tablePos, rect } = selected;
  if (!writable(table)) return false;
  const first = isHeaderRow(table) ? 1 : 0;
  // The header is never copied into the data, also when it is selected too.
  const start = Math.max(rect.top, first);
  const tall = rect.bottom - start > 1;
  if (!tall && (rect.top !== start || start <= first)) return false;
  const from = tall ? start : start - 1;
  const [row] = cellsIn(table, { ...rect, top: from, bottom: from + 1 });
  const top = from + 1;
  const block = Array.from({ length: rect.bottom - top }, () => row);
  return !!writeBlock(editor, tablePos, top, rect.left, block, rect);
}

/**
 * A double click on the fill handle: down as far as the column beside the
 * selection has something, the left one first, and only over empty cells.
 */
export function fillToNeighbour(editor: Editor): boolean {
  const selected = selectedRect(editor);
  if (!selected) return false;
  const { table, tablePos, rect } = selected;
  const map = TableMap.get(table);
  for (const column of [rect.left - 1, rect.right]) {
    if (column < 0 || column >= map.width) continue;
    const at = (row: number, x: number) =>
      table.nodeAt(map.map[row * map.width + x])!;
    const empty = (row: number) => {
      for (let x = rect.left; x < rect.right; x += 1) {
        if (!isBlank(at(row, x))) return false;
      }
      return true;
    };
    let count = 0;
    while (
      rect.bottom + count < map.height &&
      cellString(at(rect.bottom + count, column)).trim() &&
      empty(rect.bottom + count)
    ) {
      count += 1;
    }
    if (count) return fillFrom(editor, tablePos, rect, "down", count);
  }
  return false;
}
