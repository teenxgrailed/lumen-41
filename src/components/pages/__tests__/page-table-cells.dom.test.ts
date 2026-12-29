/**
 * @jest-environment jsdom
 *
 * What typed cells draw over their plain text: number, label, checkbox, date
 * and link, bad values left as text, unsafe links, keys, and read-only pages.
 */
import { Editor, type JSONContent } from "@tiptap/core";
import Collaboration from "@tiptap/extension-collaboration";
import { CellSelection } from "@tiptap/pm/tables";
import type { DecorationSet } from "@tiptap/pm/view";
import * as Y from "yjs";

import {
  cellDisplayKey,
  tableDecorations,
} from "@/components/pages/table/cell-display";
import {
  cellUrl,
  checkboxValue,
  isNumberText,
  parseCellDate,
} from "@/components/pages/table/cell-values";
import {
  TABLE_REQUEST_EVENT,
  type TableRequest,
} from "@/components/pages/table/table-events";
import {
  deleteColumnAt,
  deleteRowAt,
  insertColumn,
  insertRow,
  moveColumn,
  moveRow,
  setColumnType,
} from "@/components/pages/table/table-ops";

import { pageEditorExtensions } from "@/lib/pages/page-editor-schema";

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

const COLUMNS = [
  { name: "Price", colType: "number" },
  {
    name: "Status",
    colType: "select",
    colOptions: [{ label: "Sold", color: "forest" }],
  },
  { name: "Done", colType: "checkbox" },
  { name: "Listed", colType: "date" },
  { name: "Link", colType: "url" },
];

function table(...rows: string[][]): JSONContent {
  return {
    type: "doc",
    content: [
      {
        type: "table",
        content: [
          {
            type: "tableRow",
            content: COLUMNS.map(({ name, ...attrs }) =>
              cell(name, "tableHeader", attrs)
            ),
          },
          ...rows.map((values) => ({
            type: "tableRow",
            content: values.map((value) => cell(value)),
          })),
        ],
      },
    ],
  };
}

const GOOD = [
  "45.00",
  "sold",
  "Yes",
  "2026-12-29",
  "https://www.ricardo.ch/a/1",
];
const BAD = [
  "about 40",
  "Reserved",
  "maybe",
  "2026-02-30",
  "javascript:alert(1)",
];

let editor: Editor | undefined;
const make = (content: JSONContent, editable = true) => {
  const element = document.createElement("div");
  document.body.appendChild(element);
  editor = new Editor({
    element,
    extensions: pageEditorExtensions,
    content,
    editable,
  });
  return editor;
};
afterEach(() => {
  editor?.destroy();
  editor = undefined;
  document.body.innerHTML = "";
});

const row = (index: number) =>
  Array.from(
    editor!.view.dom.querySelectorAll("tbody tr")[index].children
  ) as HTMLElement[];
const texts = (index: number) =>
  editor!.state.doc
    .firstChild!.child(index)
    .content.content.map((c) => c.textContent);
const caretIn = (column: number, index = 1) => {
  let at = 2;
  const node = editor!.state.doc.firstChild!;
  for (let r = 0; r < index; r += 1) at += node.child(r).nodeSize;
  for (let c = 0; c < column; c += 1) at += node.child(index).child(c).nodeSize;
  // inside the cell's paragraph, at the end of its text
  editor!.commands.setTextSelection(
    at + 2 + node.child(index).child(column).textContent.length
  );
};
const press = (key: string, init: KeyboardEventInit = {}) =>
  editor!.view.dom.dispatchEvent(
    new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...init,
    })
  );

describe("cell values", () => {
  it("reads numbers", () => {
    for (const ok of ["0", "-3.5", "1'250.00", "1 250", "CHF 45", "45 %"]) {
      expect(isNumberText(ok)).toBe(true);
    }
    for (const no of ["about 40", "4-5", "1.2.3", "CHF"]) {
      expect(isNumberText(no)).toBe(false);
    }
  });

  it("reads checkboxes and real days only", () => {
    expect(checkboxValue("Yes")).toBe(true);
    expect(checkboxValue("")).toBe(false);
    expect(checkboxValue("no")).toBe(false);
    expect(checkboxValue("later")).toBeNull();
    expect(parseCellDate("2026-12-29")).not.toBeNull();
    expect(parseCellDate("2026-02-30")).toBeNull();
    expect(parseCellDate("29.12.2026")).toBeNull();
  });

  it("opens http and https addresses only", () => {
    expect(cellUrl("https://example.com/a?b=1")).toBe(
      "https://example.com/a?b=1"
    );
    expect(cellUrl("http://example.com")).toBe("http://example.com");
    for (const unsafe of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "data:text/html,hi",
      "mailto:a@example.com",
      "//example.com",
      "/pages/abc",
      "https://user:pass@example.com",
      "https://exa mple.com",
      "example.com",
      "vbscript:x",
      "file:///etc/passwd",
    ]) {
      expect(cellUrl(unsafe)).toBeNull();
    }
  });
});

describe("drawn cells", () => {
  it("draws each type and keeps the stored text plain", () => {
    make(table(GOOD));
    const [price, status, done, listed, link] = row(1);
    expect(price.dataset.cellType).toBe("number");
    expect(status.querySelector(".needt-tag")?.textContent).toBe("sold");
    expect(
      status.querySelector<HTMLElement>(".needt-tag")?.dataset.tagColor
    ).toBe("forest");
    const box = done.querySelector('[role="checkbox"]')!;
    expect(box.getAttribute("aria-checked")).toBe("true");
    expect(box.getAttribute("aria-label")).toBe("Done");
    expect(listed.querySelector(".needt-cell-date")?.textContent).toBe(
      "29 Dec 2026"
    );
    const open = link.querySelector<HTMLAnchorElement>("a.needt-cell-open")!;
    expect(open.getAttribute("href")).toBe("https://www.ricardo.ch/a/1");
    expect(open.rel).toContain("noopener");
    expect(open.getAttribute("aria-label")).toMatch(/^Open /);
    expect(texts(1)).toEqual(GOOD);
  });

  it("leaves a bad value as plain text", () => {
    make(table(BAD));
    const cells = row(1);
    cells.forEach((c) => expect(c.hasAttribute("data-cell-bad")).toBe(true));
    expect(editor!.view.dom.querySelector(".needt-tag")).toBeNull();
    expect(editor!.view.dom.querySelector('[role="checkbox"]')).toBeNull();
    expect(editor!.view.dom.querySelector(".needt-cell-raw")).toBeNull();
    expect(editor!.view.dom.querySelector("td a")).toBeNull();
    expect(texts(1)).toEqual(BAD);
  });

  it("has no controls on a read-only page, but the types and labels", () => {
    make(table(GOOD), false);
    expect(editor!.view.dom.querySelector("button")).toBeNull();
    const [, status, done, listed, link] = row(1);
    expect(status.querySelector(".needt-tag")).not.toBeNull();
    expect(done.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe(
      "Done: checked"
    );
    expect(listed.textContent).toContain("29 Dec 2026");
    // autolink may or may not have linked it; either way one safe link
    const anchors = link.querySelectorAll("a");
    expect(anchors).toHaveLength(1);
    expect(anchors[0].getAttribute("href")).toBe("https://www.ricardo.ch/a/1");
    expect(row(0)[1].getAttribute("data-col-type")).toBe("select");
  });

  it("never links an unsafe address on a read-only page", () => {
    make(table(BAD), false);
    expect(editor!.view.dom.querySelector("td a")).toBeNull();
  });

  it("toggles a checkbox with one click, and from the keyboard", () => {
    make(table(["1", "", "", "", ""]));
    const box = () => row(1)[2].querySelector<HTMLElement>("button")!;
    box().click();
    expect(texts(1)[2]).toBe("Yes");
    box().click();
    expect(texts(1)[2]).toBe("No");
    caretIn(2);
    press(" ");
    expect(texts(1)[2]).toBe("Yes");
    press("Enter");
    expect(texts(1)[2]).toBe("No");
    // Backspace clears a drawn value instead of eating it letter by letter
    press("Backspace");
    expect(texts(1)[2]).toBe("");
  });

  it("asks for the pickers from a click and from the keyboard", () => {
    make(table(GOOD));
    const asked: TableRequest[] = [];
    document.body.addEventListener(TABLE_REQUEST_EVENT, (event) =>
      asked.push((event as CustomEvent<TableRequest>).detail)
    );
    row(1)[3].querySelector<HTMLElement>("button")!.click();
    row(1)[1].querySelector<HTMLElement>("button")!.click();
    caretIn(1);
    press("ArrowDown", { altKey: true });
    caretIn(3);
    press("Enter");
    expect(asked.map((r) => [r.kind, r.row, r.column])).toEqual([
      ["date", 1, 3],
      ["select", 1, 1],
      ["select", 1, 1],
      ["date", 1, 3],
    ]);
    expect(texts(1)).toEqual(GOOD);
  });
});

/** Type as a keyboard does: the keydown first, then the text if it is free. */
function type(text: string) {
  for (const char of text) {
    if (!press(char)) continue;
    const { view } = editor!;
    const { from, to } = view.state.selection;
    const insert = () => view.state.tr.insertText(char, from, to);
    const handled = view.someProp("handleTextInput", (handler) =>
      handler(view, from, to, char, insert)
    );
    if (!handled) view.dispatch(insert());
  }
}

/** Select the cells of one column, from the first body row to the last. */
function selectColumn(column: number) {
  const starts: number[] = [];
  editor!.state.doc.firstChild!.forEach((line, rowAt, r) => {
    line.forEach((_, cellAtOffset, c) => {
      if (r > 0 && c === column) starts.push(1 + rowAt + 1 + cellAtOffset);
    });
  });
  editor!.view.dispatch(
    editor!.state.tr.setSelection(
      CellSelection.create(
        editor!.state.doc,
        starts[0],
        starts[starts.length - 1]
      )
    )
  );
}

const column = (index: number) => [1, 2, 3].map((r) => texts(r)[index]);

describe("typing, deleting and pasting", () => {
  // jsdom has no clipboard events, and pasteHTML makes one.
  beforeAll(() => {
    Object.assign(globalThis, { ClipboardEvent: class extends Event {} });
  });

  const ROW = ["1", "", "No", "2026-12-29", ""];

  it.each([
    ["an unticked checkbox cell", 2],
    ["a filled date cell", 3],
  ])("keeps every key typed into %s", (_, at) => {
    make(table(ROW));
    caretIn(at);
    type("Not yet, Friday");
    expect(texts(1)[at]).toBe("Not yet, Friday");
    expect(row(1)[at].hasAttribute("data-cell-bad")).toBe(true);
    expect(row(1)[at].querySelector(".needt-cell-raw")).toBeNull();
  });

  it("keeps every key typed into an empty checkbox or date cell", () => {
    make(table(["1", "", "", "", ""]));
    caretIn(2);
    type("Not yet");
    caretIn(3);
    type("Not yet, Friday");
    expect(texts(1).slice(2, 4)).toEqual(["Not yet", "Not yet, Friday"]);
  });

  it("draws a typed value that fits once the caret leaves", () => {
    make(table(["1", "", "", "", ""]));
    caretIn(2);
    type("Yes");
    expect(row(1)[2].querySelector("button")).toBeNull();
    caretIn(0);
    expect(
      row(1)[2].querySelector("button")?.getAttribute("aria-checked")
    ).toBe("true");
    expect(row(1)[2].hasAttribute("data-cell-drawn")).toBe(true);
    expect(texts(1)[2]).toBe("Yes");
    // or on Enter, without adding a line to the cell
    caretIn(3);
    type("2026-12-31");
    press("Enter");
    expect(row(1)[3].querySelector(".needt-cell-date")?.textContent).toBe(
      "31 Dec 2026"
    );
    expect(texts(1)[3]).toBe("2026-12-31");
  });

  it("keeps the text being typed when somebody else edits the page", () => {
    const one = new Y.Doc();
    const element = document.createElement("div");
    document.body.appendChild(element);
    editor = new Editor({
      element,
      extensions: [
        ...pageEditorExtensions,
        Collaboration.configure({ document: one }),
      ],
    });
    editor.commands.setContent(table(["1", "", "", "", ""]));
    caretIn(2);
    type("No");
    const two = new Y.Doc();
    Y.applyUpdate(two, Y.encodeStateAsUpdate(one));
    two.getXmlFragment("default").insert(1, [new Y.XmlElement("paragraph")]);
    Y.applyUpdate(one, Y.encodeStateAsUpdate(two, Y.encodeStateVector(one)));
    type("t yet");
    expect(texts(1)[2]).toBe("Not yet");
  });

  it("deletes every selected cell, not one", () => {
    make(table(GOOD, GOOD, GOOD));
    selectColumn(3);
    press("Delete");
    expect(column(3)).toEqual(["", "", ""]);
  });

  it("pastes cells over typed cells", () => {
    make(table(GOOD, GOOD, GOOD));
    const cells = "<table><tbody><tr><td>No</td></tr></tbody></table>";
    selectColumn(2);
    editor!.view.pasteHTML(cells);
    expect(column(2)).toEqual(["No", "No", "No"]);
    // and with just the caret in a drawn cell
    caretIn(2);
    editor!.view.pasteHTML(cells.replace("No", "Yes"));
    expect(column(2)).toEqual(["Yes", "No", "No"]);
  });

  it("leaves a drawn date alone when the text goes into another cell", () => {
    // The browser is ahead of the editor's caret right after a click.
    make(table(GOOD));
    caretIn(3);
    const { view } = editor!;
    let other = 0;
    editor!.state.doc.firstChild!.child(1).forEach((_, offset, c) => {
      if (c === 0)
        other =
          1 + editor!.state.doc.firstChild!.child(0).nodeSize + 1 + offset + 2;
    });
    const handled = view.someProp("handleTextInput", (handler) =>
      handler(view, other, other, "4", () => view.state.tr)
    );
    expect(handled).toBeFalsy();
    expect(texts(1)).toEqual(GOOD);
  });

  it("pastes plain text over a drawn value", () => {
    make(table(GOOD));
    caretIn(3);
    editor!.view.pasteText("next week");
    expect(texts(1)[3]).toBe("next week");
  });
});

/** A set as comparable lines: where, and what is drawn there. */
const shape = (set: DecorationSet) =>
  set
    .find()
    .map((item) => {
      const { type } = item as unknown as { type: { attrs?: object } };
      const what = item.spec.key ?? JSON.stringify(type.attrs);
      return `${item.from}-${item.to} ${what}`;
    })
    .sort();

it("redraws only what changed, and ends where drawing from scratch would", () => {
  make(table(GOOD, BAD, GOOD, GOOD, BAD, GOOD));
  const edit = (text: string, at: () => number) => {
    const pos = at();
    editor!.view.dispatch(editor!.state.tr.insertText(text, pos));
  };
  const inCell = (column: number, index: number) => () => {
    caretIn(column, index);
    return editor!.state.selection.from;
  };
  const changes: (() => unknown)[] = [
    () => edit("1", inCell(0, 3)),
    () => edit("x", inCell(2, 2)),
    () => insertRow(editor!, 0, 1),
    () => deleteRowAt(editor!, 0, 3),
    () => moveRow(editor!, 0, 1, 4),
    () => moveColumn(editor!, 0, 0, 2),
    () => insertColumn(editor!, 0, 1),
    () => setColumnType(editor!, 0, 1, "checkbox"),
    () => deleteColumnAt(editor!, 0, 1),
    // a header's words are part of every control's name below it
    () => edit("d", inCell(2, 0)),
    () => editor!.commands.insertContentAt(0, "<p>Above</p>"),
  ];
  changes.forEach((change) => {
    change();
    const { set } = cellDisplayKey.getState(editor!.state)!;
    expect(shape(set!)).toEqual(
      shape(tableDecorations(editor!, editor!.state.doc, true))
    );
  });
});
