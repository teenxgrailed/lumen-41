/**
 * Everything the handles, the menus and the keyboard do to a table. Each
 * function is one undo step, and returns false (changing nothing) when it
 * cannot be done safely.
 */
import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  type EditorState,
  TextSelection,
  type Transaction,
} from "@tiptap/pm/state";
import {
  TableMap,
  type TableRect,
  addColumn,
  addRow,
  removeColumn,
  removeRow,
} from "@tiptap/pm/tables";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import type { Doc } from "yjs";

import { newDate } from "@/lib/date-utils";
import {
  TABLE_MAX_OPTIONS,
  TABLE_MAX_OPTION_LENGTH,
  type TableColumnOption,
  type TableColumnType,
  matchOption,
  optionColor,
  parseColumnOptions,
} from "@/lib/pages/table-columns";

import {
  TYPES_META,
  cellAt,
  columnAttrs,
  columnSpecs,
  hasMergedCells,
  isHeaderColumn,
  isHeaderRow,
  isTable,
  plainCellText,
  writeColumnAttrs,
} from "./table-model";

function undoManagerOf(state: EditorState) {
  const plugin = state.plugins.find(
    (candidate) => (candidate as unknown as { key: string }).key === "y-undo$"
  );
  return (
    plugin?.getState(state) as
      | { undoManager?: { stopCapturing: () => void; lastChange: number } }
      | undefined
  )?.undoManager;
}

/** Keep this change apart from the typing before and after it. */
function endUndoStep(state: EditorState) {
  undoManagerOf(state)?.stopCapturing();
}

export function commit(editor: Editor, tr: Transaction) {
  endUndoStep(editor.state);
  editor.view.dispatch(closeHistory(tr).scrollIntoView());
  endUndoStep(editor.state);
}

/** Let this change be undone together with the typing just before it. */
export function commitWithTyping(editor: Editor, tr: Transaction) {
  const manager = undoManagerOf(editor.state);
  // Yjs joins changes that follow each other closely; a pause before Enter
  // must not split the value from its spelling. 0 means a step just ended.
  if (manager && manager.lastChange > 0) {
    manager.lastChange = newDate().getTime();
  }
  editor.view.dispatch(tr.scrollIntoView());
  endUndoStep(editor.state);
}

export function tableFor(editor: Editor, tablePos: number) {
  if (editor.isDestroyed || !editor.isEditable) return null;
  const table = editor.state.doc.nodeAt(tablePos);
  return table && isTable(table) ? table : null;
}

/** The whole table, as prosemirror-tables' row and column commands want it. */
function rectOf(table: ProseMirrorNode, tablePos: number): TableRect {
  const map = TableMap.get(table);
  return {
    left: 0,
    top: 0,
    right: map.width,
    bottom: map.height,
    table,
    tableStart: tablePos + 1,
    map,
  };
}

/** Put the caret in a cell of the table as it is in `tr`. */
function caretTo(
  tr: Transaction,
  tablePos: number,
  row: number,
  column: number
) {
  const table = tr.doc.nodeAt(tablePos);
  if (!table || !isTable(table)) return tr;
  const map = TableMap.get(table);
  const context = cellAt(
    tr.doc,
    tablePos,
    Math.min(row, map.height - 1),
    Math.min(column, map.width - 1)
  );
  return context
    ? tr.setSelection(TextSelection.near(tr.doc.resolve(context.cellPos + 1)))
    : tr;
}

/* ───────── what can be done ───────── */

export interface TableLimits {
  rows: number;
  columns: number;
  headerRow: boolean;
  headerColumn: boolean;
  merged: boolean;
}

export function tableLimits(table: ProseMirrorNode): TableLimits {
  const map = TableMap.get(table);
  return {
    rows: map.height,
    columns: map.width,
    headerRow: isHeaderRow(table),
    headerColumn: isHeaderColumn(table),
    merged: hasMergedCells(table),
  };
}

/** A header row stays first; merged cells are never torn apart by a move. */
export function canMoveRow(limits: TableLimits, from: number, to: number) {
  const first = limits.headerRow ? 1 : 0;
  return (
    !limits.merged &&
    from !== to &&
    from >= first &&
    to >= first &&
    from < limits.rows &&
    to < limits.rows
  );
}

export function canMoveColumn(limits: TableLimits, from: number, to: number) {
  const first = limits.headerColumn ? 1 : 0;
  return (
    !limits.merged &&
    from !== to &&
    from >= first &&
    to >= first &&
    from < limits.columns &&
    to < limits.columns
  );
}

/* ───────── rows and columns ───────── */

/** Where the child at `index` starts, for a parent that starts at `pos`. */
export function childStart(
  parent: ProseMirrorNode,
  pos: number,
  index: number
) {
  let at = pos + 1;
  for (let i = 0; i < index; i += 1) at += parent.child(i).nodeSize;
  return at;
}

/**
 * Move one child of each of `parents` in two steps: take it out, then put it
 * back. Returns the two changes. They are applied apart on purpose, see
 * `commitStages`.
 */
function moveChildren(
  table: ProseMirrorNode,
  tablePos: number,
  axis: "row" | "column",
  from: number,
  to: number
): ((tr: Transaction) => void)[] {
  const moved: ProseMirrorNode[] = [];
  /** The table itself for a row move, every row (last first) for a column. */
  const each = (
    doc: ProseMirrorNode,
    run: (parent: ProseMirrorNode, pos: number, index: number) => void
  ) => {
    const current = doc.nodeAt(tablePos)!;
    if (axis === "row") return run(current, tablePos, 0);
    for (let row = current.childCount - 1; row >= 0; row -= 1) {
      run(current.child(row), childStart(current, tablePos, row), row);
    }
  };
  return [
    (tr) =>
      each(tr.doc, (parent, pos, index) => {
        moved[index] = parent.child(from);
        const at = childStart(parent, pos, from);
        tr.delete(at, at + moved[index].nodeSize);
      }),
    (tr) =>
      each(tr.doc, (parent, pos, index) => {
        tr.insert(childStart(parent, pos, to), moved[index]);
      }),
  ];
}

/**
 * Apply several changes as one undo step. With Yjs each goes out as its own
 * transaction inside one Yjs transaction: a move written as a single change
 * is read as every displaced cell being retyped, and what somebody else is
 * typing into one record then lands in another. Taken out and put back, only
 * the moved cells are new.
 */
export function commitStages(
  editor: Editor,
  stages: readonly ((tr: Transaction) => void)[]
) {
  const ydoc = (
    ySyncPluginKey.getState(editor.state) as { doc?: Doc } | undefined
  )?.doc;
  if (!ydoc) {
    const tr = editor.state.tr;
    for (const stage of stages) stage(tr);
    commit(editor, tr);
    return;
  }
  endUndoStep(editor.state);
  ydoc.transact(() => {
    for (const stage of stages) {
      const tr = editor.state.tr;
      stage(tr);
      editor.view.dispatch(tr);
    }
  }, ySyncPluginKey);
  endUndoStep(editor.state);
}

function move(
  editor: Editor,
  tablePos: number,
  axis: "row" | "column",
  from: number,
  to: number
): boolean {
  const table = tableFor(editor, tablePos);
  if (!table) return false;
  const limits = tableLimits(table);
  const allowed = axis === "row" ? canMoveRow : canMoveColumn;
  if (!allowed(limits, from, to)) return false;
  const columns = columnAttrs(table);
  const stages = [
    ...moveChildren(table, tablePos, axis, from, to),
    (tr: Transaction) => {
      // Rows of a table with no header row carry the types only while first.
      if (axis === "row") writeColumnAttrs(tr, tablePos, columns);
      caretTo(tr, tablePos, axis === "row" ? to : 0, axis === "row" ? 0 : to);
      tr.scrollIntoView();
    },
  ];
  commitStages(
    editor,
    stages.map((stage) => (tr: Transaction) => {
      tr.setMeta(TYPES_META, true);
      stage(tr);
    })
  );
  return true;
}

export const moveRow = (
  editor: Editor,
  tablePos: number,
  from: number,
  to: number
) => move(editor, tablePos, "row", from, to);

export const moveColumn = (
  editor: Editor,
  tablePos: number,
  from: number,
  to: number
) => move(editor, tablePos, "column", from, to);

/** Insert an empty row so that it becomes row `index`. */
export function insertRow(editor: Editor, tablePos: number, index: number) {
  const table = tableFor(editor, tablePos);
  if (!table) return false;
  const limits = tableLimits(table);
  if (index < (limits.headerRow ? 1 : 0) || index > limits.rows) return false;
  const add = (tr: Transaction) =>
    addRow(tr, rectOf(tr.doc.nodeAt(tablePos)!, tablePos), index);
  const columns = columnAttrs(table);
  if (index > 0 || !columns.some((column) => column.colType)) {
    const tr = add(editor.state.tr);
    commit(editor, caretTo(tr, tablePos, index, 0));
    return true;
  }
  // A new first row takes the types. Written apart from the insert, so the
  // old first row is not read as retyped (see `commitStages`).
  commitStages(editor, [
    (tr) => add(tr.setMeta(TYPES_META, true)),
    (tr) => {
      tr.setMeta(TYPES_META, true);
      writeColumnAttrs(tr, tablePos, columns);
      caretTo(tr, tablePos, index, 0).scrollIntoView();
    },
  ]);
  return true;
}

export function insertColumn(editor: Editor, tablePos: number, index: number) {
  const table = tableFor(editor, tablePos);
  if (!table) return false;
  const limits = tableLimits(table);
  if (index < (limits.headerColumn ? 1 : 0) || index > limits.columns) {
    return false;
  }
  const tr = addColumn(editor.state.tr, rectOf(table, tablePos), index);
  commit(editor, caretTo(tr, tablePos, 0, index));
  return true;
}

function deleteWholeTable(editor: Editor, tablePos: number) {
  const table = editor.state.doc.nodeAt(tablePos)!;
  commit(editor, editor.state.tr.delete(tablePos, tablePos + table.nodeSize));
  return true;
}

export function deleteRowAt(editor: Editor, tablePos: number, index: number) {
  const table = tableFor(editor, tablePos);
  if (!table) return false;
  const rect = rectOf(table, tablePos);
  if (index < 0 || index >= rect.map.height) return false;
  if (rect.map.height === 1) return deleteWholeTable(editor, tablePos);
  const tr = editor.state.tr;
  removeRow(tr, rect, index);
  commit(editor, caretTo(tr, tablePos, index, 0));
  return true;
}

export function deleteColumnAt(
  editor: Editor,
  tablePos: number,
  index: number
) {
  const table = tableFor(editor, tablePos);
  if (!table) return false;
  const rect = rectOf(table, tablePos);
  if (index < 0 || index >= rect.map.width) return false;
  if (rect.map.width === 1) return deleteWholeTable(editor, tablePos);
  const tr = editor.state.tr;
  removeColumn(tr, rect, index);
  commit(editor, caretTo(tr, tablePos, 0, index));
  return true;
}

/** A copy of a cell that is not a header and carries no column type. */
function asBodyCell(cell: ProseMirrorNode, header: boolean) {
  const type = header ? cell.type : cell.type.schema.nodes.tableCell;
  return type.create(
    { ...cell.attrs, colType: null, colOptions: null },
    cell.content
  );
}

export function duplicateRow(editor: Editor, tablePos: number, index: number) {
  const table = tableFor(editor, tablePos);
  if (!table) return false;
  const limits = tableLimits(table);
  if (limits.merged || index < 0 || index >= limits.rows) return false;
  const row = table.child(index);
  const cells: ProseMirrorNode[] = [];
  row.forEach((cell, _offset, column) =>
    cells.push(asBodyCell(cell, limits.headerColumn && column === 0))
  );
  let pos = tablePos + 1;
  for (let i = 0; i <= index; i += 1) pos += table.child(i).nodeSize;
  const tr = editor.state.tr.insert(pos, row.type.create(row.attrs, cells));
  commit(editor, caretTo(tr, tablePos, index + 1, 0));
  return true;
}

export function duplicateColumn(
  editor: Editor,
  tablePos: number,
  index: number
) {
  const table = tableFor(editor, tablePos);
  if (!table) return false;
  const limits = tableLimits(table);
  if (limits.merged || index < 0 || index >= limits.columns) return false;
  const map = TableMap.get(table);
  const tr = editor.state.tr;
  // Bottom up, so the positions of the rows above stay true.
  for (let row = map.height - 1; row >= 0; row -= 1) {
    const offset = map.map[row * map.width + index];
    const cell = table.nodeAt(offset)!;
    const firstRow = row === 0;
    const copy =
      limits.headerColumn && index === 0 && !(limits.headerRow && firstRow)
        ? cell.type.schema.nodes.tableCell.create(cell.attrs, cell.content)
        : cell.type.create(cell.attrs, cell.content);
    tr.insert(tablePos + 1 + offset + cell.nodeSize, copy);
  }
  tr.setMeta(TYPES_META, true);
  commit(editor, caretTo(tr, tablePos, 0, index + 1));
  return true;
}

/* ───────── column types and labels ───────── */

/** The labels a column's text already names, for a new select column. */
function labelsFrom(
  table: ProseMirrorNode,
  column: number
): TableColumnOption[] {
  const map = TableMap.get(table);
  const values: string[] = [];
  for (let row = isHeaderRow(table) ? 1 : 0; row < map.height; row += 1) {
    const cell = table.nodeAt(map.map[row * map.width + column]);
    const text = cell ? plainCellText(cell)?.trim() : null;
    if (text && text.length <= TABLE_MAX_OPTION_LENGTH) values.push(text);
  }
  return parseColumnOptions(values);
}

/** Write one column's attributes to its first row cell. */
export function writeColumn(
  tr: Transaction,
  tablePos: number,
  column: number,
  type: TableColumnType,
  options: readonly TableColumnOption[]
) {
  const context = cellAt(tr.doc, tablePos, 0, column);
  if (!context) return false;
  tr.setNodeMarkup(context.cellPos, undefined, {
    ...context.cell.attrs,
    colType: type === "text" ? null : type,
    colOptions: type === "select" ? options : null,
  });
  tr.setMeta(TYPES_META, true);
  return true;
}

/** Change what a column is. No cell's text is touched. */
export function setColumnType(
  editor: Editor,
  tablePos: number,
  column: number,
  type: TableColumnType
) {
  const table = tableFor(editor, tablePos);
  if (!table) return false;
  const current = columnSpecs(table)[column];
  if (!current || current.type === type) return false;
  const tr = editor.state.tr;
  const options = type === "select" ? labelsFrom(table, column) : [];
  if (!writeColumn(tr, tablePos, column, type, options)) return false;
  commit(editor, tr);
  return true;
}

/** Replace a cell's text. Refused for a cell that holds more than text. */
function writeCellText(tr: Transaction, cellPos: number, text: string) {
  const cell = tr.doc.nodeAt(cellPos);
  if (!cell || plainCellText(cell) === null) return false;
  const from = cellPos + 2;
  const to = from + cell.firstChild!.content.size;
  if (text) tr.replaceWith(from, to, cell.type.schema.text(text));
  else tr.delete(from, to);
  return true;
}

export function setCellText(
  editor: Editor,
  cellPos: number,
  text: string,
  write = commit
) {
  if (editor.isDestroyed || !editor.isEditable) return false;
  const tr = editor.state.tr;
  if (!writeCellText(tr, cellPos, text)) return false;
  // The caret goes to the end of the cell that changed.
  tr.setSelection(TextSelection.create(tr.doc, cellPos + 2 + text.length));
  write(editor, tr);
  return true;
}

function selectColumn(editor: Editor, tablePos: number, column: number) {
  const table = tableFor(editor, tablePos);
  const spec = table ? columnSpecs(table)[column] : null;
  return table && spec?.type === "select" ? { table, spec } : null;
}

/** Choose `label` in a select cell, creating it when the column lacks it. */
export function chooseOption(
  editor: Editor,
  tablePos: number,
  row: number,
  column: number,
  label: string
) {
  const select = selectColumn(editor, tablePos, column);
  const context = cellAt(editor.state.doc, tablePos, row, column);
  if (!select || !context) return false;
  const text = label.trim().slice(0, TABLE_MAX_OPTION_LENGTH);
  const found = matchOption(select.spec, text);
  const tr = editor.state.tr;
  if (!writeCellText(tr, context.cellPos, found?.label ?? text)) return false;
  if (text && !found) {
    const { options } = select.spec;
    if (options.length >= TABLE_MAX_OPTIONS) return false;
    writeColumn(tr, tablePos, column, "select", [
      ...options,
      { label: text, color: optionColor(options.length) },
    ]);
  }
  commit(editor, tr);
  return true;
}

/**
 * Rename or recolour a label. A rename also rewrites the cells that hold the
 * old name, so they keep their label.
 */
export function updateOption(
  editor: Editor,
  tablePos: number,
  column: number,
  label: string,
  next: { label?: string; color?: string }
) {
  const select = selectColumn(editor, tablePos, column);
  if (!select) return false;
  const old = matchOption(select.spec, label);
  if (!old) return false;
  const name = (next.label ?? old.label)
    .trim()
    .slice(0, TABLE_MAX_OPTION_LENGTH);
  const taken = matchOption(select.spec, name);
  if (!name || (taken && taken !== old)) return false;
  const options = select.spec.options.map((option) =>
    option === old ? { label: name, color: next.color ?? old.color } : option
  );
  const tr = editor.state.tr;
  if (name !== old.label) {
    const map = TableMap.get(select.table);
    const first = isHeaderRow(select.table) ? 1 : 0;
    // Bottom up, so earlier positions stay true as the text length changes.
    for (let row = map.height - 1; row >= first; row -= 1) {
      const context = cellAt(editor.state.doc, tablePos, row, column);
      if (!context) continue;
      const text = plainCellText(context.cell)?.trim().toLowerCase();
      if (text === old.label.toLowerCase()) {
        writeCellText(tr, context.cellPos, name);
      }
    }
  }
  if (!writeColumn(tr, tablePos, column, "select", options)) return false;
  commit(editor, tr);
  return true;
}
