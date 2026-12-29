/**
 * @jest-environment jsdom
 *
 * Typed, movable tables: the column types staying on the first row through
 * every change, moves in both directions, merged cells, one undo step per
 * change, collaboration over Yjs, and old tables without types.
 */
import { Editor, type JSONContent, getSchema } from "@tiptap/core";
import Collaboration from "@tiptap/extension-collaboration";
import { TableKit } from "@tiptap/extension-table";
import StarterKit from "@tiptap/starter-kit";
import * as Y from "yjs";

import { runTableAction } from "@/components/pages/page-table";
import {
  chooseOption,
  deleteColumnAt,
  deleteRowAt,
  duplicateColumn,
  duplicateRow,
  insertColumn,
  insertRow,
  moveColumn,
  moveRow,
  setColumnType,
  updateOption,
} from "@/components/pages/table/table-ops";

import {
  pageEditorExtensions,
  pageEditorSchema,
} from "@/lib/pages/page-editor-schema";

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

const STATUS = {
  colType: "select",
  colOptions: [
    { label: "New", color: "navy" },
    { label: "Sold", color: "forest" },
  ],
};

/** A header row (Item, Price: number, Status: select) and three rows. */
function batch(header = true): JSONContent {
  const row = (values: string[]) => ({
    type: "tableRow",
    content: values.map((value) => cell(value)),
  });
  const first = header
    ? {
        type: "tableRow",
        content: [
          cell("Item", "tableHeader"),
          cell("Price", "tableHeader", { colType: "number" }),
          cell("Status", "tableHeader", STATUS),
        ],
      }
    : {
        type: "tableRow",
        content: [
          cell("Jacket"),
          cell("45", "tableCell", { colType: "number" }),
          cell("New", "tableCell", STATUS),
        ],
      };
  return {
    type: "doc",
    content: [
      {
        type: "table",
        content: [
          first,
          ...(header ? [row(["Jacket", "45", "New"])] : []),
          row(["Jeans", "60", "Sold"]),
          row(["Cap", "15", "New"]),
        ],
      },
    ],
  };
}

const editors: Editor[] = [];
function make(content?: JSONContent) {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const editor = new Editor({
    element,
    extensions: pageEditorExtensions,
    content,
  });
  editors.push(editor);
  return editor;
}
afterEach(() => {
  editors.splice(0).forEach((editor) => editor.destroy());
  document.body.innerHTML = "";
});

/** A collaborating editor over `doc`, as the page runs it (Yjs undo). */
function collaborator(doc: Y.Doc) {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const editor = new Editor({
    element,
    extensions: [
      ...pageEditorExtensions,
      Collaboration.configure({ document: doc }),
    ],
  });
  editors.push(editor);
  return editor;
}

const tableOf = (editor: Editor) =>
  (editor.getJSON() as JSONContent).content!.find((n) => n.type === "table")!;
const tablePos = (editor: Editor) => {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found < 0 && node.type.name === "table") found = pos;
    return found < 0;
  });
  return found;
};
const grid = (editor: Editor) =>
  tableOf(editor).content!.map((row) =>
    row.content!.map((c) => c.content?.[0].content?.[0]?.text ?? "")
  );
const types = (editor: Editor, row = 0) =>
  tableOf(editor).content![row].content!.map((c) => c.attrs?.colType ?? "text");
/** No row but the first carries a type. */
const strays = (editor: Editor) =>
  tableOf(editor)
    .content!.slice(1)
    .flatMap((row) => row.content!)
    .filter((c) => c.attrs?.colType || c.attrs?.colOptions);
const caret = (editor: Editor, text: string) => {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text === text) at = pos;
  });
  editor.commands.setTextSelection(at);
};

const TYPED = ["text", "number", "select"];

describe("schema", () => {
  it("loads a table from before column types unchanged", () => {
    const plain = getSchema([StarterKit, TableKit]);
    const old = plain.nodeFromJSON({
      type: "doc",
      content: [
        {
          type: "table",
          content: [
            {
              type: "tableRow",
              content: [cell("A", "tableHeader"), cell("B", "tableHeader")],
            },
            { type: "tableRow", content: [cell("1"), cell("2")] },
          ],
        },
      ],
    });
    const loaded = pageEditorSchema.nodeFromJSON(old.toJSON());
    loaded.check();
    expect(loaded.textContent).toBe(old.textContent);
    const editor = make(old.toJSON());
    expect(grid(editor)).toEqual([
      ["A", "B"],
      ["1", "2"],
    ]);
    expect(types(editor)).toEqual(["text", "text"]);
    expect(editor.getHTML()).not.toContain("data-col");
  });

  it("round-trips types and labels through HTML as data attributes", () => {
    const editor = make(batch());
    const html = editor.getHTML();
    expect(html).toContain('data-col-type="select"');
    expect(html).toContain("data-col-options=");
    const again = make();
    again.commands.setContent(html);
    expect(types(again)).toEqual(TYPED);
    expect(tableOf(again).content![0].content![2].attrs?.colOptions).toEqual(
      STATUS.colOptions
    );
  });

  it("drops a broken type or option list instead of failing", () => {
    const editor = make();
    editor.commands.setContent(
      '<table><tr><th data-col-type="colour" data-col-options="{nope">A</th></tr></table>'
    );
    expect(tableOf(editor).content![0].content![0].attrs?.colType).toBeNull();
    expect(
      tableOf(editor).content![0].content![0].attrs?.colOptions
    ).toBeNull();
  });
});

describe("moving rows", () => {
  it("moves a row down and up, leaving the header and types", () => {
    const editor = make(batch());
    expect(moveRow(editor, tablePos(editor), 1, 3)).toBe(true);
    expect(grid(editor).map((r) => r[0])).toEqual([
      "Item",
      "Jeans",
      "Cap",
      "Jacket",
    ]);
    expect(moveRow(editor, tablePos(editor), 3, 1)).toBe(true);
    expect(grid(editor).map((r) => r[0])).toEqual([
      "Item",
      "Jacket",
      "Jeans",
      "Cap",
    ]);
    expect(types(editor)).toEqual(TYPED);
    expect(strays(editor)).toEqual([]);
  });

  it("keeps a header row first", () => {
    const editor = make(batch());
    const before = editor.getJSON();
    expect(moveRow(editor, tablePos(editor), 0, 2)).toBe(false);
    expect(moveRow(editor, tablePos(editor), 2, 0)).toBe(false);
    expect(moveRow(editor, tablePos(editor), 3, 4)).toBe(false);
    expect(editor.getJSON()).toEqual(before);
  });

  it("carries the types to the new first row without a header", () => {
    const editor = make(batch(false));
    expect(moveRow(editor, tablePos(editor), 2, 0)).toBe(true);
    expect(grid(editor)[0]).toEqual(["Cap", "15", "New"]);
    expect(types(editor)).toEqual(TYPED);
    expect(strays(editor)).toEqual([]);
    expect(moveRow(editor, tablePos(editor), 0, 2)).toBe(true);
    expect(grid(editor)[0]).toEqual(["Jacket", "45", "New"]);
    expect(types(editor)).toEqual(TYPED);
    expect(strays(editor)).toEqual([]);
  });
});

describe("moving columns", () => {
  it("moves a column both ways and its type goes with it", () => {
    const editor = make(batch());
    expect(moveColumn(editor, tablePos(editor), 2, 0)).toBe(true);
    expect(grid(editor)[1]).toEqual(["New", "Jacket", "45"]);
    expect(types(editor)).toEqual(["select", "text", "number"]);
    expect(moveColumn(editor, tablePos(editor), 0, 2)).toBe(true);
    expect(grid(editor)[1]).toEqual(["Jacket", "45", "New"]);
    expect(types(editor)).toEqual(TYPED);
  });

  it("keeps a header column first", () => {
    const editor = make(batch());
    caret(editor, "Jacket");
    runTableAction(editor, "headerColumn");
    expect(moveColumn(editor, tablePos(editor), 0, 1)).toBe(false);
    expect(moveColumn(editor, tablePos(editor), 2, 0)).toBe(false);
    expect(moveColumn(editor, tablePos(editor), 1, 2)).toBe(true);
    expect(grid(editor)[1]).toEqual(["Jacket", "New", "45"]);
  });

  it("works from the keyboard", () => {
    const editor = make(batch());
    caret(editor, "Jeans");
    // True when the editor left the key alone.
    const press = (key: string, ctrlKey = true) =>
      editor.view.dom.dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          ctrlKey,
          altKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        })
      );
    // macOS selects text with Alt+Shift+arrows
    expect(press("ArrowUp", false)).toBe(true);
    expect(grid(editor)[1][0]).toBe("Jacket");
    press("ArrowUp");
    expect(grid(editor).map((r) => r[0])).toEqual([
      "Item",
      "Jeans",
      "Jacket",
      "Cap",
    ]);
    // the caret went with the row
    press("ArrowRight");
    expect(grid(editor)[1]).toEqual(["60", "Jeans", "Sold"]);
    // nothing to move above the header: the key stays with the browser
    expect(press("ArrowUp")).toBe(true);
  });
});

describe("types when the first row changes", () => {
  for (const header of [true, false]) {
    const name = header ? "with a header row" : "without a header row";

    it(`survive deleting it, ${name}`, () => {
      const editor = make(batch(header));
      expect(deleteRowAt(editor, tablePos(editor), 0)).toBe(true);
      expect(types(editor)).toEqual(TYPED);
      expect(strays(editor)).toEqual([]);
    });

    it(`survive the table bar deleting it, ${name}`, () => {
      const editor = make(batch(header));
      caret(editor, header ? "Item" : "Jacket");
      runTableAction(editor, "deleteRow");
      expect(types(editor)).toEqual(TYPED);
    });

    it(`survive a row added above it, ${name}`, () => {
      const editor = make(batch(header));
      caret(editor, header ? "Item" : "Jacket");
      runTableAction(editor, "rowAbove");
      expect(types(editor)).toEqual(TYPED);
      expect(strays(editor)).toEqual([]);
      expect(grid(editor)).toHaveLength(header ? 5 : 4);
    });
  }

  it("survive cells pasted over it", () => {
    const editor = make(batch());
    let at = -1;
    editor.state.doc.descendants((node, pos) => {
      if (at < 0 && node.type.name === "tableHeader") at = pos;
    });
    const first = editor.state.doc.nodeAt(at)!;
    const price = at + first.nodeSize;
    const old = editor.state.doc.nodeAt(price)!;
    const pasted = editor.schema.nodeFromJSON(cell("Cost", "tableHeader"));
    editor.view.dispatch(
      editor.state.tr.replaceWith(price, price + old.nodeSize, pasted)
    );
    expect(grid(editor)[0][1]).toBe("Cost");
    expect(types(editor)).toEqual(TYPED);
  });

  it("is not restored over a deliberate change back to text", () => {
    const editor = make(batch());
    expect(setColumnType(editor, tablePos(editor), 1, "text")).toBe(true);
    expect(types(editor)).toEqual(["text", "text", "select"]);
  });

  it("duplicating it does not copy the types", () => {
    const editor = make(batch(false));
    expect(duplicateRow(editor, tablePos(editor), 0)).toBe(true);
    expect(grid(editor)[1]).toEqual(["Jacket", "45", "New"]);
    expect(types(editor)).toEqual(TYPED);
    expect(strays(editor)).toEqual([]);
  });
});

describe("rows and columns", () => {
  it("adds at the bottom and right, new cells taking the column's type", () => {
    const editor = make(batch());
    expect(insertRow(editor, tablePos(editor), 4)).toBe(true);
    expect(insertColumn(editor, tablePos(editor), 3)).toBe(true);
    expect(grid(editor)).toHaveLength(5);
    expect(types(editor)).toEqual([...TYPED, "text"]);
    const cells = editor.view.dom.querySelectorAll("tbody tr:last-child td");
    expect(cells[1].getAttribute("data-cell-type")).toBe("number");
    expect(cells[2].getAttribute("data-cell-type")).toBe("select");
  });

  it("never inserts above a header row from the menu", () => {
    const editor = make(batch());
    expect(insertRow(editor, tablePos(editor), 0)).toBe(false);
  });

  it("duplicates a column with its type, and deletes one with it", () => {
    const editor = make(batch());
    expect(duplicateColumn(editor, tablePos(editor), 1)).toBe(true);
    expect(types(editor)).toEqual(["text", "number", "number", "select"]);
    expect(grid(editor)[1]).toEqual(["Jacket", "45", "45", "New"]);
    expect(deleteColumnAt(editor, tablePos(editor), 1)).toBe(true);
    expect(deleteColumnAt(editor, tablePos(editor), 1)).toBe(true);
    expect(types(editor)).toEqual(["text", "select"]);
  });

  it("deleting a typed first column does not hand its type on", () => {
    const editor = make(batch());
    expect(moveColumn(editor, tablePos(editor), 1, 0)).toBe(true);
    expect(deleteColumnAt(editor, tablePos(editor), 0)).toBe(true);
    expect(types(editor)).toEqual(["text", "select"]);
  });
});

describe("merged cells", () => {
  const merged = (): JSONContent => {
    const doc = batch();
    const rows = doc.content![0].content!;
    rows[1].content = [
      cell("Jacket", "tableCell", { colspan: 2 }),
      cell("New"),
    ];
    return doc;
  };

  it("refuses to move or duplicate, and changes nothing", () => {
    const editor = make(merged());
    const before = editor.getJSON();
    const pos = tablePos(editor);
    expect(moveRow(editor, pos, 2, 3)).toBe(false);
    expect(moveColumn(editor, pos, 0, 2)).toBe(false);
    expect(duplicateRow(editor, pos, 2)).toBe(false);
    expect(duplicateColumn(editor, pos, 2)).toBe(false);
    expect(editor.getJSON()).toEqual(before);
  });

  it("still keeps the types when the first row is deleted", () => {
    const editor = make(merged());
    expect(deleteRowAt(editor, tablePos(editor), 0)).toBe(true);
    expect(
      tableOf(editor).content![0].content!.map((c) => c.attrs?.colType)
    ).toEqual([null, "select"]);
  });
});

describe("changing a type", () => {
  it("keeps every cell's text through all types", () => {
    const editor = make(batch());
    const before = grid(editor);
    for (const type of [
      "number",
      "checkbox",
      "date",
      "url",
      "select",
      "text",
    ] as const) {
      setColumnType(editor, tablePos(editor), 0, type);
      expect(grid(editor)).toEqual(before);
    }
  });

  it("makes labels from the text already there", () => {
    const editor = make(batch());
    setColumnType(editor, tablePos(editor), 0, "select");
    expect(
      (
        tableOf(editor).content![0].content![0].attrs?.colOptions as {
          label: string;
        }[]
      ).map((o) => o.label)
    ).toEqual(["Jacket", "Jeans", "Cap"]);
  });

  it("creates, renames and recolours a label, cells following", () => {
    const editor = make(batch());
    const pos = tablePos(editor);
    const options = () =>
      tableOf(editor).content![0].content![2].attrs?.colOptions;
    expect(chooseOption(editor, pos, 3, 2, "Held")).toBe(true);
    expect(grid(editor)[3][2]).toBe("Held");
    expect(options()).toHaveLength(3);
    // an existing label is taken with its own spelling
    expect(chooseOption(editor, pos, 3, 2, "sold")).toBe(true);
    expect(grid(editor)[3][2]).toBe("Sold");
    expect(options()).toHaveLength(3);
    expect(updateOption(editor, pos, 2, "New", { label: "Sold" })).toBe(false);
    expect(
      updateOption(editor, pos, 2, "New", { label: "Fresh", color: "wine" })
    ).toBe(true);
    expect(grid(editor).map((r) => r[2])).toEqual([
      "Status",
      "Fresh",
      "Sold",
      "Sold",
    ]);
    expect(options()[0]).toEqual({ label: "Fresh", color: "wine" });
  });
});

describe("undo and collaboration", () => {
  it("takes back one change per undo", () => {
    const doc = new Y.Doc();
    const editor = collaborator(doc);
    editor.commands.setContent(batch());
    const steps: unknown[] = [];
    const run = (change: () => boolean) => {
      steps.push(editor.getJSON());
      expect(change()).toBe(true);
    };
    const pos = () => tablePos(editor);
    run(() => moveRow(editor, pos(), 1, 3));
    run(() => moveColumn(editor, pos(), 1, 2));
    run(() => deleteRowAt(editor, pos(), 0));
    run(() => setColumnType(editor, pos(), 0, "checkbox"));
    run(() => insertRow(editor, pos(), 0));
    while (steps.length) {
      editor.commands.undo();
      expect(editor.getJSON()).toEqual(steps.pop());
    }
  });

  it("converges between two people, types on the first row only", () => {
    const one = new Y.Doc();
    const two = new Y.Doc();
    const sync = () => {
      Y.applyUpdate(two, Y.encodeStateAsUpdate(one, Y.encodeStateVector(two)));
      Y.applyUpdate(one, Y.encodeStateAsUpdate(two, Y.encodeStateVector(one)));
    };
    const a = collaborator(one);
    a.commands.setContent(batch(false));
    sync();
    const b = collaborator(two);
    expect(grid(b)).toEqual(grid(a));

    moveRow(a, tablePos(a), 2, 0);
    sync();
    expect(b.getJSON()).toEqual(a.getJSON());
    expect(types(b)).toEqual(TYPED);
    expect(strays(b)).toEqual([]);

    // the other person deletes the new first row
    deleteRowAt(b, tablePos(b), 0);
    sync();
    expect(a.getJSON()).toEqual(b.getJSON());
    expect(types(a)).toEqual(TYPED);
    expect(strays(a)).toEqual([]);

    // and undo brings back only their own change
    b.commands.undo();
    sync();
    expect(a.getJSON()).toEqual(b.getJSON());
    expect(grid(a)[0]).toEqual(["Cap", "15", "New"]);
  });
});

describe("a move while someone else types", () => {
  /** Append a mark to every cell outside the row or column being moved. */
  function typeOutside(
    editor: Editor,
    keep: (r: number, c: number) => boolean
  ) {
    const ends: number[] = [];
    editor.state.doc.nodeAt(tablePos(editor))!.forEach((row, rowAt, r) => {
      row.forEach((node, cellAtOffset, c) => {
        if (keep(r, c)) return;
        const start = tablePos(editor) + 1 + rowAt + 1 + cellAtOffset;
        ends.push(start + node.nodeSize - 2);
      });
    });
    ends
      .reverse()
      .forEach((end) =>
        editor.view.dispatch(editor.state.tr.insertText("0", end))
      );
  }

  const shifted = <T>(list: T[], from: number, to: number) => {
    const next = [...list];
    next.splice(to, 0, ...next.splice(from, 1));
    return next;
  };

  it.each([
    ["the menu", (a: Editor) => insertRow(a, tablePos(a), 0)],
    [
      "the table bar",
      (a: Editor) => {
        a.commands.setTextSelection(tablePos(a) + 4);
        return runTableAction(a, "rowAbove");
      },
    ],
  ])(
    "keeps edits to the old first row in it when %s adds one above",
    (_, add) => {
      const one = new Y.Doc();
      const two = new Y.Doc();
      const sync = () => {
        Y.applyUpdate(
          two,
          Y.encodeStateAsUpdate(one, Y.encodeStateVector(two))
        );
        Y.applyUpdate(
          one,
          Y.encodeStateAsUpdate(two, Y.encodeStateVector(one))
        );
      };
      const a = collaborator(one);
      a.commands.setContent(batch(false));
      sync();
      const b = collaborator(two);
      const before = grid(a);

      expect(add(a)).toBe(true);
      typeOutside(b, () => false);
      sync();

      expect(grid(a)).toEqual([
        ["", "", ""],
        ...before.map((row) => row.map((text) => `${text}0`)),
      ]);
      expect(types(a)).toEqual(TYPED);
      expect(strays(a)).toEqual([]);
      expect(b.getJSON()).toEqual(a.getJSON());
    }
  );

  const cases: [string, "row" | "column", boolean, number, number][] = [];
  for (const header of [true, false]) {
    const rows = header ? [1, 2, 3] : [0, 1, 2];
    for (const from of rows) {
      for (const to of rows) {
        if (from !== to) cases.push(["rows", "row", header, from, to]);
      }
    }
    for (const from of [0, 1, 2]) {
      for (const to of [0, 1, 2]) {
        if (from !== to) cases.push(["columns", "column", header, from, to]);
      }
    }
  }

  it.each(cases)(
    "%s: keeps every other %s's edits in place (header %s, %i to %i)",
    (_, axis, header, from, to) => {
      const one = new Y.Doc();
      const two = new Y.Doc();
      const sync = () => {
        Y.applyUpdate(
          two,
          Y.encodeStateAsUpdate(one, Y.encodeStateVector(two))
        );
        Y.applyUpdate(
          one,
          Y.encodeStateAsUpdate(two, Y.encodeStateVector(one))
        );
      };
      const a = collaborator(one);
      a.commands.setContent(batch(header));
      sync();
      const b = collaborator(two);
      const before = grid(a);
      const moved = (r: number, c: number) => (axis === "row" ? r : c) === from;

      const move = axis === "row" ? moveRow : moveColumn;
      expect(move(a, tablePos(a), from, to)).toBe(true);
      typeOutside(b, moved);
      sync();

      const typed = before.map((row, r) =>
        row.map((text, c) => (moved(r, c) ? text : `${text}0`))
      );
      const expected =
        axis === "row"
          ? shifted(typed, from, to)
          : typed.map((row) => shifted(row, from, to));
      expect(grid(a)).toEqual(expected);
      expect(b.getJSON()).toEqual(a.getJSON());
      expect(strays(a)).toEqual([]);

      // one undo puts the order back and keeps what was typed
      a.commands.undo();
      sync();
      expect(grid(a)).toEqual(typed);
      expect(b.getJSON()).toEqual(a.getJSON());
      expect(strays(a)).toEqual([]);
    }
  );
});
