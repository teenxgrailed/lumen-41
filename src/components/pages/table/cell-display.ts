/**
 * Draws typed columns over the plain text of their cells: decorations and
 * widgets only, so the document never holds anything but the words. Also the
 * keys that act on a drawn cell.
 */
import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey } from "@tiptap/pm/state";
import { TableMap } from "@tiptap/pm/tables";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

import {
  CHECKBOX_OFF,
  CHECKBOX_ON,
  type TableColumnSpec,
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

function drawTable(
  editor: Editor,
  editable: boolean,
  out: Decoration[],
  table: ProseMirrorNode,
  tablePos: number
) {
  const specs = columnSpecs(table);
  if (specs.every((spec) => spec.type === "text")) return;
  const map = TableMap.get(table);
  const header = isHeaderRow(table);
  const seen = new Set<number>();
  for (let row = 0; row < map.height; row += 1) {
    for (let column = 0; column < map.width; column += 1) {
      const offset = map.map[row * map.width + column];
      if (seen.has(offset)) continue;
      seen.add(offset);
      const spec = specs[column];
      if (spec.type === "text") continue;
      const cell = table.nodeAt(offset)!;
      const cellPos = tablePos + 1 + offset;
      if (row === 0 && header) {
        out.push(
          Decoration.node(cellPos, cellPos + cell.nodeSize, {
            "data-col-head": spec.type,
            "aria-description": TYPE_NAMES[spec.type],
          })
        );
        continue;
      }
      const title =
        (header
          ? table.nodeAt(map.map[column])?.textContent.trim()
          : undefined) || TYPE_NAMES[spec.type].replace(" column", "");
      drawCell(editor, editable, out, cell, cellPos, spec, title);
    }
  }
}

export function tableDecorations(
  editor: Editor,
  doc: ProseMirrorNode,
  editable: boolean
) {
  const out: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (isTable(node)) drawTable(editor, editable, out, node, pos);
    return !node.isTextblock;
  });
  return DecorationSet.create(doc, out);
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

/** The typed body cell at the caret, with what it holds. */
function typedCell(view: EditorView) {
  if (!view.editable) return null;
  const context = cellContext(view.state.selection.$from);
  if (!context) return null;
  if (context.row === 0 && isHeaderRow(context.table)) return null;
  const spec = columnSpecs(context.table)[context.column];
  const raw = plainCellText(context.cell);
  if (spec.type === "text" || raw === null) return null;
  const text = raw.trim();
  // "Drawn" cells hide their text, so typing into them would be blind.
  const drawn =
    (spec.type === "checkbox" && !!text && checkboxValue(text) !== null) ||
    (spec.type === "date" && !!parseCellDate(text));
  return { context, spec, text, drawn };
}

export const cellDisplayKey = new PluginKey("needtCellDisplay");

export function cellDisplay(editor: Editor) {
  const cache = new WeakMap<ProseMirrorNode, Map<boolean, DecorationSet>>();
  return new Plugin({
    key: cellDisplayKey,
    props: {
      decorations(state) {
        const editable = editor.isEditable;
        let entry = cache.get(state.doc);
        if (!entry) cache.set(state.doc, (entry = new Map()));
        let set = entry.get(editable);
        if (!set) {
          set = tableDecorations(editor, state.doc, editable);
          entry.set(editable, set);
        }
        return editable ? activeCell(state, set) : set;
      },
      handleKeyDown(view, event) {
        const at = typedCell(view);
        if (!at || event.isComposing) return false;
        const { context, spec, text, drawn } = at;
        const plain = !event.ctrlKey && !event.metaKey && !event.shiftKey;
        if (!plain) return false;
        const enter = event.key === "Enter" && !event.altKey;
        const space = event.key === " " && !event.altKey;
        const open = event.altKey && event.key === "ArrowDown";
        if (spec.type === "checkbox") {
          if ((enter || space) && checkboxValue(text) !== null) {
            return toggle(editor, context);
          }
        } else if (spec.type === "date") {
          if (open || ((enter || space) && (drawn || !text))) {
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
      handleTextInput(view) {
        return typedCell(view)?.drawn ?? false;
      },
      handlePaste(view) {
        return typedCell(view)?.drawn ?? false;
      },
    },
  });
}
