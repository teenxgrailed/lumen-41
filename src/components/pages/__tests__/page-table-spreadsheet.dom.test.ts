/**
 * @jest-environment jsdom
 *
 * Spreadsheet habits in page tables: selecting a cell, keys, copy and paste
 * with Excel and Google Sheets, the fill handle's series, fill down, one undo
 * step each, and a second editor on the same page.
 */
import { Editor, type JSONContent } from "@tiptap/core";
import Collaboration from "@tiptap/extension-collaboration";
import { CellSelection, TableMap } from "@tiptap/pm/tables";
import { yUndoPluginKey } from "@tiptap/y-tiptap";
import * as Y from "yjs";

import {
  convertCell,
  plainNumber,
  readDate,
} from "@/components/pages/table/cell-convert";
import {
  htmlGrid,
  looksTabular,
  parseTsv,
  textGrid,
  toTsv,
} from "@/components/pages/table/clipboard";
import { fillLine } from "@/components/pages/table/fill-series";
import { spreadsheetKey } from "@/components/pages/table/spreadsheet";
import {
  TABLE_NOTICE_EVENT,
  TABLE_REQUEST_EVENT,
} from "@/components/pages/table/table-events";
import {
  fillFrom,
  fillToNeighbour,
  selectedRect,
} from "@/components/pages/table/table-write";

import { pageEditorExtensions } from "@/lib/pages/page-editor-schema";
import { TABLE_MAX_COLUMNS } from "@/lib/pages/table-data";

import { EXCEL_HTML, SHEETS_HTML } from "./fixtures/spreadsheet-clipboard";

/* ───────── documents ───────── */

const cell = (text: string, type = "tableCell", attrs = {}) => ({
  type,
  attrs,
  content: [
    {
      type: "paragraph",
      content: text ? [{ type: "text", text }] : undefined,
    },
  ],
});

interface Column {
  name: string;
  colType?: string;
  colOptions?: { label: string; color: string }[];
}

function table(columns: (string | Column)[], ...rows: string[][]): JSONContent {
  return {
    type: "doc",
    content: [
      {
        type: "table",
        content: [
          {
            type: "tableRow",
            content: columns.map((column) => {
              const { name, ...attrs } =
                typeof column === "string" ? { name: column } : column;
              return cell(name, "tableHeader", attrs);
            }),
          },
          ...rows.map((values) => ({
            type: "tableRow",
            content: values.map((value) => cell(value)),
          })),
        ],
      },
      { type: "paragraph" },
    ],
  };
}

const TYPED: Column[] = [
  { name: "Item" },
  { name: "Price", colType: "number" },
  { name: "Sold", colType: "checkbox" },
  { name: "Listed", colType: "date" },
  {
    name: "Status",
    colType: "select",
    colOptions: [{ label: "New", color: "navy" }],
  },
];

const stock = () =>
  table(
    TYPED,
    ["Jacket", "45", "No", "2026-12-29", "New"],
    ["Jeans", "60", "Yes", "", ""],
    ["Cap", "", "", "", ""]
  );

/* ───────── editors ───────── */

const editors: Editor[] = [];
let finePointer = true;

beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: finePointer && query.includes("pointer: fine"),
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
  // ProseMirror measures the caret when it scrolls to it; jsdom cannot.
  const rect = () =>
    ({ top: 0, right: 0, bottom: 0, left: 0, width: 0, height: 0 }) as DOMRect;
  Range.prototype.getBoundingClientRect = rect;
  Range.prototype.getClientRects = () =>
    Object.assign([], { item: () => null }) as unknown as DOMRectList;
});

afterEach(() => {
  editors.splice(0).forEach((editor) => editor.destroy());
  document.body.innerHTML = "";
  finePointer = true;
});

function make(content: JSONContent | null, doc?: Y.Doc) {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const editor = new Editor({
    element,
    extensions: doc
      ? [...pageEditorExtensions, Collaboration.configure({ document: doc })]
      : pageEditorExtensions,
    ...(content && !doc ? { content } : {}),
  });
  if (content && doc) editor.commands.setContent(content);
  editors.push(editor);
  return editor;
}

/** Two editors on one page, with the network between them held back. */
function pair(content: JSONContent) {
  const a = new Y.Doc();
  const b = new Y.Doc();
  const first = make(content, a);
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  const second = make(null, b);
  const sync = () => {
    const fromA = Y.encodeStateAsUpdate(a, Y.encodeStateVector(b));
    const fromB = Y.encodeStateAsUpdate(b, Y.encodeStateVector(a));
    Y.applyUpdate(b, fromA);
    Y.applyUpdate(a, fromB);
  };
  return { first, second, sync };
}

const tableOf = (editor: Editor) => editor.state.doc.firstChild!;

const grid = (editor: Editor) =>
  tableOf(editor).content.content.map((row) =>
    row.content.content.map((c) => c.textContent)
  );

function cellPos(editor: Editor, row: number, column: number) {
  const node = tableOf(editor);
  const map = TableMap.get(node);
  return 1 + map.map[row * map.width + column];
}

function select(
  editor: Editor,
  row: number,
  column: number,
  toRow = row,
  toColumn = column
) {
  editor.view.dispatch(
    editor.state.tr.setSelection(
      CellSelection.create(
        editor.state.doc,
        cellPos(editor, row, column),
        cellPos(editor, toRow, toColumn)
      )
    )
  );
}

function caret(editor: Editor, row: number, column: number) {
  const pos = cellPos(editor, row, column);
  const node = editor.state.doc.nodeAt(pos)!;
  editor.commands.setTextSelection(pos + node.nodeSize - 2);
}

/** The selection as "cells r,c r,c" or "caret r,c". */
function where(editor: Editor) {
  const { selection, doc } = editor.state;
  const map = TableMap.get(tableOf(editor));
  const at = (pos: number) => {
    const rect = map.findCell(pos - 1);
    return `${rect.top},${rect.left}`;
  };
  if (selection instanceof CellSelection) {
    return `cells ${at(selection.$anchorCell.pos)} ${at(selection.$headCell.pos)}`;
  }
  const $from = doc.resolve(selection.from);
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.spec.tableRole?.endsWith("cell")) {
      return `caret ${at($from.before(depth))}`;
    }
  }
  return "outside";
}

/** True when the editor kept the key to itself. */
function press(editor: Editor, key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, ...init });
  return !!editor.view.someProp("handleKeyDown", (handle) =>
    handle(editor.view, event)
  );
}

/** Typing as the browser does it: over the selection the editor left. */
function type(editor: Editor, text: string) {
  for (const char of text) {
    if (editor.state.selection instanceof CellSelection) press(editor, char);
    const { from, to } = editor.state.selection;
    const handled = editor.view.someProp("handleTextInput", (handle) =>
      handle(editor.view, from, to, char, () =>
        editor.state.tr.insertText(char, from, to)
      )
    );
    if (!handled) {
      editor.view.dispatch(editor.state.tr.insertText(char, from, to));
    }
  }
}

function clipboard(data: Record<string, string> = {}) {
  const store = new Map(Object.entries(data));
  return {
    store,
    getData: (kind: string) => store.get(kind) ?? "",
    setData: (kind: string, value: string) => void store.set(kind, value),
    clearData: () => store.clear(),
    items: [],
    files: [],
  };
}

function paste(editor: Editor, data: { html?: string; text?: string }) {
  const clipboardData = clipboard({
    ...(data.html ? { "text/html": data.html } : {}),
    ...(data.text ? { "text/plain": data.text } : {}),
  });
  const event = Object.assign(new Event("paste"), {
    clipboardData,
  }) as unknown as ClipboardEvent;
  if (data.html) editor.view.pasteHTML(data.html, event);
  else editor.view.pasteText(data.text ?? "", event);
}

function copy(editor: Editor, kind: "copy" | "cut" = "copy") {
  const clipboardData = clipboard();
  const event = Object.assign(
    new Event(kind, { bubbles: true, cancelable: true }),
    { clipboardData }
  );
  editor.view.dom.dispatchEvent(event);
  return clipboardData.store;
}

/** An HTML table as a spreadsheet writes one. */
const excel = (rows: string[][]) =>
  `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><body><table><!--StartFragment-->${rows
    .map((row) => `<tr>${row.map((v) => `<td>${v}</td>`).join("")}</tr>`)
    .join("")}<!--EndFragment--></table></body></html>`;

function click(editor: Editor, row: number, column: number) {
  const plugin = spreadsheetKey.get(editor.state)!;
  const target = editor.view.nodeDOM(cellPos(editor, row, column)) as Element;
  plugin.props.handleDOMEvents!.mousedown!.call(plugin, editor.view, {
    target,
  } as unknown as MouseEvent);
  return !!plugin.props.handleClick!.call(
    plugin,
    editor.view,
    cellPos(editor, row, column) + 2,
    { target, button: 0 } as unknown as MouseEvent
  );
}

const events = (editor: Editor, name: string) => {
  const seen: unknown[] = [];
  editor.view.dom.addEventListener(name, (event) =>
    seen.push((event as CustomEvent).detail)
  );
  return seen;
};

/* ───────── selecting ───────── */

describe("a click", () => {
  it("selects an empty cell and a value, and leaves words to the caret", () => {
    const editor = make(stock());
    expect(click(editor, 3, 1)).toBe(true);
    expect(where(editor)).toBe("cells 3,1 3,1");
    expect(click(editor, 1, 1)).toBe(true);
    expect(where(editor)).toBe("cells 1,1 1,1");
    // A header, a text cell: the editor places the caret as it always did.
    expect(click(editor, 0, 0)).toBe(false);
    expect(click(editor, 1, 0)).toBe(false);
  });

  it("places the caret on the second click, which starts an edit", () => {
    const editor = make(stock());
    click(editor, 1, 1);
    expect(click(editor, 1, 1)).toBe(false);
    caret(editor, 1, 1);
    expect(spreadsheetKey.getState(editor.state)).not.toBeNull();
    type(editor, "0");
    expect(press(editor, "Enter")).toBe(true);
    expect(where(editor)).toBe("cells 2,1 2,1");
    expect(grid(editor)[1][1]).toBe("450");
  });

  it("edits at the end on a double click, or opens the cell's picker", () => {
    const editor = make(stock());
    const requests = events(editor, TABLE_REQUEST_EVENT);
    const twice = (row: number, column: number) => {
      const plugin = spreadsheetKey.get(editor.state)!;
      const target = editor.view.nodeDOM(cellPos(editor, row, column));
      return !!plugin.props.handleDoubleClick!.call(plugin, editor.view, 0, {
        target,
      } as unknown as MouseEvent);
    };
    click(editor, 1, 1);
    expect(twice(1, 1)).toBe(true);
    type(editor, "7");
    expect(grid(editor)[1][1]).toBe("457");
    click(editor, 1, 4);
    expect(twice(1, 4)).toBe(true);
    expect(requests).toMatchObject([{ kind: "select", row: 1, column: 4 }]);
  });

  it("never selects for a finger", () => {
    finePointer = false;
    const editor = make(stock());
    expect(click(editor, 3, 1)).toBe(false);
  });
});

describe("keys on a selected cell", () => {
  it("types over the value, then Enter moves down", () => {
    const editor = make(stock());
    select(editor, 1, 1);
    type(editor, "99");
    expect(grid(editor)[1][1]).toBe("99");
    press(editor, "Enter");
    expect(where(editor)).toBe("cells 2,1 2,1");
    type(editor, "7");
    press(editor, "Tab");
    expect(where(editor)).toBe("cells 2,2 2,2");
    expect(grid(editor)[2][1]).toBe("7");
  });

  it("puts the old cell back on Escape, marks and all, in one undo step", () => {
    const editor = make(stock());
    caret(editor, 1, 0);
    editor
      .chain()
      .setTextSelection({
        from: cellPos(editor, 1, 0) + 2,
        to: cellPos(editor, 1, 0) + 8,
      })
      .setMark("bold")
      .run();
    const before = editor.getJSON();
    select(editor, 1, 0);
    type(editor, "Coat");
    expect(grid(editor)[1][0]).toBe("Coat");
    expect(press(editor, "Escape")).toBe(true);
    expect(editor.getJSON()).toEqual(before);
    expect(where(editor)).toBe("cells 1,0 1,0");
    // A second Escape is not ours.
    expect(press(editor, "Escape")).toBe(false);
  });

  it("selects the cell on Escape from written text", () => {
    const editor = make(stock());
    caret(editor, 1, 0);
    // A plain caret keeps Enter and the arrows as text keys.
    expect(spreadsheetKey.getState(editor.state)).toBeNull();
    press(editor, "Escape");
    expect(where(editor)).toBe("cells 1,0 1,0");
  });

  it("moves with the arrows, out of the table past its edge", () => {
    const editor = make(stock());
    select(editor, 1, 1);
    press(editor, "ArrowRight");
    press(editor, "ArrowDown");
    expect(where(editor)).toBe("cells 2,2 2,2");
    press(editor, "ArrowLeft");
    press(editor, "ArrowUp");
    expect(where(editor)).toBe("cells 1,1 1,1");
    press(editor, "ArrowDown", { shiftKey: true });
    press(editor, "ArrowRight", { shiftKey: true });
    expect(where(editor)).toBe("cells 1,1 2,2");
    select(editor, 3, 0);
    press(editor, "ArrowDown");
    expect(where(editor)).toBe("outside");
  });

  it("clears a range with Delete as one undo step", () => {
    const editor = make(stock(), new Y.Doc());
    const before = grid(editor);
    select(editor, 1, 0, 2, 1);
    expect(press(editor, "Delete")).toBe(true);
    expect(grid(editor).slice(1, 3)).toEqual([
      ["", "", "No", "2026-12-29", "New"],
      ["", "", "Yes", "", ""],
    ]);
    editor.commands.undo();
    expect(grid(editor)).toEqual(before);
  });

  it("still deletes a table that is wholly selected and empty", () => {
    const editor = make(table(["", ""], ["", ""]));
    select(editor, 0, 0, 1, 1);
    press(editor, "Backspace");
    expect(editor.state.doc.firstChild!.type.name).toBe("paragraph");
  });

  it("toggles a checkbox, opens the pickers and edits with F2", () => {
    const editor = make(stock());
    const requests = events(editor, TABLE_REQUEST_EVENT);
    select(editor, 1, 2);
    press(editor, " ");
    expect(grid(editor)[1][2]).toBe("Yes");
    press(editor, "Enter");
    expect(grid(editor)[1][2]).toBe("No");
    expect(where(editor)).toBe("cells 1,2 1,2");
    select(editor, 1, 4);
    press(editor, "Enter");
    select(editor, 1, 3);
    press(editor, "ArrowDown", { altKey: true });
    expect(requests).toMatchObject([
      { kind: "select", row: 1, column: 4 },
      { kind: "date", row: 1, column: 3 },
    ]);
    select(editor, 1, 0);
    press(editor, "F2");
    type(editor, "s");
    expect(grid(editor)[1][0]).toBe("Jackets");
  });

  it("writes what was typed the column's way", () => {
    const editor = make(stock());
    select(editor, 2, 3);
    type(editor, "1.2.2027");
    press(editor, "Enter");
    select(editor, 2, 4);
    type(editor, "new");
    press(editor, "Enter");
    expect(grid(editor)[2].slice(3)).toEqual(["2027-02-01", "New"]);
  });

  it("adds a row with Tab from the last cell", () => {
    const editor = make(table(["A", "B"], ["1", "2"]));
    select(editor, 1, 1);
    press(editor, "Tab");
    expect(grid(editor)).toHaveLength(3);
    expect(where(editor)).toBe("cells 2,0 2,0");
    press(editor, "Tab", { shiftKey: true });
    expect(where(editor)).toBe("cells 1,1 1,1");
  });

  it("leaves browser and system chords alone", () => {
    const editor = make(stock());
    select(editor, 1, 1);
    // Asked of this plugin alone: the editor has bold, undo and so on.
    const ours = (key: string, init: KeyboardEventInit) => {
      const plugin = spreadsheetKey.get(editor.state)!;
      return !!plugin.props.handleKeyDown!.call(
        plugin,
        editor.view,
        new KeyboardEvent("keydown", { key, ...init })
      );
    };
    for (const key of ["b", "c", "v", "x", "z", "a", "r", "l", "t", "w"]) {
      expect(ours(key, { metaKey: true })).toBe(false);
      expect(ours(key, { ctrlKey: true })).toBe(false);
    }
    expect(ours("ArrowLeft", { metaKey: true })).toBe(false);
    expect(ours("ArrowLeft", { altKey: true })).toBe(false);
    // Ctrl+D with a caret stays the system's forward delete.
    caret(editor, 1, 0);
    expect(press(editor, "d", { ctrlKey: true })).toBe(false);
  });

  it("marks the ring on one cell and the frame on a range", () => {
    const editor = make(stock());
    const marked = (name: string) =>
      editor.view.dom.querySelectorAll(`.${name}`).length;
    select(editor, 1, 1);
    expect(marked("needt-sel-single")).toBe(1);
    select(editor, 1, 1, 3, 2);
    expect(marked("needt-sel-single")).toBe(0);
    expect(marked("needt-sel-t")).toBe(2);
    expect(marked("needt-sel-l")).toBe(3);
    expect(marked("needt-sel-active")).toBe(1);
  });
});

/* ───────── reading the clipboard ───────── */

describe("tab separated text", () => {
  it("keeps quoted tabs, new lines and quotes", () => {
    expect(
      parseTsv('a\tb\r\n"first\nsecond"\t"has\ta tab"\r\n"says ""neat"""\t\r\n')
    ).toEqual([
      ["a", "b"],
      ["first\nsecond", "has\ta tab"],
      ['says "neat"', ""],
    ]);
  });

  it("takes a quote that never closes as a character", () => {
    expect(parseTsv('"12 inch\t5')).toEqual([['"12 inch', "5"]]);
    expect(parseTsv('"a" b\tc')).toEqual([['"a" b', "c"]]);
  });

  it("writes what it reads", () => {
    const rows = [
      ["plain", "two\nlines", "a\ttab"],
      ['"quoted"', "", "x"],
    ];
    expect(parseTsv(toTsv(rows))).toEqual(rows);
  });

  it("does not take indented lines for a table", () => {
    expect(looksTabular(textGrid("\tif x:\n\t\treturn")!)).toBe(false);
    expect(looksTabular(textGrid("a\tb")!)).toBe(false);
    expect(looksTabular(textGrid("a\tb\nc\td")!)).toBe(true);
  });
});

describe("spreadsheet HTML", () => {
  it("reads Excel's, merged caption included", () => {
    const read = htmlGrid(EXCEL_HTML)!;
    expect(read.spreadsheet).toBe(true);
    const texts = read.cells.map((row) => row.map((c) => c.text));
    expect(texts).toHaveLength(7);
    expect(texts[0]).toEqual(["Table 1. Solvent properties", "", ""]);
    expect(texts[2]).toEqual(["CH2Cl2", "39.6", "##"]);
    expect(texts[6]).toEqual(["a Densities at 20 °C.", "", ""]);
  });

  it("reads Google Sheets', with the values behind the words", () => {
    const read = htmlGrid(SHEETS_HTML)!;
    expect(read.spreadsheet).toBe(true);
    expect(read.cells[0].map((c) => c.raw)).toEqual([true, 36716, undefined]);
    expect(read.cells[1][0]).toMatchObject({ text: "FALSE", raw: false });
    expect(convertCell(read.cells[0][1], "date")).toBe("2000-07-09");
    expect(read.cells[1][2].text).toContain("'Format' > ");
  });

  it("takes only words and safe addresses from hostile markup", () => {
    const read = htmlGrid(
      excel([
        [
          '<script>window.pwned = 1</script><img src="x" onerror="window.pwned = 1">ok',
          '<a href="javascript:alert(1)">bad</a>',
          '<a href="https://needt.app/x">good</a><style>td{}</style>',
          "one<br>\n   two",
        ],
      ])
    )!;
    expect(read.cells[0].map((c) => [c.text, c.link])).toEqual([
      ["ok", undefined],
      ["bad", undefined],
      ["good", "https://needt.app/x"],
      ["one\ntwo", undefined],
    ]);
    expect((window as unknown as { pwned?: number }).pwned).toBeUndefined();
  });

  it("leaves prose with a table in it to the editor", () => {
    expect(
      htmlGrid("<p>Intro</p><table><tr><td>1</td></tr></table>")
    ).toBeNull();
    expect(htmlGrid("<p>no table</p>")).toBeNull();
  });

  it("cuts what a table cannot hold", () => {
    const wide = htmlGrid(
      excel([Array.from({ length: TABLE_MAX_COLUMNS + 5 }, () => "x")])
    )!;
    expect(wide.cells[0]).toHaveLength(TABLE_MAX_COLUMNS);
    expect(wide.clipped).toBe(true);
    const spans = htmlGrid(
      '<table><tr><td colspan="100000" rowspan="100000">x</td></tr></table>'
    )!;
    expect(spans.cells).toHaveLength(1);
  });
});

describe("values for typed columns", () => {
  it("reads numbers however they are grouped", () => {
    expect(
      ["1'234.50", "1’234.50", "1,5", "1,234", "1.234,5", "12", "CHF 5"].map(
        plainNumber
      )
    ).toEqual(["1234.50", "1234.50", "1.5", "1234", "1234.5", "12", null]);
    expect(convertCell({ text: "CHF 1'234.50" }, "number")).toBe(
      "CHF 1'234.50"
    );
  });

  it("reads dates, and never guesses day against month", () => {
    expect(
      [
        "29.12.2026",
        "2.1.27",
        "2026-12-29",
        "29/12/2026",
        "12/29/2026",
        "29-Dec-26",
        "29. Dezember 2026",
        "December 29, 2026",
      ].map((text) => readDate(text))
    ).toEqual([
      "2026-12-29",
      "2027-01-02",
      "2026-12-29",
      "2026-12-29",
      "2026-12-29",
      "2026-12-29",
      "2026-12-29",
      "2026-12-29",
    ]);
    expect(readDate("03/04/2026")).toBeNull();
    expect(readDate("03/04/2026", 46085)).toBe("2026-03-04");
    expect(readDate("31.02.2026")).toBeNull();
    expect(readDate("soon", 46085)).toBeNull();
    expect(convertCell({ text: "03/04/2026" }, "date")).toBe("03/04/2026");
  });

  it("reads TRUE and FALSE", () => {
    expect(
      ["TRUE", "false", "WAHR", "x", "maybe"].map((text) =>
        convertCell({ text }, "checkbox")
      )
    ).toEqual(["Yes", "No", "Yes", "Yes", "maybe"]);
  });
});

/* ───────── paste and copy ───────── */

describe("pasting a block", () => {
  it("fills from the selected cell, converting and growing the table", () => {
    const editor = make(stock(), new Y.Doc());
    const before = grid(editor);
    select(editor, 2, 1);
    paste(editor, {
      html: excel([
        ["1'234.50", "TRUE", "29.12.2026", "new", "extra"],
        ["1,5", "FALSE", "soon", "Reserved", ""],
        ["x", "", "", "", ""],
      ]),
    });
    expect(grid(editor).slice(2)).toEqual([
      ["Jeans", "1234.50", "Yes", "2026-12-29", "New", "extra"],
      ["Cap", "1.5", "No", "soon", "Reserved", ""],
      ["", "x", "", "", "", ""],
    ]);
    // Header cells for the new column, plain ones for the new row.
    expect(tableOf(editor).child(0).child(5).type.name).toBe("tableHeader");
    expect(tableOf(editor).child(4).child(0).type.name).toBe("tableCell");
    // The label that was new is now one of the column's.
    expect(
      tableOf(editor)
        .child(0)
        .child(4)
        .attrs.colOptions.map((option: { label: string }) => option.label)
    ).toEqual(["New", "Reserved"]);
    expect(where(editor)).toBe("cells 2,1 4,5");
    editor.commands.undo();
    expect(grid(editor)).toEqual(before);
    expect(tableOf(editor).child(0).child(4).attrs.colOptions).toHaveLength(1);
  });

  it("starts at the caret's cell too, from plain tab separated text", () => {
    const editor = make(table(["A", "B"], ["", ""], ["", ""]));
    caret(editor, 1, 0);
    paste(editor, { text: "1\t2\r\n3\t4\r\n" });
    expect(grid(editor).slice(1)).toEqual([
      ["1", "2"],
      ["3", "4"],
    ]);
  });

  it("fills a range with one value, and repeats a block that fits", () => {
    const editor = make(table(["A", "B"], ["", ""], ["", ""]));
    select(editor, 1, 0, 2, 1);
    paste(editor, { html: excel([["7"]]) });
    expect(grid(editor).slice(1)).toEqual([
      ["7", "7"],
      ["7", "7"],
    ]);
    select(editor, 1, 0, 2, 1);
    paste(editor, { text: "a\tb" });
    expect(grid(editor).slice(1)).toEqual([
      ["a", "b"],
      ["a", "b"],
    ]);
    select(editor, 1, 0, 2, 1);
    paste(editor, { text: "one" });
    expect(grid(editor).slice(1)).toEqual([
      ["one", "one"],
      ["one", "one"],
    ]);
  });

  it("puts one copied cell into written text as words", () => {
    const editor = make(stock());
    caret(editor, 1, 0);
    paste(editor, { html: excel([[" XL"]]) });
    expect(grid(editor)[1][0]).toBe("JacketXL");
    expect(grid(editor)).toHaveLength(4);
  });

  it("stops at the table's limits and says so", () => {
    const editor = make(table(["A"], [""]));
    const notices = events(editor, TABLE_NOTICE_EVENT);
    select(editor, 1, 0);
    paste(editor, {
      text: Array.from({ length: 40 }, (_, i) => i).join("\t"),
    });
    expect(grid(editor)[0]).toHaveLength(TABLE_MAX_COLUMNS);
    expect(notices).toHaveLength(1);
  });

  it("refuses a table with merged cells and changes nothing", () => {
    const content = table(["A", "B"], ["1", "2"], ["3", "4"]);
    content.content![0].content![1].content = [
      cell("wide", "tableCell", { colspan: 2 }),
    ];
    const editor = make(content);
    const before = grid(editor);
    const notices = events(editor, TABLE_NOTICE_EVENT);
    caret(editor, 2, 0);
    paste(editor, { html: excel([["x", "y"]]) });
    expect(grid(editor)).toEqual(before);
    expect(notices).toEqual(["Split the merged cells in this table first."]);
  });

  it("makes a table outside one, the caret after it", () => {
    const editor = make({ type: "doc", content: [{ type: "paragraph" }] });
    paste(editor, { html: SHEETS_HTML });
    expect(tableOf(editor).type.name).toBe("table");
    expect(grid(editor)).toHaveLength(3);
    expect(tableOf(editor).child(0).child(0).type.name).toBe("tableHeader");
    expect(where(editor)).toBe("outside");
  });

  it("puts one copied spreadsheet cell into the text as words", () => {
    const editor = make({ type: "doc", content: [{ type: "paragraph" }] });
    paste(editor, { html: excel([["45.00"]]) });
    expect(tableOf(editor).type.name).toBe("paragraph");
    expect(tableOf(editor).textContent).toBe("45.00");
  });

  it("makes a table from tab separated lines, not from indented ones", () => {
    const editor = make({ type: "doc", content: [{ type: "paragraph" }] });
    paste(editor, { text: "\tindented\n\tagain" });
    expect(tableOf(editor).type.name).toBe("paragraph");
    editor.commands.setContent("<p></p>");
    paste(editor, { text: "a\tb\nc\td" });
    expect(grid(editor)).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("leaves a web page's table to the editor, outside a table", () => {
    const editor = make({ type: "doc", content: [{ type: "paragraph" }] });
    paste(editor, {
      html: "<table><tr><td><strong>bold</strong></td><td>2</td></tr></table>",
    });
    expect(editor.getHTML()).toContain("<strong>bold</strong>");
  });
});

describe("copying", () => {
  it("writes tab separated text and an HTML table", () => {
    const editor = make(table(["A", "B"], ["two words", "2"]));
    select(editor, 0, 0, 1, 1);
    const data = copy(editor);
    expect(data.get("text/plain")).toBe("A\tB\ntwo words\t2");
    const html = data.get("text/html")!;
    expect(html).toContain("<table");
    expect(html).not.toContain("<p>");
    expect(htmlGrid(html)!.cells.map((r) => r.map((c) => c.text))).toEqual([
      ["A", "B"],
      ["two words", "2"],
    ]);
  });

  it("comes back into a page with its formatting", () => {
    const editor = make(table(["A", "B"], ["bold", "2"], ["", ""]));
    const from = cellPos(editor, 1, 0) + 2;
    editor
      .chain()
      .setTextSelection({ from, to: from + 4 })
      .setMark("bold")
      .run();
    select(editor, 1, 0, 1, 1);
    const data = copy(editor);
    select(editor, 2, 0);
    paste(editor, {
      html: data.get("text/html"),
      text: data.get("text/plain"),
    });
    expect(grid(editor)[2]).toEqual(["bold", "2"]);
    const pasted = editor.state.doc.nodeAt(cellPos(editor, 2, 0))!;
    expect(pasted.firstChild!.firstChild!.marks[0].type.name).toBe("bold");
  });

  it("clears the range on cut", () => {
    const editor = make(table(["A", "B"], ["1", "2"]));
    select(editor, 1, 0, 1, 1);
    expect(copy(editor, "cut").get("text/plain")).toBe("1\t2");
    expect(grid(editor)[1]).toEqual(["", ""]);
  });
});

/* ───────── fill ───────── */

describe("series", () => {
  const next = (texts: string[], count = 2) =>
    fillLine(texts, count).map((value) =>
      "text" in value ? value.text : texts[value.from]
    );

  it("continues numbers, dates and numbered words", () => {
    expect(next(["1", "2"])).toEqual(["3", "4"]);
    expect(next(["10", "8"])).toEqual(["6", "4"]);
    expect(next(["1.5", "2.0"])).toEqual(["2.5", "3.0"]);
    expect(next(["1'000", "1'500"])).toEqual(["2'000", "2'500"]);
    expect(next(["2026-12-30", "2026-12-31"])).toEqual([
      "2027-01-01",
      "2027-01-02",
    ]);
    expect(next(["31.10.2026", "31.12.2026"])).toEqual([
      "28.02.2027",
      "30.04.2027",
    ]);
    expect(next(["Batch 1", "Batch 2"])).toEqual(["Batch 3", "Batch 4"]);
    expect(next(["A-008", "A-009"])).toEqual(["A-010", "A-011"]);
  });

  it("copies one value, and repeats what is no series", () => {
    expect(next(["5"])).toEqual(["5", "5"]);
    expect(next(["Batch 1"])).toEqual(["Batch 1", "Batch 1"]);
    expect(next(["a", "b"], 3)).toEqual(["a", "b", "a"]);
    expect(next(["1", "2", "4"])).toEqual(["1", "2"]);
  });
});

describe("filling", () => {
  const sheet = () =>
    table(
      ["Name", "No", "Batch"],
      ["a", "1", "Batch 1"],
      ["b", "2", "Batch 2"],
      ["c", "", ""],
      ["d", "", ""]
    );

  it("carries series down, as one undo step", () => {
    const editor = make(sheet(), new Y.Doc());
    const before = grid(editor);
    select(editor, 1, 1, 2, 2);
    const { tablePos, rect } = selectedRect(editor)!;
    fillFrom(editor, tablePos, rect, "down", 2);
    expect(grid(editor).slice(3)).toEqual([
      ["c", "3", "Batch 3"],
      ["d", "4", "Batch 4"],
    ]);
    expect(where(editor)).toBe("cells 1,1 4,2");
    editor.commands.undo();
    expect(grid(editor)).toEqual(before);
  });

  it("goes up and sideways, staying inside the table", () => {
    const editor = make(table(["A", "B", "C"], ["", "", ""], ["3", "4", ""]));
    select(editor, 2, 0, 2, 1);
    let { tablePos, rect } = selectedRect(editor)!;
    fillFrom(editor, tablePos, rect, "right", 9);
    expect(grid(editor)[2]).toEqual(["3", "4", "5"]);
    select(editor, 2, 0);
    ({ tablePos, rect } = selectedRect(editor)!);
    fillFrom(editor, tablePos, rect, "up", 1);
    expect(grid(editor)[1]).toEqual(["3", "", ""]);
    select(editor, 2, 2);
    ({ tablePos, rect } = selectedRect(editor)!);
    fillFrom(editor, tablePos, rect, "left", 2);
    expect(grid(editor)[2]).toEqual(["5", "5", "5"]);
  });

  it("fills down to the end of the column beside it", () => {
    const editor = make(sheet());
    select(editor, 1, 1, 2, 1);
    expect(fillToNeighbour(editor)).toBe(true);
    expect(grid(editor).map((row) => row[1])).toEqual([
      "No",
      "1",
      "2",
      "3",
      "4",
    ]);
  });

  it("fills down with Ctrl or Cmd+D, copying, never the header", () => {
    const editor = make(sheet());
    select(editor, 1, 1, 4, 1);
    expect(press(editor, "d", { metaKey: true })).toBe(true);
    expect(grid(editor).map((row) => row[1])).toEqual([
      "No",
      "1",
      "1",
      "1",
      "1",
    ]);
    select(editor, 3, 2);
    press(editor, "d", { ctrlKey: true });
    expect(grid(editor)[3][2]).toBe("Batch 2");
    select(editor, 1, 0);
    expect(press(editor, "d", { ctrlKey: true })).toBe(true);
    expect(grid(editor)[1][0]).toBe("a");
  });
});

/* ───────── a second editor ───────── */

describe("with somebody else on the page", () => {
  it("keeps what they typed while a block was pasted", () => {
    const { first, second, sync } = pair(
      table(["A", "B", "C"], ["1", "2", "theirs"], ["3", "4", ""])
    );
    select(first, 1, 0);
    paste(first, { text: "x\ty\nz\tw" });
    caret(second, 1, 2);
    second.commands.insertContent("!");
    sync();
    for (const editor of [first, second]) {
      expect(grid(editor).slice(1)).toEqual([
        ["x", "y", "theirs!"],
        ["z", "w", ""],
      ]);
    }
  });

  it("keeps their typing while rows and columns are added", () => {
    const { first, second, sync } = pair(table(["A"], ["one"], ["two"]));
    select(first, 2, 0);
    paste(first, { text: "p\tq\nr\ts" });
    caret(second, 1, 0);
    second.commands.insertContent("!");
    sync();
    for (const editor of [first, second]) {
      expect(grid(editor)).toEqual([
        ["A", ""],
        ["one!", ""],
        ["p", "q"],
        ["r", "s"],
      ]);
    }
  });

  it("keeps their typing while cells are filled and cleared", () => {
    const { first, second, sync } = pair(
      table(["A", "B"], ["1", "a"], ["2", "b"], ["", "c"])
    );
    select(first, 1, 0, 2, 0);
    const { tablePos, rect } = selectedRect(first)!;
    fillFrom(first, tablePos, rect, "down", 1);
    caret(second, 3, 1);
    second.commands.insertContent("!");
    sync();
    select(first, 1, 0, 2, 0);
    press(first, "Delete");
    caret(second, 1, 1);
    second.commands.insertContent("?");
    sync();
    expect(grid(second).slice(1)).toEqual([
      ["", "a?"],
      ["", "b"],
      ["3", "c!"],
    ]);
    expect(grid(first)).toEqual(grid(second));
  });

  it("keeps the selected cells selected through their changes", () => {
    const { first, second, sync } = pair(
      table(["A", "B"], ["1", "2"], ["3", "4"])
    );
    select(first, 1, 0, 2, 0);
    caret(second, 1, 1);
    second.commands.insertContent("!");
    sync();
    expect(where(first)).toBe("cells 1,0 2,0");
    select(first, 2, 1);
    const top = cellPos(second, 1, 0);
    second.commands.setTextSelection(top + 2);
    second.commands.addRowBefore();
    sync();
    expect(where(first)).toBe("cells 3,1 3,1");
  });

  it("does not let Escape undo what they wrote into the same cell", () => {
    const { first, second, sync } = pair(table(["A"], ["old"]));
    select(first, 1, 0);
    type(first, "new");
    sync();
    caret(second, 1, 0);
    second.commands.insertContent(" theirs");
    sync();
    press(first, "Escape");
    expect(grid(first)[1][0]).toBe("new theirs");
    expect(where(first)).toBe("cells 1,0 1,0");
  });
});

describe("a large table", () => {
  it("stays quick to select, type in and fill at 300 by 6", () => {
    const editor = make(
      table(
        ["A", "B", "C", "D", "E", "F"],
        ...Array.from({ length: 300 }, (_, i) => [`${i}`, "x", "", "", "", ""])
      )
    );
    const time = (run: () => void) => {
      const start = performance.now();
      run();
      return performance.now() - start;
    };
    select(editor, 1, 0);
    const moving = time(() => press(editor, "ArrowDown"));
    const all = time(() => select(editor, 1, 0, 300, 5));
    select(editor, 1, 2, 2, 2);
    const { tablePos, rect } = selectedRect(editor)!;
    const filling = time(() => fillFrom(editor, tablePos, rect, "down", 298));
    select(editor, 5, 1);
    type(editor, "y");
    const typing = time(() => type(editor, "z"));
    console.info("300x6 ms", { moving, all, filling, typing });
    // Generous on purpose: a shared machine. A quadratic slip takes seconds.
    expect(moving).toBeLessThan(300);
    expect(typing).toBeLessThan(300);
    expect(all).toBeLessThan(3000);
    expect(filling).toBeLessThan(3000);
  });
});

/* ───────── nothing changes unasked ───────── */

/** One row of an Excel table, read as the clipboard brings it. */
const excelRow = (cells: string) =>
  htmlGrid(excel([["x"]]).replace("<tr><td>x</td></tr>", `<tr>${cells}</tr>`))!
    .cells[0];

describe("a spreadsheet's number cell", () => {
  // shown, x:num, what a number column stores
  it.each<[string, number, string]>([
    // the value decides the size, the words the decimals
    ["1.234", 1234, "1234"],
    ["1,234", 1.234, "1.234"],
    ["1'234.50", 1234.5, "1234.50"],
    ["1 234,50", 1234.5, "1234.50"],
    ["45.00", 45, "45.00"],
    ["1.23", 1.23456, "1.23456"],
    ["0", 0.4, "0.4"],
    ["1,235", 1234567, "1234567"],
    ["007", 7, "007"],
    ["-5.00", -5, "-5.00"],
    ["-1,234", -1234, "-1234"],
    ["1.23457E+11", 123456789012, "123456789012"],
    ["1.23E+05", 123456, "123456"],
    // shown as something else than that number: kept as shown
    ["29.12.2026", 46385, "29.12.2026"],
    ["12/29/2026", 46385, "12/29/2026"],
    ["2026-12-29", 46385, "2026-12-29"],
    ["29-Dec", 46385, "29-Dec"],
    ["29.12", 46385, "29.12"],
    ["12.2026", 46357, "12.2026"],
    ["09:30", 0.3958333333333333, "09:30"],
    ["09.30", 0.3958333333333333, "09.30"],
    ["12%", 0.12, "12%"],
    ["50%", 0.5, "50%"],
    ["CHF 5.00", 5, "CHF 5.00"],
    ["$1,234", 1234, "$1,234"],
    ["(5.00)", -5, "(5.00)"],
    ["32 34", 3234, "32 34"],
    ["1.23E+05", 46385, "1.23E+05"],
  ])("reads %j with x:num %d as %j", (shown, raw, stored) => {
    const [cell] = excelRow(`<td x:num="${raw}">${shown}</td>`);
    expect(convertCell(cell, "number")).toBe(stored);
  });

  it("does the same with a Google Sheets number value", () => {
    const [date] = excelRow(
      `<td data-sheets-value='{"1":3,"3":46385}'>29.12.2026</td>`
    );
    expect(convertCell(date, "number")).toBe("29.12.2026");
    const editor = make(table([{ name: "No", colType: "number" }], [""]));
    select(editor, 1, 0);
    paste(editor, {
      html: excel([["x"]]).replace("<td>x", '<td x:num="46385">29.12.2026'),
    });
    expect(grid(editor)[1]).toEqual(["29.12.2026"]);
  });

  it("gives back the digits a narrow column cut off", () => {
    const [id] = excelRow('<td x:num="123456789012">1.23457E+11</td>');
    expect(convertCell(id, "text")).toBe("123456789012");
    expect(convertCell(id, "number")).toBe("123456789012");
  });

  it("takes a day from the number only where the words leave it open", () => {
    const serial = (Date.UTC(2030, 5, 15) - Date.UTC(1899, 11, 30)) / 864e5;
    const date = (text: string, raw: number) =>
      convertCell({ text, raw }, "date");
    expect(date("15.06.30", serial)).toBe("2030-06-15");
    expect(date("15.06", serial)).toBe("2030-06-15");
    expect(date("15.06.2029", serial)).toBe("2029-06-15");
    // A number is not a day.
    expect(date("1.234", 1234)).toBe("1.234");
    expect(date("45000", 45000)).toBe("45000");
  });
});

describe("a series never rewrites what it cannot count", () => {
  const next = (texts: string[]) =>
    fillLine(texts, 2).map((value) =>
      "text" in value ? value.text : texts[value.from]
    );
  const id = "12345678901234567890";

  // selected cells, the two cells filled after them
  it.each<[string[], string[]]>([
    [
      ["1", "2"],
      ["3", "4"],
    ],
    [
      ["007", "008"],
      ["009", "010"],
    ],
    [
      ["00", "05"],
      ["10", "15"],
    ],
    [
      ["1'000", "1'500"],
      ["2'000", "2'500"],
    ],
    [
      ["9.90", "9.95"],
      ["10.00", "10.05"],
    ],
    [
      ["2026-12-30", "2026-12-31"],
      ["2027-01-01", "2027-01-02"],
    ],
    [
      ["31.10.2026", "31.12.2026"],
      ["28.02.2027", "30.04.2027"],
    ],
    [
      ["Batch 1", "Batch 2"],
      ["Batch 3", "Batch 4"],
    ],
    [
      ["A-008", "A-009"],
      ["A-010", "A-011"],
    ],
    [
      ["INV-2026-001", "INV-2026-002"],
      ["INV-2026-003", "INV-2026-004"],
    ],
    [
      ["INV-2026-01", "INV-2026-02"],
      ["INV-2026-03", "INV-2026-04"],
    ],
    [
      ["A1-001", "A1-002"],
      ["A1-003", "A1-004"],
    ],
  ])("continues %j", (texts, after) => {
    expect(next(texts)).toEqual(after);
  });

  it.each([
    [[id, id]],
    [["9007199254740992", "9007199254740993"]],
    [["CHF 9.90", "CHF 9.95"]],
    [["CHF 1 998", "CHF 1 999"]],
    [["09:00", "09:30"]],
    [["9h30", "9h45"]],
    [["29.12", "30.12"]],
    [["29.12.", "30.12."]],
    [["29. 12. 2026", "30. 12. 2026"]],
    [["29/12/2026", "30/12/2026"]],
    [["29-12-2026", "30-12-2026"]],
    [["12-29", "12-30"]],
    [["2026-11", "2026-12"]],
    [["Report 2026-11", "Report 2026-12"]],
    [["Due 2026-12-30", "Due 2026-12-31"]],
  ])("copies %j", (texts) => {
    expect(next(texts)).toEqual(texts);
  });
});

describe("tabs that are not a table", () => {
  const code = "if (x) {\n\treturn 1;\n}";

  it("leaves pasted code outside a table as code", () => {
    expect(looksTabular(textGrid(code)!)).toBe(false);
    const editor = make({ type: "doc", content: [{ type: "paragraph" }] });
    paste(editor, { text: code });
    expect(editor.view.dom.querySelector("table")).toBeNull();
    expect(editor.state.doc.textContent).toContain("return 1;");
  });
});

describe("bare text pasted into a cell", () => {
  it("stays in the cell unless it is clearly a block of cells", () => {
    const editor = make(table(["A", "B"], ["one", "two"], ["three", "four"]));
    for (const text of ["a\n\tb", "a\tb", "\ta\n\tb"]) {
      caret(editor, 1, 0);
      paste(editor, { text });
      expect(grid(editor)[1][1]).toBe("two");
      expect(grid(editor)[2]).toEqual(["three", "four"]);
      editor.commands.setContent(
        table(["A", "B"], ["one", "two"], ["three", "four"])
      );
    }
    select(editor, 1, 0);
    paste(editor, { text: "a\n\tb" });
    expect(grid(editor)[1][1]).toBe("two");
    expect(grid(editor)[2]).toEqual(["three", "four"]);
  });

  it("puts one copied page cell into the words at a caret", () => {
    const editor = make(table(["A", "B"], ["new ", "word"]));
    select(editor, 1, 1);
    const data = copy(editor);
    caret(editor, 1, 0);
    paste(editor, {
      html: data.get("text/html"),
      text: data.get("text/plain"),
    });
    expect(grid(editor)[1]).toEqual(["new word", "word"]);
  });

  it("keeps the line breaks of one spreadsheet cell at a caret", () => {
    const editor = make(table(["A"], ["at "]));
    caret(editor, 1, 0);
    paste(editor, { html: excel([["one<br>two"]]) });
    expect(
      editor.state.doc.nodeAt(cellPos(editor, 1, 0))!.toJSON()
    ).toMatchObject({
      content: [
        {
          content: [{ text: "at one" }, { type: "hardBreak" }, { text: "two" }],
        },
      ],
    });
  });

  it("reads a column of #### from the plain text beside it", () => {
    const editor = make(table(["A", "B"], ["", ""]));
    select(editor, 1, 0);
    paste(editor, {
      html: excel([["####", "##"]]),
      text: "1234.50\t29.12.2026\r\n",
    });
    expect(grid(editor)[1]).toEqual(["1234.50", "29.12.2026"]);
    select(editor, 1, 0);
    paste(editor, {
      html: excel([["x"]]).replace("<td>x", '<td x:num="77">###'),
    });
    expect(grid(editor)[1][0]).toBe("77");
  });

  it("takes the number when the plain text is hashes too", () => {
    const editor = make(
      table(["A", { name: "When", colType: "date" }], ["", ""])
    );
    select(editor, 1, 0);
    paste(editor, {
      html: excel([["x", "y"]])
        .replace("<td>x", '<td x:num="1234.5">####')
        .replace("<td>y", '<td x:num="46385">####'),
      text: "####\t########",
    });
    expect(grid(editor)[1]).toEqual(["1234.5", "2026-12-29"]);
  });

  it("keeps the spaces a spreadsheet marks", () => {
    const spaced = excelRow(
      "<td>a<span style='mso-spacerun:yes'>   </span>b</td>" +
        `<td data-sheets-value='{"1":2,"2":"c   d"}'>c d</td>`
    );
    expect(spaced.map((c) => c.text)).toEqual(["a   b", "c   d"]);
  });
});

describe("one copied cell at a caret in a drawn cell", () => {
  // column, held, pasted by a spreadsheet, what is left
  it.each<[number, string, string, string]>([
    [3, "2026-12-29", "<td>05.01.2027</td>", "2027-01-05"],
    [3, "2026-12-29", "<td>2026-12-29</td>", "2026-12-29"],
    [2, "No", "<td>TRUE</td>", "Yes"],
  ])("replaces column %i's %s", (column, held, html, left) => {
    const editor = make(stock());
    expect(grid(editor)[1][column]).toBe(held);
    caret(editor, 1, column);
    const before = grid(editor);
    paste(editor, {
      html: excel([["x"]]).replace("<td>x</td>", html),
      text: html.replace(/<[^>]+>/g, ""),
    });
    const after = before.map((row) => [...row]);
    after[1][column] = left;
    expect(grid(editor)).toEqual(after);
  });

  it("replaces a date with one copied from this table", () => {
    const editor = make(stock());
    select(editor, 1, 3);
    const html = copy(editor).get("text/html")!;
    caret(editor, 1, 3);
    paste(editor, { html });
    expect(grid(editor)[1][3]).toBe("2026-12-29");
  });
});

it.each<[number, string, string, string]>([
  [3, "2027", "05.01.2027", "2027-01-05"],
  [2, "x", "TRUE", "Yes"],
])(
  "replaces a drawn cell also after an edit in column %i ended with Escape",
  (column, typed, pasted, left) => {
    const editor = make(stock());
    const held = grid(editor)[1][column];
    select(editor, 1, column);
    type(editor, typed);
    press(editor, "Escape");
    expect(grid(editor)[1][column]).toBe(held);
    caret(editor, 1, column);
    paste(editor, { html: excel([[pasted]]), text: pasted });
    expect(grid(editor)[1][column]).toBe(left);
  }
);

it("keeps every digit of one shortened number pasted into the text", () => {
  const editor = make({ type: "doc", content: [{ type: "paragraph" }] });
  paste(editor, {
    html: excel([["x"]]).replace(
      "<td>x</td>",
      '<td x:num="123456789012">1.23457E+11</td>'
    ),
    text: "1.23457E+11",
  });
  expect(editor.getText()).toBe("123456789012");
});

it.each<[number, string, string, string]>([
  [4, "new", "New", ""],
  [3, "5.1.2027", "2027-01-05", "2026-12-29"],
  [2, "x", "Yes", "No"],
])(
  "undoes a typed value in column %i together with its spelling",
  (column, typed, written, held) => {
    const editor = pair(stock()).first;
    // Yjs keeps its own clock: move its last change into the past instead.
    const manager = () =>
      yUndoPluginKey.getState(editor.state)!.undoManager as {
        lastChange: number;
        stopCapturing: () => void;
      };
    if (!held) {
      select(editor, 1, column);
      press(editor, "Delete");
    }
    manager().stopCapturing();
    select(editor, 1, column);
    type(editor, typed);
    // a pause before Enter
    manager().lastChange -= 10_000;
    press(editor, "Enter");
    expect(grid(editor)[1][column]).toBe(written);
    editor.commands.undo();
    expect(grid(editor)[1][column]).toBe(held);
  }
);

it("replaces a selected cell with a pasted address", () => {
  const editor = make(stock());
  select(editor, 1, 0);
  paste(editor, { text: "https://example.com/a" });
  expect(grid(editor)[1][0]).toBe("https://example.com/a");
  expect(grid(editor)[1][1]).toBe("45");
  // the caret in words keeps the editor's own way
  caret(editor, 2, 0);
  paste(editor, { text: "https://example.com/b" });
  expect(grid(editor)[2][0]).toContain("Jeans");
});

it("fills down from the first data row when the header is selected too", () => {
  const editor = make(table(["A", "B"], ["1", "x"], ["2", "y"], ["3", "z"]));
  select(editor, 0, 0, 3, 0);
  press(editor, "d", { ctrlKey: true });
  expect(grid(editor).map((row) => row[0])).toEqual(["A", "1", "1", "1"]);
  // the header and one row: nothing to copy
  editor.commands.setContent(table(["A", "B"], ["1", "x"], ["2", "y"]));
  select(editor, 0, 0, 1, 0);
  press(editor, "d", { ctrlKey: true });
  expect(grid(editor).map((row) => row[0])).toEqual(["A", "1", "2"]);
});

it("keeps every digit of a shortened number in a new table", () => {
  const editor = make({ type: "doc", content: [{ type: "paragraph" }] });
  paste(editor, {
    html: excel([["x"]]).replace(
      "<tr><td>x</td></tr>",
      '<tr><td>Id</td><td>Name</td></tr><tr><td x:num="123456789012">1.23457E+11</td><td>Cap</td></tr>'
    ),
    text: "Id\tName\n1.23457E+11\tCap",
  });
  expect(grid(editor)).toEqual([
    ["Id", "Name"],
    ["123456789012", "Cap"],
  ]);
});

it.each<[string[], string[]]>([
  [
    ["31.01.2026", "28.02.2026"],
    ["31.03.2026", "30.04.2026"],
  ],
  [
    ["2027-12-31", "2028-01-31", "2028-02-29"],
    ["2028-03-31", "2028-04-30"],
  ],
  // the same day each month, and plain days, as before
  [
    ["30.04.2026", "30.06.2026"],
    ["30.08.2026", "30.10.2026"],
  ],
  [
    ["28.02.2026", "28.02.2027"],
    ["28.02.2028", "28.02.2029"],
  ],
  [
    ["30.12.2026", "31.12.2026"],
    ["01.01.2027", "02.01.2027"],
  ],
])("continues the dates %j", (texts, expected) => {
  expect(fillLine(texts, 2)).toEqual(expected.map((text) => ({ text })));
});

describe("filling without being told how far", () => {
  it("stops before a cell that holds something", () => {
    const editor = make(
      table(["No", "Name"], ["1", "a"], ["", "b"], ["keep", "c"], ["", "d"])
    );
    select(editor, 1, 0);
    expect(fillToNeighbour(editor)).toBe(true);
    expect(grid(editor).map((row) => row[0])).toEqual([
      "No",
      "1",
      "1",
      "keep",
      "",
    ]);
  });

  it("copies a cell down as it is, whatever the column would make of it", () => {
    const editor = make(
      table([{ name: "When", colType: "date" }], ["29.12.2026"], [""])
    );
    select(editor, 1, 0, 2, 0);
    press(editor, "d", { ctrlKey: true });
    expect(grid(editor).slice(1)).toEqual([["29.12.2026"], ["29.12.2026"]]);
  });
});

describe("when somebody else deletes what is selected", () => {
  const two = () => {
    const first = table(["A", "B"], ["1", "2"], ["3", "4"]).content![0];
    const second = table(["C", "D"], ["5", "6"], ["7", "8"]).content![0];
    return {
      type: "doc",
      content: [first, { type: "paragraph" }, second, { type: "paragraph" }],
    } as JSONContent;
  };
  const all = (editor: Editor) => editor.state.doc.textContent;

  it("drops the selection with its table, so Delete touches no other", () => {
    const { first, second, sync } = pair(two());
    select(first, 1, 0, 2, 1);
    caret(second, 1, 0);
    second.commands.deleteTable();
    sync();
    expect(first.state.selection).not.toBeInstanceOf(CellSelection);
    expect(first.state.selection.empty).toBe(true);
    const before = all(first);
    press(first, "Delete");
    press(first, "Backspace");
    expect(all(first)).toBe(before);
  });

  it("does not move on to the row that took its place", () => {
    const { first, second, sync } = pair(two());
    select(first, 1, 0, 1, 1);
    caret(second, 1, 0);
    second.commands.deleteRow();
    sync();
    expect(first.state.selection).not.toBeInstanceOf(CellSelection);
  });

  it("does not let Escape write the old cell into another one", () => {
    const { first, second, sync } = pair(two());
    select(first, 1, 0);
    type(first, "5");
    sync();
    caret(second, 1, 0);
    second.commands.deleteTable();
    sync();
    const before = all(first);
    press(first, "Escape");
    expect(all(first)).toBe(before);
  });
});

describe("typing over a linked cell", () => {
  it("drops the link, and Escape brings both back", () => {
    const editor = make(table(["A"], ["shop"]));
    const at = cellPos(editor, 1, 0) + 2;
    editor
      .chain()
      .setTextSelection({ from: at, to: at + 4 })
      .setLink({ href: "https://needt.app" })
      .run();
    const linked = () => editor.getHTML().includes('href="https://needt.app"');
    select(editor, 1, 0);
    type(editor, "gone");
    expect(grid(editor)[1][0]).toBe("gone");
    expect(linked()).toBe(false);
    press(editor, "Escape");
    expect(grid(editor)[1][0]).toBe("shop");
    expect(linked()).toBe(true);
  });
});

describe("Space over selected cells", () => {
  it("ticks every box selected, then clears them all", () => {
    const editor = make(stock());
    select(editor, 1, 2, 2, 2);
    const boxes = () => [grid(editor)[1][2], grid(editor)[2][2]];
    press(editor, " ");
    expect(boxes()).toEqual(["Yes", "Yes"]);
    press(editor, " ");
    expect(boxes()).toEqual(["No", "No"]);
    expect(where(editor)).toBe("cells 1,2 2,2");
  });

  it("writes no space over a value", () => {
    const editor = make(stock());
    const before = grid(editor);
    select(editor, 1, 0, 2, 1);
    expect(press(editor, " ")).toBe(true);
    select(editor, 1, 0);
    expect(press(editor, " ")).toBe(true);
    expect(grid(editor)).toEqual(before);
  });
});

describe("paste as plain text", () => {
  it("takes the words alone while Shift is held", () => {
    const editor = make(table(["A"], [""]));
    const key = (name: string, keyName: string, init: KeyboardEventInit) =>
      editor.view.dom.dispatchEvent(
        new KeyboardEvent(name, { key: keyName, bubbles: true, ...init })
      );
    const data = { html: excel([["from html"]]), text: "from text" };
    select(editor, 1, 0);
    key("keydown", "V", { ctrlKey: true, shiftKey: true });
    // What the browser and the editor do for "paste as plain text".
    editor.view.pasteText(
      data.text,
      Object.assign(new Event("paste"), {
        clipboardData: clipboard({
          "text/html": data.html,
          "text/plain": data.text,
        }),
      }) as unknown as ClipboardEvent
    );
    expect(grid(editor)[1][0]).toBe("from text");
    key("keyup", "Shift", {});
    select(editor, 1, 0);
    paste(editor, data);
    expect(grid(editor)[1][0]).toBe("from html");
  });
});

describe("copying for Excel", () => {
  it("marks as text what Excel would turn into something else", () => {
    const values = [
      "007",
      "123456789012345",
      "+41 79 000 00 00",
      "=1+1",
      "1/2",
      "45.00",
      "0.5",
      "29.12.2026",
    ];
    const editor = make(
      table(
        values.map((_, i) => `c${i}`),
        values,
        values.map(() => "")
      )
    );
    select(editor, 1, 0, 1, values.length - 1);
    const data = copy(editor);
    const html = new DOMParser().parseFromString(
      data.get("text/html")!,
      "text/html"
    );
    expect(
      Array.from(html.querySelectorAll("td"), (cell) =>
        (cell.getAttribute("style") ?? "").includes('mso-number-format:"\\@"')
      )
    ).toEqual([true, true, true, true, true, false, false, false]);
    select(editor, 2, 0);
    paste(editor, {
      html: data.get("text/html"),
      text: data.get("text/plain"),
    });
    expect(grid(editor)[2]).toEqual(values);
  });
});

describe("a large block", () => {
  it("is not read through for links, cell by cell", () => {
    const editor = make(table(["A", "B"], ["", ""]));
    const seen: unknown[] = [];
    editor.on("transaction", ({ transaction }) => {
      if (transaction.docChanged) {
        seen.push(transaction.getMeta("preventAutolink"));
      }
    });
    select(editor, 1, 0);
    paste(editor, { text: "a\tb\nc\td" });
    select(editor, 1, 0, 2, 1);
    press(editor, "Delete");
    expect(grid(editor).slice(1)).toEqual([
      ["", ""],
      ["", ""],
    ]);
    // The paste and the Delete: one change each, both marked.
    expect(seen).toEqual([true, true]);
  });
});

describe("an edit that changed nothing", () => {
  it("leaves a value the column cannot read as it was after an edit", () => {
    const editor = make(
      table([{ name: "Done", colType: "checkbox" }], ["x"], ["maybe"])
    );
    select(editor, 2, 0);
    press(editor, " ");
    select(editor, 1, 0);
    press(editor, "F2");
    press(editor, "Enter");
    expect(grid(editor).slice(1)).toEqual([["x"], ["maybe"]]);
  });
});

describe("an input method over a linked cell", () => {
  const linked = () => {
    const editor = make(table(["A"], ["shop"]));
    const at = cellPos(editor, 1, 0) + 2;
    editor
      .chain()
      .setTextSelection({ from: at, to: at + 4 })
      .setLink({ href: "https://needt.app" })
      .run();
    select(editor, 1, 0);
    return editor;
  };
  const hasLink = (editor: Editor) =>
    editor.getHTML().includes('href="https://needt.app"');
  const compose = (editor: Editor, kind: "start" | "end") =>
    editor.view.dom.dispatchEvent(
      new CompositionEvent(`composition${kind}`, { bubbles: true })
    );
  const settled = () => new Promise((done) => setTimeout(done, 120));

  it("keeps the link when the composition is cancelled", async () => {
    const editor = linked();
    compose(editor, "start");
    expect(hasLink(editor)).toBe(true);
    compose(editor, "end");
    await settled();
    expect(grid(editor)[1][0]).toBe("shop");
    expect(hasLink(editor)).toBe(true);
  });

  it("drops it once other words are in", async () => {
    const editor = linked();
    compose(editor, "start");
    const { from, to } = editor.state.selection;
    editor.view.dispatch(editor.state.tr.insertText("ü", from, to));
    // Not while composing: a redraw would break the input method.
    expect(hasLink(editor)).toBe(true);
    compose(editor, "end");
    await settled();
    expect(grid(editor)[1][0]).toBe("ü");
    expect(hasLink(editor)).toBe(false);
  });
});

describe("a cell longer than a table takes", () => {
  const long = "x".repeat(4100);

  it("is never cut in a paragraph", () => {
    const editor = make({ type: "doc", content: [{ type: "paragraph" }] });
    const notices = events(editor, TABLE_NOTICE_EVENT);
    paste(editor, { html: excel([[long]]) });
    expect(editor.state.doc.textContent).toHaveLength(4100);
    expect(notices).toHaveLength(0);
  });

  it.each([
    ["at a caret in a filled cell", ["a"], "caret", 4001],
    ["into an empty cell", [""], "caret", 4000],
    ["over a selected cell", ["a"], "select", 4000],
  ])("is cut and said so %s", (_, row, how, length) => {
    const editor = make(table(["A"], row));
    const notices = events(editor, TABLE_NOTICE_EVENT);
    (how === "caret" ? caret : select)(editor, 1, 0);
    paste(editor, { html: excel([[long]]) });
    expect(grid(editor)[1][0]).toHaveLength(length);
    expect(notices).toHaveLength(1);
  });

  it("is cut and said so in a new table", () => {
    const editor = make({ type: "doc", content: [{ type: "paragraph" }] });
    const notices = events(editor, TABLE_NOTICE_EVENT);
    paste(editor, { html: excel([[long, "y"]]) });
    expect(grid(editor)[0][0]).toHaveLength(4000);
    expect(notices).toHaveLength(1);
  });
});
