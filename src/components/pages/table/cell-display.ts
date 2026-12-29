/**
 * Draws typed columns over the plain text of their cells: decorations and
 * widgets only, so the document never holds anything but the words. Also the
 * keys that act on a drawn cell.
 */
import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  type EditorState,
  Plugin,
  PluginKey,
  TextSelection,
  type Transaction,
} from "@tiptap/pm/state";
import { TableMap } from "@tiptap/pm/tables";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

import {
  CHECKBOX_OFF,
  CHECKBOX_ON,
  type TableColumnSpec,
  type TableColumnType,
  matchOption,
} from "@/lib/pages/table-columns";

import {
  cellDateLabel,
  cellUrl,
  checkboxValue,
  isNumberText,
  parseCellDate,
} from "./cell-values";
import { requestTable } from "./table-events";
import {
  type CellContext,
  cellContext,
  columnSpecs,
  isHeaderRow,
  isTable,
  plainCellText,
} from "./table-model";
import { setCellText } from "./table-ops";

const TYPE_NAMES: Record<string, string> = {
  number: "Number column",
  select: "Label column",
  checkbox: "Checkbox column",
  date: "Date column",
  url: "Link column",
};

interface CellDisplayState {
  /**
   * The position of the checkbox or date cell being typed into, or null. Such
   * a cell shows its plain text until the caret leaves, so what is typed is
   * seen and "No" does not turn into a box halfway through "Not yet".
   */
  typing: number | null;
  /** Kept up to date while the page is edited; null until the first change. */
  set: DecorationSet | null;
}

export const cellDisplayKey = new PluginKey<CellDisplayState>(
  "needtCellDisplay"
);

const typingIn = (state: EditorState) =>
  cellDisplayKey.getState(state)?.typing ?? null;

/** Checkbox and date cells hide their text once drawn. */
const hidesText = (type: TableColumnType) =>
  type === "checkbox" || type === "date";

function stopTyping(view: EditorView) {
  if (typingIn(view.state) === null) return;
  view.dispatch(view.state.tr.setMeta(cellDisplayKey, { cell: null }));
}

/** The cell a widget sits in, from the widget's own position. */
function contextAt(view: EditorView, pos: number | undefined) {
  return pos === undefined ? null : cellContext(view.state.doc.resolve(pos));
}

function toggle(editor: Editor, context: CellContext) {
  const checked = checkboxValue(plainCellText(context.cell) ?? "-");
  if (checked === null) return false;
  return setCellText(
    editor,
    context.cellPos,
    checked ? CHECKBOX_OFF : CHECKBOX_ON
  );
}

function openPicker(
  editor: Editor,
  kind: "select" | "date",
  context: CellContext
) {
  stopTyping(editor.view);
  requestTable(editor, {
    kind,
    tablePos: context.tablePos,
    row: context.row,
    column: context.column,
  });
}

/** A button drawn inside a cell; the editor leaves its events alone. */
function button(
  view: EditorView,
  getPos: () => number | undefined,
  className: string,
  label: string,
  act: (context: CellContext) => void
) {
  const element = view.dom.ownerDocument.createElement("button");
  element.type = "button";
  element.className = className;
  element.tabIndex = -1;
  element.contentEditable = "false";
  element.setAttribute("aria-label", label);
  element.addEventListener("mousedown", (event) => event.preventDefault());
  element.addEventListener("click", (event) => {
    event.preventDefault();
    const context = contextAt(view, getPos());
    if (context && view.editable) act(context);
  });
  return element;
}

/** A link drawn inside a cell; it opens in a new tab. */
function anchor(view: EditorView, className: string, url: string) {
  const link = view.dom.ownerDocument.createElement("a");
  link.className = className;
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer nofollow";
  link.contentEditable = "false";
  return link;
}

const WIDGET = { stopEvent: () => true, ignoreSelection: true };

/** What one typed cell shows. */
function drawCell(
  editor: Editor,
  editable: boolean,
  out: Decoration[],
  cell: ProseMirrorNode,
  cellPos: number,
  spec: TableColumnSpec,
  title: string
) {
  const attrs: Record<string, string> = { "data-cell-type": spec.type };
  const raw = plainCellText(cell);
  if (raw === null) {
    out.push(Decoration.node(cellPos, cellPos + cell.nodeSize, attrs));
    return;
  }
  const text = raw.trim();
  const from = cellPos + 2;
  const to = from + raw.length;
  const hide = () => {
    if (to > from) {
      out.push(Decoration.inline(from, to, { class: "needt-cell-raw" }));
    }
  };
  const widget = (
    pos: number,
    side: number,
    key: string,
    build: (view: EditorView, getPos: () => number | undefined) => HTMLElement
  ) =>
    out.push(
      Decoration.widget(pos, build, {
        ...WIDGET,
        side,
        key: `${key}:${editable}:${title}`,
      })
    );
  const span = (
    view: EditorView,
    className: string,
    content: string,
    label?: string
  ) => {
    const element = view.dom.ownerDocument.createElement("span");
    element.className = className;
    element.contentEditable = "false";
    element.textContent = content;
    if (label) {
      element.setAttribute("role", "img");
      element.setAttribute("aria-label", label);
    }
    return element;
  };

  if (spec.type === "number") {
    if (text && !isNumberText(text)) attrs["data-cell-bad"] = "";
  } else if (spec.type === "checkbox") {
    const checked = checkboxValue(text);
    if (checked === null) attrs["data-cell-bad"] = "";
    else {
      attrs["data-cell-drawn"] = "";
      hide();
      widget(from, -1, `check:${checked}`, (view, getPos) => {
        if (!editable) {
          const mark = span(
            view,
            "needt-cell-check",
            "",
            `${title}: ${checked ? "checked" : "not checked"}`
          );
          mark.dataset.checked = String(checked);
          return mark;
        }
        const box = button(view, getPos, "needt-cell-check", title, (context) =>
          toggle(editor, context)
        );
        box.setAttribute("role", "checkbox");
        box.setAttribute("aria-checked", String(checked));
        box.dataset.checked = String(checked);
        return box;
      });
    }
  } else if (spec.type === "date") {
    const date = text ? parseCellDate(text) : null;
    if (text && !date) attrs["data-cell-bad"] = "";
    else if (date) {
      attrs["data-cell-drawn"] = "";
      hide();
      const label = cellDateLabel(date);
      widget(from, -1, `date:${text}`, (view, getPos) => {
        if (!editable) return span(view, "needt-cell-date", label);
        const chip = button(
          view,
          getPos,
          "needt-cell-date",
          `${title}: ${label}. Change date`,
          (context) => openPicker(editor, "date", context)
        );
        chip.textContent = label;
        return chip;
      });
    } else if (editable) {
      widget(from, 1, "date-empty", (view, getPos) => {
        const add = button(
          view,
          getPos,
          "needt-cell-add",
          `${title}: pick a date`,
          (context) => openPicker(editor, "date", context)
        );
        add.textContent = "Date";
        return add;
      });
    }
  } else if (spec.type === "select") {
    const option = matchOption(spec, text);
    if (option) {
      const start = from + (raw.length - raw.trimStart().length);
      out.push(
        Decoration.inline(start, start + text.length, {
          class: "needt-tag",
          "data-tag-color": option.color,
        })
      );
    } else if (text) attrs["data-cell-bad"] = "";
    if (editable) {
      const empty = !text;
      widget(to, 1, `pick:${empty}`, (view, getPos) => {
        const pick = button(
          view,
          getPos,
          empty ? "needt-cell-add" : "needt-cell-pick",
          `${title}: choose label`,
          (context) => openPicker(editor, "select", context)
        );
        if (empty) pick.textContent = "Label";
        return pick;
      });
    }
  } else if (spec.type === "url" && text) {
    const url = cellUrl(text);
    if (!url) attrs["data-cell-bad"] = "";
    else {
      // Autolink may already have linked the text; never nest a second link.
      const linked = cell.firstChild!.content.content.some((child) =>
        child.marks.some((mark) => mark.type.name === "link")
      );
      const scheme = /^https?:\/\//i.exec(text)?.[0] ?? "";
      // "https://" says nothing in a narrow column: hidden until editing.
      const hideScheme = () => {
        const start = from + raw.indexOf(text);
        out.push(
          Decoration.inline(start, start + scheme.length, {
            class: "needt-cell-scheme",
          })
        );
      };
      if (editable) {
        out.push(Decoration.inline(from, to, { class: "needt-cell-link" }));
        hideScheme();
        // Before the text: a widget at the end would add a line of its own.
        widget(from, -1, `open:${url}`, (view) => {
          const link = anchor(view, "needt-cell-open", url);
          link.tabIndex = -1;
          link.setAttribute("aria-label", `Open ${url}`);
          return link;
        });
      } else if (linked) {
        hideScheme();
      } else {
        attrs["data-cell-drawn"] = "";
        hide();
        widget(from, -1, `link:${text}`, (view) => {
          const link = anchor(view, "needt-cell-link", url);
          link.textContent = text.slice(scheme.length);
          return link;
        });
      }
    }
  }
  out.push(Decoration.node(cellPos, cellPos + cell.nodeSize, attrs));
}

/** What the cells of a table are drawn from, besides their own text. */
interface Frame {
  map: TableMap;
  specs: TableColumnSpec[];
  header: boolean;
  titles: string[];
  /** Rows drawn under one key stay right under an equal one. */
  key: string;
}

const frames = new WeakMap<ProseMirrorNode, Frame | null>();

/** Null when every column is text, so nothing is drawn. */
function frameOf(table: ProseMirrorNode) {
  let frame = frames.get(table);
  if (frame !== undefined) return frame;
  const specs = columnSpecs(table);
  if (specs.every((spec) => spec.type === "text")) frame = null;
  else {
    const map = TableMap.get(table);
    const header = isHeaderRow(table);
    const titles = specs.map((spec, column) =>
      spec.type === "text"
        ? ""
        : (header
            ? table.nodeAt(map.map[column])?.textContent.trim()
            : undefined) || TYPE_NAMES[spec.type].replace(" column", "")
    );
    const key = JSON.stringify([specs, titles, header]);
    frame = { map, specs, header, titles, key };
  }
  frames.set(table, frame);
  return frame;
}

interface Row {
  table: ProseMirrorNode;
  row: ProseMirrorNode;
  rowPos: number;
  /** From the start of the table's content, as `TableMap` counts. */
  offset: number;
  index: number;
}

function tableRows(doc: ProseMirrorNode) {
  const rows: Row[] = [];
  doc.descendants((table, pos) => {
    if (isTable(table)) {
      table.forEach((row, offset, index) =>
        rows.push({ table, row, offset, index, rowPos: pos + 1 + offset })
      );
    }
    return !table.isTextblock;
  });
  return rows;
}

function drawRow(
  editor: Editor,
  editable: boolean,
  out: Decoration[],
  { table, row, rowPos, offset, index }: Row
) {
  const frame = frameOf(table);
  if (!frame) return;
  row.forEach((cell, cellOffset) => {
    const column = frame.map.colCount(offset + 1 + cellOffset);
    const spec = frame.specs[column];
    if (spec.type === "text") return;
    const cellPos = rowPos + 1 + cellOffset;
    if (index === 0 && frame.header) {
      out.push(
        Decoration.node(cellPos, cellPos + cell.nodeSize, {
          "data-col-head": spec.type,
          "aria-description": TYPE_NAMES[spec.type],
        })
      );
      return;
    }
    const title = frame.titles[column];
    drawCell(editor, editable, out, cell, cellPos, spec, title);
  });
}

export function tableDecorations(
  editor: Editor,
  doc: ProseMirrorNode,
  editable: boolean
) {
  const out: Decoration[] = [];
  for (const row of tableRows(doc)) drawRow(editor, editable, out, row);
  return DecorationSet.create(doc, out);
}

/** The decorations wholly inside a node that runs from `from` to `to`. */
const inside = (set: DecorationSet, from: number, to: number) =>
  set.find(from, to).filter((item) => item.from >= from && item.to <= to);

/**
 * The editable page's decorations after a change. Rows the change did not
 * touch keep theirs, moved along; only the others are drawn again, so a
 * keystroke in a long table costs one row.
 */
function redraw(
  editor: Editor,
  old: DecorationSet,
  tr: Transaction,
  before: ProseMirrorNode
) {
  const set = old.map(tr.mapping, tr.doc);
  const back = tr.mapping.invert();
  const rows = tableRows(tr.doc);
  const changed = rows.filter(({ table, row, rowPos, index }) => {
    const was = back.map(rowPos, 1);
    const now = tr.mapping.mapResult(was, 1);
    if (now.pos !== rowPos || now.deletedAfter) return true;
    if (before.nodeAt(was) !== row) return true;
    const $was = before.resolve(was);
    return (
      ($was.index() === 0) !== (index === 0) ||
      frameOf($was.parent)?.key !== frameOf(table)?.key
    );
  });
  // Most of it changed (somebody else's edit rewrites the page): start over.
  if (changed.length * 2 > rows.length) {
    return tableDecorations(editor, tr.doc, true);
  }
  const fresh: Decoration[] = [];
  const stale = changed.flatMap((item) => {
    drawRow(editor, true, fresh, item);
    return inside(set, item.rowPos, item.rowPos + item.row.nodeSize);
  });
  return set.remove(stale).add(tr.doc, fresh);
}

/** The drawn cell the caret is in, outlined because its caret is hidden. */
function activeCell(state: EditorState, set: DecorationSet) {
  const context = cellContext(state.selection.$from);
  if (!context || !state.selection.empty) return set;
  const spec = columnSpecs(context.table)[context.column];
  if (spec.type !== "checkbox" && spec.type !== "date") return set;
  if (context.row === 0 && isHeaderRow(context.table)) return set;
  return set.add(state.doc, [
    Decoration.node(context.cellPos, context.cellPos + context.cell.nodeSize, {
      "data-cell-active": "",
    }),
  ]);
}

/** The typed cell shows its text while it is typed into, without controls. */
function asText(state: EditorState, set: DecorationSet, cellPos: number) {
  const context = cellContext(state.doc.resolve(cellPos + 2));
  if (!context) return set;
  const spec = columnSpecs(context.table)[context.column];
  const text = (plainCellText(context.cell) ?? "").trim();
  const bad =
    spec.type === "checkbox"
      ? checkboxValue(text) === null
      : !!text && !parseCellDate(text);
  const end = cellPos + context.cell.nodeSize;
  return set.remove(inside(set, cellPos, end)).add(state.doc, [
    Decoration.node(cellPos, end, {
      "data-cell-type": spec.type,
      ...(bad ? { "data-cell-bad": "" } : {}),
    }),
  ]);
}

/**
 * The typed body cell at the caret, with what it holds. Selected cells are not
 * a caret: the table deletes and pastes those itself.
 */
function typedCell(view: EditorView) {
  const { selection } = view.state;
  if (!view.editable || !(selection instanceof TextSelection)) return null;
  if (!selection.$from.sameParent(selection.$to)) return null;
  const context = cellContext(selection.$from);
  if (!context) return null;
  if (context.row === 0 && isHeaderRow(context.table)) return null;
  const spec = columnSpecs(context.table)[context.column];
  const raw = plainCellText(context.cell);
  if (spec.type === "text" || raw === null) return null;
  const text = raw.trim();
  const typing = typingIn(view.state) === context.cellPos;
  // "Drawn" cells hide their text.
  const drawn =
    !typing &&
    ((spec.type === "checkbox" && !!text && checkboxValue(text) !== null) ||
      (spec.type === "date" && !!parseCellDate(text)));
  return { context, spec, raw, text, typing, drawn };
}

/** The caret is in a checkbox or date cell that shows a drawing, not its text. */
export const caretInDrawnCell = (view: EditorView) => !!typedCell(view)?.drawn;

/** The cell being typed into once `tr` is applied. */
function typingAfter(
  tr: Transaction,
  typing: number | null,
  state: EditorState
) {
  const meta = tr.getMeta(cellDisplayKey) as
    | { cell: number | null }
    | undefined;
  if (meta) return meta.cell;
  // A phone keyboard or input method writes straight into the page.
  const composing = tr.docChanged && tr.getMeta("composition") !== undefined;
  if (!composing && typing === null) return null;
  const context = cellContext(state.selection.$from);
  if (!context) return null;
  if (composing) {
    const spec = columnSpecs(context.table)[context.column];
    return hidesText(spec.type) ? context.cellPos : null;
  }
  // Somebody else's change rewrites the whole page: follow the caret.
  if (tr.getMeta("y-sync$")) return context.cellPos;
  return typing !== null && context.cellPos === tr.mapping.map(typing)
    ? context.cellPos
    : null;
}

export function cellDisplay(editor: Editor) {
  const cache = new WeakMap<ProseMirrorNode, Map<boolean, DecorationSet>>();
  const drawn = (doc: ProseMirrorNode, editable: boolean) => {
    let entry = cache.get(doc);
    if (!entry) cache.set(doc, (entry = new Map()));
    let set = entry.get(editable);
    if (!set) {
      set = tableDecorations(editor, doc, editable);
      entry.set(editable, set);
    }
    return set;
  };
  return new Plugin<CellDisplayState>({
    key: cellDisplayKey,
    state: {
      init: () => ({ typing: null, set: null }),
      apply(tr, value, before, state) {
        const typing = typingAfter(tr, value.typing, state);
        let { set } = value;
        if (tr.docChanged) {
          set = editor.isEditable
            ? redraw(editor, set ?? drawn(before.doc, true), tr, before.doc)
            : null;
        }
        return { typing, set };
      },
    },
    props: {
      decorations(state) {
        if (!editor.isEditable) return drawn(state.doc, false);
        const set =
          cellDisplayKey.getState(state)?.set ?? drawn(state.doc, true);
        const typing = typingIn(state);
        return typing === null
          ? activeCell(state, set)
          : asText(state, set, typing);
      },
      handleDOMEvents: {
        blur(view) {
          stopTyping(view);
          return false;
        },
      },
      handleKeyDown(view, event) {
        const at = typedCell(view);
        if (!at || event.isComposing) return false;
        const { context, spec, text, typing, drawn } = at;
        const plain = !event.ctrlKey && !event.metaKey && !event.shiftKey;
        if (!plain) return false;
        const enter = event.key === "Enter" && !event.altKey;
        const space = event.key === " " && !event.altKey;
        const open = event.altKey && event.key === "ArrowDown";
        // Enter after typing a value that fits draws it.
        const fits =
          spec.type === "checkbox"
            ? checkboxValue(text) !== null
            : spec.type === "date" && !!parseCellDate(text);
        if (typing && enter && fits) {
          stopTyping(view);
          return true;
        }
        if (spec.type === "checkbox") {
          if (!typing && (enter || space) && checkboxValue(text) !== null) {
            return toggle(editor, context);
          }
        } else if (spec.type === "date") {
          if (open || (!typing && (enter || space) && (drawn || !text))) {
            openPicker(editor, "date", context);
            return true;
          }
        } else if (spec.type === "select") {
          if (open || (enter && (!text || matchOption(spec, text)))) {
            openPicker(editor, "select", context);
            return true;
          }
        } else if (spec.type === "url") {
          const url = cellUrl(text);
          if (url && event.altKey && event.key === "Enter") {
            window.open(url, "_blank", "noopener,noreferrer");
            return true;
          }
        }
        if (drawn && (event.key === "Backspace" || event.key === "Delete")) {
          return setCellText(editor, context.cellPos, "");
        }
        return false;
      },
      handleTextInput(view, from, to, input) {
        const at = typedCell(view);
        if (!at || view.composing || !hidesText(at.spec.type)) return false;
        const { cellPos } = at.context;
        // Right after a click the editor's caret can still be in the cell
        // before it: never replace a value the text is not going into.
        const cellEnd = cellPos + at.context.cell.nodeSize;
        if (from <= cellPos || to >= cellEnd) return false;
        // Typing over a drawn value replaces it, as in a spreadsheet.
        const start = at.drawn ? cellPos + 2 : from;
        const end = at.drawn ? cellPos + 2 + at.raw.length : to;
        const tr = view.state.tr.insertText(input, start, end);
        view.dispatch(
          tr
            .setSelection(TextSelection.create(tr.doc, start + input.length))
            .setMeta(cellDisplayKey, { cell: cellPos })
            .scrollIntoView()
        );
        return true;
      },
      handlePaste(view, _event, slice) {
        // Cells paste as cells. Anything else replaces a drawn value.
        if (slice?.content.firstChild?.type.spec.tableRole) return false;
        const at = typedCell(view);
        if (at?.drawn) {
          const start = at.context.cellPos + 2;
          view.dispatch(
            view.state.tr.setSelection(
              TextSelection.create(view.state.doc, start, start + at.raw.length)
            )
          );
        }
        return false;
      },
    },
  });
}
