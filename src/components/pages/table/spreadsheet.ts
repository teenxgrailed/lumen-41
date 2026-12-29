/**
 * Cells that behave like a spreadsheet's, inside a page that stays a page.
 *
 * A click on an empty cell or on a value (number, label, checkbox, date, link)
 * selects the cell: typing replaces it. A click on written text puts the caret
 * in it, as anywhere in the document, and Escape selects the cell. A selected
 * cell is a `CellSelection` of one, so ranges, dragging and Shift are the table
 * plugin's own; this adds the keys, the clipboard and the edit that Enter,
 * Tab and Escape end.
 */
import { type Editor, Extension } from "@tiptap/core";
import { type Node as ProseMirrorNode, Slice } from "@tiptap/pm/model";
import {
  type EditorState,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type Transaction,
} from "@tiptap/pm/state";
import { CellSelection, TableMap } from "@tiptap/pm/tables";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

import { type TableColumnType, matchOption } from "@/lib/pages/table-columns";
import { TABLE_MAX_CELL_LENGTH, isWebAddress } from "@/lib/pages/table-data";

import { type SourceCell, convertCell } from "./cell-convert";
import { caretInDrawnCell, cellDisplayKey } from "./cell-display";
import { checkboxValue } from "./cell-values";
import {
  type Grid,
  MAX_GRID_ROWS,
  cellShaped,
  htmlGrid,
  looksTabular,
  textGrid,
  toTsv,
  unhide,
} from "./clipboard";
import { requestTable, tableNotice } from "./table-events";
import {
  type CellContext,
  cellContext,
  columnSpecs,
  isCell,
  isHeaderRow,
  isTable,
  plainCellText,
} from "./table-model";
import { commit, commitWithTyping, insertRow, setCellText } from "./table-ops";
import {
  cellContent,
  cellString,
  fillDown,
  isBlank,
  writeBlock,
} from "./table-write";

const MERGED = "Split the merged cells in this table first.";
const CLIPPED =
  "Some of it did not fit. A table holds up to 30 columns, 1000 rows and 4000 characters a cell.";

/** An edit that began on a selected cell, for Enter, Tab and Escape. */
interface Session {
  cellPos: number;
  /** The cell as it was, for Escape. */
  original: ProseMirrorNode;
  /** The cell as this editor last left it. */
  last: ProseMirrorNode;
  /** Somebody else wrote into it meanwhile: Escape keeps the cell. */
  shared: boolean;
  /** An input method is writing over a link: it goes if the words change. */
  unlink?: boolean;
}

/** On a transaction: look at the link again; the link is gone. */
const CHECK_LINK = "needtCheckLink";
const UNLINKED = "needtUnlinked";

export const spreadsheetKey = new PluginKey<Session | null>("needtSpreadsheet");

/* ───────── cells ───────── */

/** Only paragraphs of words: typing may replace all of it. */
function isWords(cell: ProseMirrorNode) {
  let words = true;
  cell.forEach((block) => {
    if (block.type.name !== "paragraph") words = false;
    block.forEach((inline) => {
      if (!inline.isText && inline.type.name !== "hardBreak") words = false;
    });
  });
  return words;
}

/** The column type a body cell has; the header row is words. */
function typeOf(context: CellContext): TableColumnType {
  if (context.row === 0 && isHeaderRow(context.table)) return "text";
  return columnSpecs(context.table)[context.column].type;
}

/** The context of the cell that starts at `cellPos`. */
const cellStartingAt = (doc: ProseMirrorNode, cellPos: number) =>
  cellContext(doc.resolve(cellPos + 1));

const oneCell = (selection: CellSelection) =>
  selection.$anchorCell.pos === selection.$headCell.pos;

function selectCell(view: EditorView, cellPos: number) {
  view.dispatch(
    view.state.tr
      .setSelection(CellSelection.create(view.state.doc, cellPos))
      .setMeta(cellDisplayKey, { cell: null })
      .scrollIntoView()
  );
}

/** Put the caret in a cell: over all of it, or at its end. */
function edit(
  view: EditorView,
  cellPos: number,
  how: "replace" | "end",
  composing = false
) {
  const { doc } = view.state;
  const context = cellStartingAt(doc, cellPos);
  if (!context) return false;
  const { cell } = context;
  const end = cellPos + cell.nodeSize;
  const replace = how === "replace" && isWords(cell);
  const selection = replace
    ? TextSelection.between(doc.resolve(cellPos + 2), doc.resolve(end - 2))
    : Selection.findFrom(doc.resolve(end - 1), -1, true);
  if (!selection) return false;
  const { link } = view.state.schema.marks;
  // What is typed over a link is not that link any more. An input method may
  // still be cancelled, and redrawing would break it: that waits for words.
  const linked =
    replace && !!link && doc.rangeHasMark(cellPos + 1, end - 1, link);
  const tr = view.state.tr.setSelection(selection).setMeta(spreadsheetKey, {
    cellPos,
    original: cell,
    unlink: linked && composing,
  });
  if (linked && !composing) {
    tr.removeMark(cellPos + 1, end - 1, link).setMeta("preventAutolink", true);
  }
  const type = typeOf(context);
  if (type === "checkbox" || type === "date") {
    tr.setMeta(cellDisplayKey, { cell: cellPos });
  }
  view.dispatch(tr.scrollIntoView());
  return true;
}

/** Enter on a selected cell. */
function activate(editor: Editor, cellPos: number) {
  const context = cellStartingAt(editor.state.doc, cellPos);
  if (!context) return false;
  const type = typeOf(context);
  if (type === "select" || type === "date") {
    requestTable(editor, {
      kind: type,
      tablePos: context.tablePos,
      row: context.row,
      column: context.column,
    });
    return true;
  }
  if (type === "checkbox" && toggle(editor, context)) return true;
  return edit(editor.view, cellPos, "end");
}

function toggle(editor: Editor, context: CellContext) {
  const checked = checkboxValue(plainCellText(context.cell) ?? "-");
  if (checked === null) return false;
  if (!setCellText(editor, context.cellPos, checked ? "No" : "Yes")) {
    return false;
  }
  selectCell(editor.view, context.cellPos);
  return true;
}

/** Empty every selected cell, one change each. */
function clear(editor: Editor, selection: CellSelection) {
  const cells: { cell: ProseMirrorNode; pos: number }[] = [];
  selection.forEachCell((cell, pos) => {
    if (!isBlank(cell)) cells.push({ cell, pos });
  });
  if (!cells.length) return;
  const tr = editor.state.tr.setMeta("preventAutolink", true);
  cells
    .sort((a, b) => b.pos - a.pos)
    .forEach(({ cell, pos }) =>
      tr.replaceWith(
        pos + 1,
        pos + cell.nodeSize - 1,
        cellContent(editor.schema, "")
      )
    );
  commit(editor, tr.setMeta(cellDisplayKey, { cell: null }));
}

/**
 * Space over several ticks: all on, or all off when all are on already. False
 * when the selection has none.
 */
function toggleAll(editor: Editor, selection: CellSelection) {
  const boxes: { cell: ProseMirrorNode; pos: number; checked: boolean }[] = [];
  selection.forEachCell((cell, pos) => {
    const context = cellStartingAt(editor.state.doc, pos);
    if (!context || typeOf(context) !== "checkbox") return;
    const text = plainCellText(cell);
    const checked = text === null ? null : checkboxValue(text);
    if (checked !== null) boxes.push({ cell, pos, checked });
  });
  if (!boxes.length) return false;
  const on = !boxes.every((box) => box.checked);
  const tr = editor.state.tr.setMeta("preventAutolink", true);
  boxes
    .filter((box) => box.checked !== on)
    .sort((a, b) => b.pos - a.pos)
    .forEach(({ cell, pos }) =>
      tr.replaceWith(
        pos + 1,
        pos + cell.nodeSize - 1,
        cellContent(editor.schema, on ? "Yes" : "No")
      )
    );
  commit(editor, tr);
  return true;
}

/** One cell over, or out of the table past its first or last row. */
function move(
  view: EditorView,
  selection: CellSelection,
  rows: number,
  columns: number,
  extend: boolean
) {
  const table = selection.$anchorCell.node(-1);
  const start = selection.$anchorCell.start(-1);
  const { $anchorCell, $headCell } = selection;
  const next = TableMap.get(table).nextCell(
    (extend ? $headCell : $anchorCell).pos - start,
    rows ? "vert" : "horiz",
    rows || columns
  );
  const { doc } = view.state;
  let to: Selection | null = null;
  if (next !== null) {
    const $next = doc.resolve(start + next);
    to = new CellSelection(extend ? $anchorCell : $next, $next);
  } else if (rows && !extend) {
    const edge = rows < 0 ? start - 1 : start - 1 + table.nodeSize;
    to = Selection.findFrom(doc.resolve(edge), rows, true);
  }
  if (to) view.dispatch(view.state.tr.setSelection(to).scrollIntoView());
}

/** Tab: the next cell in reading order, a new row after the last one. */
function tab(editor: Editor, context: CellContext, by: -1 | 1) {
  const { table, tablePos, cellPos } = context;
  const map = TableMap.get(table);
  const cells = [...new Set(map.map)];
  const next = cells[cells.indexOf(cellPos - tablePos - 1) + by];
  if (next !== undefined) return selectCell(editor.view, tablePos + 1 + next);
  if (by < 0 || !insertRow(editor, tablePos, map.height)) {
    return selectCell(editor.view, cellPos);
  }
  const grown = editor.state.doc.nodeAt(tablePos)!;
  const after = TableMap.get(grown);
  selectCell(
    editor.view,
    tablePos + 1 + after.map[(after.height - 1) * after.width]
  );
}

/** What was typed, written the way its column writes it. */
function settle(editor: Editor, context: CellContext) {
  const type = typeOf(context);
  const text = plainCellText(context.cell);
  if (text === null || !text.trim()) return;
  let value = text;
  if (type === "checkbox" || type === "date") {
    value = convertCell({ text }, type);
  } else if (type === "select") {
    const spec = columnSpecs(context.table)[context.column];
    value = matchOption(spec, text)?.label ?? text;
  }
  if (value !== text) {
    setCellText(editor, context.cellPos, value, commitWithTyping);
  }
}

/* ───────── keys ───────── */

const ARROWS: Record<string, [number, number]> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
};

/** Keys while cells are selected. */
function cellKey(
  editor: Editor,
  view: EditorView,
  selection: CellSelection,
  event: KeyboardEvent
) {
  const { key, altKey, shiftKey } = event;
  const mod = event.ctrlKey || event.metaKey;
  const cellPos = selection.$anchorCell.pos;
  const context = cellStartingAt(view.state.doc, cellPos);
  if (!context) return false;
  if (mod && !altKey && !shiftKey && key.toLowerCase() === "d") {
    // Claimed even when there is nothing to fill: never "Bookmark this page".
    fillDown(editor);
    return true;
  }
  if (altKey && !mod && key === "ArrowDown") {
    const type = typeOf(context);
    return (type === "select" || type === "date") && activate(editor, cellPos);
  }
  // AltGr writes characters; every other chord is somebody else's.
  const altGr = event.getModifierState?.("AltGraph");
  if ((mod || altKey) && !altGr) return false;
  if (ARROWS[key]) {
    move(view, selection, ...ARROWS[key], shiftKey);
    return true;
  }
  if (key === "Tab") {
    tab(editor, context, shiftKey ? -1 : 1);
    return true;
  }
  if (key === "Enter") {
    if (shiftKey) move(view, selection, -1, 0, false);
    else activate(editor, cellPos);
    return true;
  }
  if (key === "F2") return edit(view, cellPos, "end");
  if (key === "Backspace" || key === "Delete") {
    // Every cell selected and already empty: the editor deletes the table.
    let empty = true;
    let count = 0;
    selection.forEachCell((cell) => {
      count += 1;
      empty &&= isBlank(cell);
    });
    const map = TableMap.get(context.table);
    if (empty && count === new Set(map.map).size) return false;
    clear(editor, selection);
    return true;
  }
  if (key === " ") {
    if (oneCell(selection) && typeOf(context) === "checkbox") {
      toggle(editor, context);
      return true;
    }
    // A stray Space must not wipe a value; over several ticks it sets them.
    if (!oneCell(selection)) toggleAll(editor, selection);
    if (!oneCell(selection) || !isBlank(context.cell)) return true;
  }
  // A character: the caret goes over the cell and the browser types it.
  if (key.length === 1) edit(view, cellPos, "replace");
  return false;
}

/** Keys while the caret is in a cell. */
function caretKey(editor: Editor, view: EditorView, event: KeyboardEvent) {
  const { selection } = view.state;
  if (!(selection instanceof TextSelection)) return false;
  const context = cellContext(selection.$from);
  if (!context || cellContext(selection.$to)?.cellPos !== context.cellPos) {
    return false;
  }
  const { key, shiftKey } = event;
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  const session = spreadsheetKey.getState(view.state);
  if (key === "Escape") {
    if (
      session &&
      !session.shared &&
      context.cell.eq(session.last) &&
      !context.cell.eq(session.original)
    ) {
      const from = context.cellPos + 1;
      const tr = view.state.tr.replaceWith(
        from,
        from + context.cell.content.size,
        session.original.content
      );
      // The old value is back, so the cell is drawn again, not typed into.
      tr.setMeta(cellDisplayKey, { cell: null });
      commit(editor, tr.setSelection(CellSelection.create(tr.doc, from - 1)));
    } else selectCell(view, context.cellPos);
    return true;
  }
  // Only an edit that began on a selected cell ends like a spreadsheet's.
  if (!session || !isWords(context.cell)) return false;
  const typed = !context.cell.eq(session.original);
  if (key === "Enter" && !shiftKey) {
    if (typed) settle(editor, context);
    const at = cellStartingAt(view.state.doc, context.cellPos)!;
    const below = TableMap.get(at.table).nextCell(
      at.cellPos - at.tablePos - 1,
      "vert",
      1
    );
    selectCell(view, below === null ? at.cellPos : at.tablePos + 1 + below);
    return true;
  }
  if (key === "Tab") {
    if (typed) settle(editor, context);
    tab(
      editor,
      cellStartingAt(view.state.doc, context.cellPos)!,
      shiftKey ? -1 : 1
    );
    return true;
  }
  return false;
}

/* ───────── the clipboard ───────── */

/** The selected cells as tab separated text; a merged cell is written once. */
function selectionTsv(selection: CellSelection) {
  const table = selection.$anchorCell.node(-1);
  const start = selection.$anchorCell.start(-1);
  const map = TableMap.get(table);
  const rect = map.rectBetween(
    selection.$anchorCell.pos - start,
    selection.$headCell.pos - start
  );
  const seen = new Set<number>();
  return toTsv(
    Array.from({ length: rect.bottom - rect.top }, (_, row) =>
      Array.from({ length: rect.right - rect.left }, (_, column) => {
        const offset =
          map.map[(rect.top + row) * map.width + rect.left + column];
        if (seen.has(offset)) return "";
        seen.add(offset);
        return cellString(table.nodeAt(offset)!);
      })
    )
  );
}

/**
 * Text Excel would turn into something else: leading zeros, long ids, a "+"
 * in front, a formula, "1/2" as a date.
 */
const EXCEL_WOULD_CHANGE =
  /^(\+[\d\s().-]+|-?0\d+|-?\d{12,}|\d{1,2}[/-]\d{1,2})$|^=/;

function copy(editor: Editor, view: EditorView, event: Event, cut: boolean) {
  const { selection } = view.state;
  const data = (event as ClipboardEvent).clipboardData;
  if (!(selection instanceof CellSelection) || !data) return false;
  const { dom } = view.serializeForClipboard(selection.content());
  const page = dom.ownerDocument;
  dom.querySelectorAll("td, th").forEach((cell) => {
    // A paragraph each would become rows of their own in Excel.
    const paragraphs = Array.from(cell.children).filter(
      (child) => child.tagName === "P"
    );
    paragraphs.forEach((paragraph, index) => {
      if (index) cell.insertBefore(page.createElement("br"), paragraph);
      while (paragraph.firstChild) {
        cell.insertBefore(paragraph.firstChild, paragraph);
      }
      paragraph.remove();
    });
    cell
      .querySelectorAll("br")
      .forEach((br) =>
        br.setAttribute("style", "mso-data-placement:same-cell")
      );
    if (EXCEL_WOULD_CHANGE.test(cell.textContent?.trim() ?? "")) {
      const style = cell.getAttribute("style");
      cell.setAttribute(
        "style",
        `${style ? `${style};` : ""}mso-number-format:"\\@"`
      );
    }
  });
  data.clearData();
  data.setData("text/html", dom.innerHTML);
  data.setData("text/plain", selectionTsv(selection));
  event.preventDefault();
  if (cut && view.editable) clear(editor, selection);
  return true;
}

/** Cells copied from a page: their content comes along, marks and all. */
function sliceGrid(slice: Slice): Grid | null {
  const first = slice.content.firstChild;
  const role = first?.type.spec.tableRole;
  if (!first || !role) return null;
  const rows: ProseMirrorNode[][] = [];
  const cellsOf = (row: ProseMirrorNode) => {
    const cells: ProseMirrorNode[] = [];
    row.forEach((cell) => cells.push(cell));
    return cells;
  };
  if (isTable(first)) first.forEach((row) => rows.push(cellsOf(row)));
  else if (role === "row") {
    slice.content.forEach((row) => rows.push(cellsOf(row)));
  } else {
    const cells: ProseMirrorNode[] = [];
    slice.content.forEach((cell) => {
      if (isCell(cell)) cells.push(cell);
    });
    rows.push(cells);
  }
  const cells = rows.map((row) =>
    row.flatMap((cell): SourceCell[] => [
      { text: cellString(cell), content: cell.content },
      ...Array.from({ length: cell.attrs.colspan - 1 }, () => ({ text: "" })),
    ])
  );
  const width = Math.max(0, ...cells.map((row) => row.length));
  if (!width) return null;
  return {
    cells: cells
      .slice(0, MAX_GRID_ROWS)
      .map((row) =>
        Array.from({ length: width }, (_, i) => row[i] ?? { text: "" })
      ),
    clipped: cells.length > MAX_GRID_ROWS,
    spreadsheet: false,
    even: true,
  };
}

/** A new table holding the pasted block, the caret after it. */
function insertTable(editor: Editor, grid: Grid) {
  const long = grid.cells.some((row) =>
    row.some((cell) => cell.text.length > TABLE_MAX_CELL_LENGTH)
  );
  const { schema, state } = editor;
  const { table, tableRow, tableCell, tableHeader } = schema.nodes;
  const node = table.create(
    null,
    grid.cells.map((row, y) =>
      tableRow.create(
        null,
        row.map((cell) =>
          (y === 0 && grid.cells.length > 1 ? tableHeader : tableCell).create(
            null,
            cellContent(
              schema,
              convertCell(cell, "text").slice(0, TABLE_MAX_CELL_LENGTH),
              cell.link
            )
          )
        )
      )
    )
  );
  const tr = state.tr.replaceSelectionWith(node);
  const ends: number[] = [];
  tr.doc.descendants((child, pos) => {
    if (child === node) ends.push(pos + node.nodeSize);
    return !ends.length;
  });
  const [end] = ends;
  if (end !== undefined) {
    let after = Selection.findFrom(tr.doc.resolve(end), 1, true);
    if (!after) {
      tr.insert(end, schema.nodes.paragraph.create());
      after = Selection.near(tr.doc.resolve(end + 1));
    }
    tr.setSelection(after);
  }
  commit(editor, tr);
  if (grid.clipped || long) tableNotice(editor, CLIPPED);
}

/** Paste as cells. False leaves it to the editor's ordinary paste. */
function paste(
  editor: Editor,
  view: EditorView,
  data: DataTransfer | null | undefined,
  slice: Slice | null,
  plain: boolean
) {
  const { selection } = view.state;
  if (!view.editable || selection.$from.parent.type.spec.code) return false;
  // "Paste as plain text": the words alone, whatever else is on the clipboard.
  const html = plain ? "" : (data?.getData?.("text/html") ?? "");
  const text = (data?.getData?.("text/plain") ?? "").replace(/\r\n?/g, "\n");
  const ours = html.includes("data-pm-slice");
  const cells = selection instanceof CellSelection ? selection : null;
  const context = cells
    ? cellStartingAt(view.state.doc, cells.$anchorCell.pos)
    : cellContext(selection.$from);
  let grid = ours
    ? slice && sliceGrid(slice)
    : html
      ? htmlGrid(html)
      : textGrid(text);
  if (grid && !ours && html) grid = unhide(grid, text);
  // Tabs in bare text are only cells when it is clearly a block of them.
  if (grid && !html && context) {
    const block = cells ? cellShaped(grid) : looksTabular(grid);
    if (!block) grid = null;
  }
  const size = grid ? grid.cells.length * grid.cells[0].length : 0;

  /** One copied cell is its words, not a table: line breaks and all. */
  const words = (value: SourceCell) => {
    const { schema, tr } = view.state;
    const content =
      value.content ??
      cellContent(schema, convertCell(value, "text"), value.link);
    view.dispatch(
      tr.replaceSelection(new Slice(content, 1, 1)).scrollIntoView()
    );
  };

  if (!context) {
    // A spreadsheet block in the text becomes a table of its own.
    if (plain || !grid || ours) return false;
    if (size === 1 && grid.spreadsheet) {
      words(grid.cells[0][0]);
      return true;
    }
    if (size < 2) return false;
    if (html ? !grid.spreadsheet : !looksTabular(grid)) return false;
    insertTable(editor, grid);
    return true;
  }

  let block = grid?.cells;
  if (size <= 1) {
    const address = text.trim();
    const value: SourceCell = block?.[0][0] ?? {
      text: text.replace(/\n+$/, ""),
      ...(isWebAddress(address) ? { link: address } : {}),
    };
    if (cells) {
      // Formatted words into one text cell: the editor keeps the formatting.
      // An address alone replaces them: the editor would only link the old ones.
      const formatted =
        !value.link && oneCell(cells) && typeOf(context) === "text";
      if (!grid && (!text || formatted)) {
        return false;
      }
    } else {
      if (!grid) return false;
      // At a caret in a filled cell, one copied cell goes into its words. A
      // drawn date or checkbox shows no words: the copied cell replaces it.
      if (!isBlank(context.cell) && !caretInDrawnCell(view)) {
        // A table's cell has a limit; a paragraph outside one has none.
        const long =
          !value.content && value.text.length > TABLE_MAX_CELL_LENGTH;
        words(
          long
            ? { ...value, text: value.text.slice(0, TABLE_MAX_CELL_LENGTH) }
            : value
        );
        if (long) tableNotice(editor, CLIPPED);
        return true;
      }
    }
    block = [[value]];
  }
  if (!block) return false;

  const map = TableMap.get(context.table);
  let { row: top, column: left } = context;
  if (cells) {
    const rect = map.rectBetween(
      cells.$anchorCell.pos - context.tablePos - 1,
      cells.$headCell.pos - context.tablePos - 1
    );
    ({ top, left } = rect);
    // A selection that holds the block a whole number of times is filled.
    const down = (rect.bottom - rect.top) / block.length;
    const across = (rect.right - rect.left) / block[0].length;
    if (Number.isInteger(down) && Number.isInteger(across)) {
      const source = block;
      block = Array.from({ length: rect.bottom - rect.top }, (_, y) =>
        Array.from(
          { length: rect.right - rect.left },
          (_, x) => source[y % source.length][x % source[0].length]
        )
      );
    }
  }
  const written = writeBlock(editor, context.tablePos, top, left, block);
  if (!written) tableNotice(editor, MERGED);
  else if (written.clipped || grid?.clipped) tableNotice(editor, CLIPPED);
  return true;
}

/* ───────── the plugin ───────── */

/** The ring round one cell, or the frame round a range. */
function decorations(state: EditorState) {
  const { selection } = state;
  if (!(selection instanceof CellSelection)) return null;
  const table = selection.$anchorCell.node(-1);
  const start = selection.$anchorCell.start(-1);
  const map = TableMap.get(table);
  const rect = map.rectBetween(
    selection.$anchorCell.pos - start,
    selection.$headCell.pos - start
  );
  const single = oneCell(selection);
  const out: Decoration[] = [];
  selection.forEachCell((cell, pos) => {
    const at = map.findCell(pos - start);
    const names = [
      at.top === rect.top && "needt-sel-t",
      at.bottom === rect.bottom && "needt-sel-b",
      at.left === rect.left && "needt-sel-l",
      at.right === rect.right && "needt-sel-r",
      single && "needt-sel-single",
      !single && pos === selection.$anchorCell.pos && "needt-sel-active",
    ].filter(Boolean);
    if (names.length) {
      out.push(
        Decoration.node(pos, pos + cell.nodeSize, { class: names.join(" ") })
      );
    }
  });
  return DecorationSet.create(state.doc, out);
}

/** Every table of a document with where it starts. */
function tables(doc: ProseMirrorNode) {
  const out: { node: ProseMirrorNode; pos: number }[] = [];
  doc.descendants((node, pos) => {
    if (isTable(node)) out.push({ node, pos });
    return !node.isTextblock;
  });
  return out;
}

/**
 * Where a selected cell is after somebody else's change, inside the same table
 * (by its block id) or nowhere: the same node if it was not touched; else the
 * nearest row that reads as its row did; else, in a table of the same size,
 * the same row and column. A table without an id (inside a toggle or columns)
 * is only followed by the node itself.
 */
function refindCell(
  before: ProseMirrorNode,
  after: ProseMirrorNode,
  cellPos: number
): number | null {
  const was = cellStartingAt(before, cellPos);
  if (!was) return null;
  const id = was.table.attrs.blockId as string | null;
  const list = tables(after).filter(
    ({ node }) => !id || node.attrs.blockId === id
  );
  for (const { node, pos } of list) {
    let found: number | null = null;
    node.descendants((child, offset) => {
      if (child === was.cell) found = pos + 1 + offset;
      return found === null && child.type.spec.tableRole === "row";
    });
    if (found !== null) return found;
  }
  if (!id || !list.length) return null;
  const [table] = list;
  const map = TableMap.get(table.node);
  const held = was.table.child(was.row);
  let row = -1;
  table.node.forEach((candidate, _offset, at) => {
    if (
      candidate.eq(held) &&
      (row < 0 || Math.abs(at - was.row) < Math.abs(row - was.row))
    ) {
      row = at;
    }
  });
  if (row < 0) {
    const then = TableMap.get(was.table);
    // Rows or columns came or went: the same place may be somebody else's.
    if (map.height !== then.height || map.width !== then.width) return null;
    row = was.row;
  }
  const column = Math.min(was.column, map.width - 1);
  return table.pos + 1 + map.map[row * map.width + column];
}

function sessionAfter(
  tr: Transaction,
  session: Session | null,
  before: EditorState,
  state: EditorState
): Session | null {
  const meta = tr.getMeta(spreadsheetKey) as
    | { cellPos: number; original: ProseMirrorNode; unlink: boolean }
    | undefined;
  if (meta) {
    const last = state.doc.nodeAt(meta.cellPos)!;
    return { ...meta, last, shared: false };
  }
  const { selection } = state;
  if (!(selection instanceof TextSelection)) return null;
  const at = cellContext(selection.$from);
  if (!at) return null;
  const remote = !!tr.getMeta("y-sync$");
  if (!session) {
    // A second click or a double click on a selected cell starts an edit too.
    const was = before.selection;
    const entered =
      !tr.docChanged &&
      was instanceof CellSelection &&
      oneCell(was) &&
      was.$anchorCell.pos === at.cellPos;
    return entered
      ? { cellPos: at.cellPos, original: at.cell, last: at.cell, shared: false }
      : null;
  }
  // Somebody else's change rewrites the whole page: follow the caret, as long
  // as it is still in the cell the edit began in.
  if (remote) {
    if (refindCell(before.doc, state.doc, session.cellPos) !== at.cellPos) {
      return null;
    }
    return {
      ...session,
      cellPos: at.cellPos,
      shared: session.shared || !at.cell.eq(session.last),
    };
  }
  const cellPos = tr.mapping.map(session.cellPos);
  if (at.cellPos !== cellPos) return null;
  return {
    ...session,
    cellPos,
    last: tr.docChanged ? at.cell : session.last,
    unlink: session.unlink && !tr.getMeta(UNLINKED),
  };
}

/**
 * Take the link off a cell an input method wrote other words into, once it has
 * finished. The edit may have ended by then: the cell is the same one.
 */
function dropLink(
  editor: Editor,
  transactions: readonly Transaction[],
  before: EditorState,
  state: EditorState
) {
  const live = spreadsheetKey.getState(state);
  const remote = transactions.some((tr) => tr.getMeta("y-sync$"));
  const session = live ?? (remote ? null : spreadsheetKey.getState(before));
  if (!session?.unlink || editor.view.composing) return null;
  const cellPos = live
    ? session.cellPos
    : transactions.reduce((pos, tr) => tr.mapping.map(pos), session.cellPos);
  const cell = state.doc.nodeAt(cellPos);
  const { link } = state.schema.marks;
  if (!cell || !isCell(cell)) return null;
  if (cell.textContent === session.original.textContent) return null;
  const end = cellPos + cell.nodeSize - 1;
  if (!state.doc.rangeHasMark(cellPos + 1, end, link)) return null;
  return state.tr
    .removeMark(cellPos + 1, end, link)
    .setMeta("preventAutolink", true)
    .setMeta(UNLINKED, true);
}

export function spreadsheet(editor: Editor) {
  /** Shift held with the last key: paste as plain text. */
  let plain = false;
  /** Where the press that may select a cell began. */
  let press: { cellPos: number; selected: boolean } | null = null;

  const domCell = (view: EditorView, target: EventTarget | null) => {
    const element = (target as Element | null)?.closest?.("td, th");
    if (!element || !view.dom.contains(element)) return null;
    return cellContext(view.state.doc.resolve(view.posAtDOM(element, 0)));
  };

  return new Plugin<Session | null>({
    key: spreadsheetKey,
    state: {
      init: () => null,
      apply: (tr, session, before, state) =>
        sessionAfter(tr, session, before, state),
    },
    // Yjs puts the selection back as a caret: put the cells back.
    appendTransaction(transactions, before, state) {
      const unlinked = dropLink(editor, transactions, before, state);
      if (unlinked) return unlinked;
      const was = before.selection;
      if (
        !(was instanceof CellSelection) ||
        state.selection instanceof CellSelection ||
        !transactions.some((tr) => tr.getMeta("y-sync$"))
      ) {
        return null;
      }
      const anchor = refindCell(before.doc, state.doc, was.$anchorCell.pos);
      const head = refindCell(before.doc, state.doc, was.$headCell.pos);
      if (anchor !== null && head !== null) {
        const $anchor = state.doc.resolve(anchor);
        const $head = state.doc.resolve(head);
        if ($anchor.start(-1) === $head.start(-1)) {
          return state.tr.setSelection(new CellSelection($anchor, $head));
        }
      }
      // The cells are gone: a bare caret, so that no key acts on others.
      if (state.selection.empty) return null;
      const $from = state.doc.resolve(state.selection.from);
      return state.tr.setSelection(Selection.near($from));
    },
    props: {
      decorations,
      handleDOMEvents: {
        keydown(_view, event) {
          // Shift+Insert is the ordinary paste on Windows and Linux.
          plain = event.shiftKey && event.key !== "Insert";
          return false;
        },
        keyup(_view, event) {
          plain = event.shiftKey;
          return false;
        },
        blur() {
          plain = false;
          return false;
        },
        mousedown(view, event) {
          const context = domCell(view, event.target);
          const { selection } = view.state;
          press = context && {
            cellPos: context.cellPos,
            selected:
              selection instanceof CellSelection
                ? oneCell(selection) &&
                  selection.$anchorCell.pos === context.cellPos
                : cellContext(selection.$from)?.cellPos === context.cellPos,
          };
          return false;
        },
        copy: (view, event) => copy(editor, view, event, false),
        cut: (view, event) => copy(editor, view, event, true),
        compositionstart(view) {
          const { selection } = view.state;
          if (selection instanceof CellSelection && view.editable) {
            edit(view, selection.$anchorCell.pos, "replace", true);
          }
          return false;
        },
        compositionend(view) {
          if (spreadsheetKey.getState(view.state)?.unlink) {
            // The editor reads the composed words in after this event.
            setTimeout(() => {
              if (editor.isDestroyed) return;
              editor.view.dispatch(editor.state.tr.setMeta(CHECK_LINK, true));
            }, 60);
          }
          return false;
        },
      },
      handleClick(view, _pos, event) {
        const began = press;
        press = null;
        if (
          !view.editable ||
          !began ||
          // A press in the cell the person is already in places the caret.
          began.selected ||
          event.button !== 0 ||
          event.shiftKey ||
          event.metaKey ||
          event.ctrlKey ||
          event.altKey ||
          // A finger places the caret: the keyboard is the point of a tap.
          !view.dom.ownerDocument.defaultView?.matchMedia?.(
            "(hover: hover) and (pointer: fine)"
          ).matches
        ) {
          return false;
        }
        const context = domCell(view, event.target);
        if (!context || context.cellPos !== began.cellPos) return false;
        if (typeOf(context) === "text" && !isBlank(context.cell)) return false;
        selectCell(view, context.cellPos);
        view.focus();
        return true;
      },
      // A second press on a selected cell selects the same words the browser
      // already holds for it, so nothing would move without this.
      handleDoubleClick(view, _pos, event) {
        const { selection } = view.state;
        const context = domCell(view, event.target);
        if (
          !view.editable ||
          !context ||
          !(selection instanceof CellSelection) ||
          !oneCell(selection) ||
          selection.$anchorCell.pos !== context.cellPos
        ) {
          return false;
        }
        const type = typeOf(context);
        // A checkbox has nothing to edit, and two clicks must not tick it.
        if (type === "checkbox") return false;
        return type === "select" || type === "date"
          ? activate(editor, context.cellPos)
          : edit(view, context.cellPos, "end");
      },
      handleKeyDown(view, event) {
        if (!view.editable || event.isComposing) return false;
        const { selection } = view.state;
        return selection instanceof CellSelection
          ? cellKey(editor, view, selection, event)
          : caretKey(editor, view, event);
      },
      // Text that arrives with cells still selected replaces one cell only.
      handleTextInput(view, _from, _to, input) {
        const { selection } = view.state;
        if (!(selection instanceof CellSelection) || !view.editable) {
          return false;
        }
        if (!edit(view, selection.$anchorCell.pos, "replace")) return false;
        view.dispatch(view.state.tr.insertText(input).scrollIntoView());
        return true;
      },
      handlePaste: (view, event, slice) =>
        paste(editor, view, event.clipboardData, slice, plain),
    },
  });
}

export const PageTableSpreadsheet = Extension.create({
  name: "pageTableSpreadsheet",
  // Before the table's own keys and paste, and before the link extension,
  // which would turn a pasted address into a link over the selected cells.
  priority: 1001,

  addProseMirrorPlugins() {
    return [spreadsheet(this.editor)];
  },
});
