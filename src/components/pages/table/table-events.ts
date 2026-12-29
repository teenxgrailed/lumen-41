/**
 * The page asks for a table menu or a cell picker with a DOM event on the
 * editor, so the schema and the drawing stay free of React.
 */
import type { Editor } from "@tiptap/core";

export type TableRequestKind = "row" | "column" | "select" | "date";

export interface TableRequest {
  kind: TableRequestKind;
  tablePos: number;
  row: number;
  column: number;
}

export const TABLE_REQUEST_EVENT = "needt-table-request";

export function requestTable(editor: Editor, request: TableRequest) {
  editor.view.dom.dispatchEvent(
    new CustomEvent<TableRequest>(TABLE_REQUEST_EVENT, {
      detail: request,
      bubbles: true,
    })
  );
}
