import type { JSONContent } from "@tiptap/core";

import { MARK_COLORS } from "@/components/pages/marks";

import { pageEditorSchema } from "@/lib/pages/page-editor-schema";
import {
  TABLE_MAX_CELL_LENGTH,
  TABLE_MAX_COLUMNS,
  TABLE_MAX_ROWS_PER_WRITE,
  TableConflictError,
  TableInputError,
  appendRows,
  buildTable,
  cellValue,
  readTable,
  updateRow,
} from "@/lib/pages/table-data";

const COLUMNS = [
  { name: "Item" },
  { name: "Price", type: "number" as const },
  { name: "State", type: "select" as const, options: ["Open", "Done"] },
  { name: "Paid", type: "checkbox" as const },
  { name: "Due", type: "date" as const },
  { name: "Link", type: "url" as const },
];

const column = (type: Parameters<typeof cellValue>[0]["type"]) => ({
  name: "C",
  type,
  options: [{ label: "Open", color: MARK_COLORS[0].id }],
});

/** A table as the editor writes it today: no types, one merged cell optional. */
function plainTable(colspan = 1): JSONContent {
  const cell = (type: string, text: string, span = 1) => ({
    type,
    attrs: { colspan: span, rowspan: 1 },
    content: [
      {
        type: "paragraph",
        ...(text ? { content: [{ type: "text", text }] } : {}),
      },
    ],
  });
  return {
    type: "table",
    attrs: { blockId: "t1" },
    content: [
      {
        type: "tableRow",
        content: [cell("tableHeader", "A"), cell("tableHeader", "B")],
      },
      {
        type: "tableRow",
        content:
          colspan > 1
            ? [cell("tableCell", "wide", colspan)]
            : [cell("tableCell", "1"), cell("tableCell", "")],
      },
    ],
  };
}

describe("table values", () => {
  it.each([
    ["number", "1 000,5", "1000.5"],
    ["number", "1,234", "1234"],
    ["number", "1,5", "1.5"],
    ["number", "1.50", "1.50"],
    ["number", "12345678901234567890", "12345678901234567890"],
    ["number", -3, "-3"],
    ["checkbox", true, "Yes"],
    ["checkbox", "no", "No"],
    ["checkbox", 1, "Yes"],
    ["date", " 2026-02-28 ", "2026-02-28"],
    ["url", "https://needt.app/a?b=1", "https://needt.app/a?b=1"],
    ["select", "open", "Open"],
    ["text", "=1+1", "=1+1"],
    ["number", "", ""],
    ["date", null, ""],
  ] as const)("%s accepts %j", (type, input, expected) => {
    expect(cellValue(column(type), input)).toBe(expected);
  });

  it.each([
    ["number", "twelve", "is not a number"],
    ["number", "0x1A", "is not a number"],
    ["number", "1e999", "is not a number"],
    ["number", true, "is not a number"],
    ["checkbox", "maybe", "is not yes or no"],
    ["checkbox", 2, "is not yes or no"],
    ["date", "2026-02-30", "is not a real date"],
    ["date", "28.02.2026", "is not a real date"],
    ["url", "javascript:alert(1)", "is not a web address"],
    ["url", "needt.app", "is not a web address"],
    ["select", "Later", "is not one of the options (Open)"],
    ["text", "x".repeat(TABLE_MAX_CELL_LENGTH + 1), "at most 4000"],
  ] as const)("%s refuses %j", (type, input, message) => {
    expect(() => cellValue(column(type), input)).toThrow(TableInputError);
    expect(() => cellValue(column(type), input)).toThrow(message);
  });
});

describe("table JSON", () => {
  it("builds a table the page schema accepts and reads it back", () => {
    const table = buildTable(
      COLUMNS,
      [
        ["Coat", 120, "done", true, "2026-12-31", "https://example.com"],
        { item: "two\nlines", PAID: false },
      ],
      "t1"
    );
    expect(() => pageEditorSchema.nodeFromJSON(table).check()).not.toThrow();
    const data = readTable(table);
    expect(data.header).toBe(true);
    expect(data.regular).toBe(true);
    expect(data.columns.map((c) => [c.name, c.type])).toEqual([
      ["Item", "text"],
      ["Price", "number"],
      ["State", "select"],
      ["Paid", "checkbox"],
      ["Due", "date"],
      ["Link", "url"],
    ]);
    expect(data.columns[2].options).toEqual([
      { label: "Open", color: MARK_COLORS[0].id },
      { label: "Done", color: MARK_COLORS[1].id },
    ]);
    expect(data.rows).toEqual([
      ["Coat", "120", "Done", "Yes", "2026-12-31", "https://example.com"],
      ["two\nlines", "", "", "No", "", ""],
    ]);
    // A text column carries no attribute, so it stays a plain table cell.
    expect(table.content![0].content![0].attrs).not.toHaveProperty("colType");
  });

  it("appends and updates without touching anything else", () => {
    const table = buildTable(COLUMNS, [["Coat", "120"]], "t1");
    const before = JSON.stringify(table);
    const appended = appendRows(table, [{ Item: "Bag", State: "open" }]);
    expect(readTable(appended).rows[1].slice(0, 3)).toEqual([
      "Bag",
      "",
      "Open",
    ]);
    const updated = updateRow(appended, 1, { price: "99" }, { Item: "Coat" });
    expect(readTable(updated).rows[0].slice(0, 2)).toEqual(["Coat", "99"]);
    expect(readTable(updated).rows[1]).toEqual(readTable(appended).rows[1]);
    expect(JSON.stringify(table)).toBe(before);
  });

  it("keeps a bad value a person typed into a typed column", () => {
    const table = buildTable(COLUMNS, [["Coat"]], "t1");
    table.content![1].content![1].content = [
      { type: "paragraph", content: [{ type: "text", text: "about 5" }] },
    ];
    const updated = updateRow(table, 1, { Item: "Jacket" });
    expect(readTable(updated).rows[0][1]).toBe("about 5");
  });

  it("works on an existing table with no column attributes", () => {
    const data = readTable(appendRows(plainTable(), [["2", "3"]]));
    expect(data.columns).toEqual([
      { name: "A", type: "text", options: [] },
      { name: "B", type: "text", options: [] },
    ]);
    expect(data.rows).toEqual([
      ["1", ""],
      ["2", "3"],
    ]);
  });

  it("names the columns of a table without a header row", () => {
    const table = plainTable();
    table.content!.shift();
    const data = readTable(table);
    expect(data.header).toBe(false);
    expect(data.columns.map((c) => c.name)).toEqual(["Column 1", "Column 2"]);
    expect(readTable(updateRow(table, 1, { "Column 2": "x" })).rows).toEqual([
      ["1", "x"],
    ]);
  });

  it("reads a merged table but refuses to change it", () => {
    const table = plainTable(2);
    expect(readTable(table).rows).toEqual([["wide", ""]]);
    expect(() => appendRows(table, [["x"]])).toThrow("merged");
    expect(() => updateRow(table, 1, ["x"])).toThrow("merged");
  });

  it("refuses wrong shapes and sizes with a clear message", () => {
    const table = buildTable(COLUMNS, [["Coat"]], "t1");
    expect(() => buildTable([])).toThrow("at least one column");
    expect(() =>
      buildTable(
        Array.from({ length: TABLE_MAX_COLUMNS + 1 }, (_, i) => ({
          name: `c${i}`,
        }))
      )
    ).toThrow("at most 30 columns");
    expect(() => buildTable([{ name: "A" }, { name: "a" }])).toThrow("twice");
    expect(() => buildTable([{ name: "S", type: "select" }])).toThrow(
      "needs options"
    );
    expect(() => buildTable([{ name: "A", options: ["x"] }])).toThrow(
      "Only a select column"
    );
    expect(() => appendRows(table, [])).toThrow("at least one row");
    expect(() =>
      appendRows(
        table,
        Array.from({ length: TABLE_MAX_ROWS_PER_WRITE + 1 }, () => ["x"])
      )
    ).toThrow("at most 200 rows");
    expect(() => appendRows(table, [["a", 1, "", "", "", "", "x"]])).toThrow(
      "Row 1: A row has 7 values"
    );
    expect(() => appendRows(table, [["ok"], { Nope: "x" }])).toThrow(
      'Row 2: There is no column "Nope"'
    );
    expect(() =>
      appendRows(
        table,
        Array.from({ length: 30 }, () => ["y".repeat(4000)])
      )
    ).toThrow("smaller batches");
    expect(() => updateRow(table, 2, ["x"])).toThrow("rows 1 to 1");
    expect(() => updateRow(table, 0, ["x"])).toThrow(TableInputError);
    expect(() => updateRow(table, 1, {})).toThrow("at least one value");
    expect(() => updateRow(table, 1, ["x"], { Item: "Hat" })).toThrow(
      TableConflictError
    );
  });
});
