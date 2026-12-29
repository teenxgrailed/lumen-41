/**
 * The page's table nodes, one list shared by the editor, the public view and
 * the server schema. Cells carry their column's type (only on the first row);
 * the plugins that draw and keep the types run only where there is a view.
 * Nothing here imports React or touches the DOM when it loads.
 */
import { type Editor, Extension } from "@tiptap/core";
import { TableCell, TableHeader, TableKit } from "@tiptap/extension-table";

import { parseColumnOptions, parseColumnType } from "@/lib/pages/table-columns";

import { cellDisplay } from "./cell-display";
import { keepColumnTypes } from "./keep-column-types";
import { requestTable } from "./table-events";
import { cellContext } from "./table-model";
import { moveColumn, moveRow } from "./table-ops";

/** `colType` and `colOptions`, absent for a text column. */
function columnAttributes() {
  return {
    colType: {
      default: null,
      parseHTML: (element: HTMLElement) => {
        const type = parseColumnType(element.getAttribute("data-col-type"));
        return type === "text" ? null : type;
      },
      renderHTML: (attributes: Record<string, unknown>) => {
        const type = parseColumnType(attributes.colType);
        return type === "text" ? {} : { "data-col-type": type };
      },
    },
    colOptions: {
      default: null,
      parseHTML: (element: HTMLElement) => {
        try {
          const options = parseColumnOptions(
            JSON.parse(element.getAttribute("data-col-options") ?? "null")
          );
          return options.length ? options : null;
        } catch {
          return null;
        }
      },
      renderHTML: (attributes: Record<string, unknown>) => {
        const options = parseColumnOptions(attributes.colOptions);
        return options.length
          ? { "data-col-options": JSON.stringify(options) }
          : {};
      },
    },
  };
}

export const PageTableCell = TableCell.extend({
  addAttributes() {
    return { ...this.parent?.(), ...columnAttributes() };
  },
});

export const PageTableHeader = TableHeader.extend({
  addAttributes() {
    return { ...this.parent?.(), ...columnAttributes() };
  },
});

/** Move the row or column at the caret one step. False outside a table. */
function step(editor: Editor, axis: "row" | "column", by: -1 | 1) {
  const at = cellContext(editor.state.selection.$from);
  if (!at || !editor.isEditable) return false;
  if (axis === "row") moveRow(editor, at.tablePos, at.row, at.row + by);
  else moveColumn(editor, at.tablePos, at.column, at.column + by);
  return true;
}

export const PageTableColumns = Extension.create({
  name: "pageTableColumns",

  addKeyboardShortcuts() {
    return {
      "Alt-Shift-ArrowUp": () => step(this.editor, "row", -1),
      "Alt-Shift-ArrowDown": () => step(this.editor, "row", 1),
      "Alt-Shift-ArrowLeft": () => step(this.editor, "column", -1),
      "Alt-Shift-ArrowRight": () => step(this.editor, "column", 1),
      // The toolbar pattern's key: from the cell to the table bar.
      "Alt-F10": () => {
        if (!cellContext(this.editor.state.selection.$from)) return false;
        const first = this.editor.view.dom.ownerDocument.querySelector(
          ".needt-table-bar button"
        );
        (first as HTMLElement | null)?.focus();
        return !!first;
      },
      "Mod-Alt-m": () => {
        const at = cellContext(this.editor.state.selection.$from);
        if (!at || !this.editor.isEditable) return false;
        requestTable(this.editor, {
          kind: "column",
          tablePos: at.tablePos,
          row: at.row,
          column: at.column,
        });
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    return [keepColumnTypes(), cellDisplay(this.editor)];
  },
});

/** Every table extension, in place of a bare `TableKit`. */
export function pageTableExtensions({ resizable }: { resizable: boolean }) {
  return [
    TableKit.configure({
      // Narrower than this and a phone would crush the columns: it scrolls.
      table: { resizable, cellMinWidth: 96 },
      tableCell: false,
      tableHeader: false,
    }),
    PageTableCell,
    PageTableHeader,
    PageTableColumns,
  ];
}
