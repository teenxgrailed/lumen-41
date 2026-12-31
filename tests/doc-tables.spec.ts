import {
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
  type TestInfo,
  devices,
  expect,
  test,
} from "@playwright/test";
import type { Editor } from "@tiptap/core";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { readTable } from "@/lib/pages/table-data";
import { prisma } from "@/lib/prisma";

import { declinedConsentStorageState } from "./helpers/consent";
import { type V3User, createV3User, signInAs } from "./helpers/v3-user";

/*
 * Tables in a doc, in the real app: the "/" menu, column types, labels,
 * checkbox and date cells, dragging, the "+" edges, undo, the row handle, the table API (with
 * the page closed and open), the .xlsx file, an old untyped table, the public
 * page and the phone.
 *
 * The app under E2E normally runs with COLLABORATION_DISABLED=1. The tests
 * that need the live room run only when it is "0" and a collaboration server
 * listens (COLLABORATION_PUBLIC_URL); otherwise the 409 refusal is checked.
 */
const BASE = process.env.TEST_BASE_URL ?? "http://localhost:3000";
const LIVE = process.env.COLLABORATION_DISABLED === "0";
const SHOTS = process.env.DOC_TABLES_SHOTS ?? "test-results/doc-tables-shots";
const XLSX =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const DESKTOP = { width: 1440, height: 900 };

test.use({ viewport: DESKTOP, actionTimeout: 15_000 });
test.setTimeout(120_000);

/* ───────── seeding ───────── */

type Json = Record<string, unknown>;
type Column = {
  name: string;
  type?: "number" | "select" | "checkbox" | "date" | "url";
  options?: { label: string; color: string }[];
};

const STATUS = [
  { label: "Bought", color: "umber" },
  { label: "Listed", color: "indigo" },
  { label: "Sold", color: "moss" },
];
const BATCH_COLUMNS: Column[] = [
  { name: "Item" },
  { name: "Cost CHF", type: "number" },
  { name: "Status", type: "select", options: STATUS },
  { name: "Listed", type: "checkbox" },
  { name: "Arrived", type: "date" },
];
const BATCH_ROWS = [
  ["Carhartt Detroit jacket", "45", "Listed", "Yes", "2026-12-03"],
  ["Levi's 501 90s", "18", "Sold", "Yes", "2026-12-05"],
  ["Stone Island crewneck", "62", "Bought", "No", "2026-12-11"],
  ["Arc'teryx Beta shell", "120", "Listed", "Yes", "2026-12-14"],
  ["Nike vintage hoodie", "12", "Bought", "No", "2026-12-20"],
];

const paragraph = (text: string): Json => ({
  type: "paragraph",
  ...(text ? { content: [{ type: "text", text }] } : {}),
});

function tableNode(columns: Column[], rows: string[][]): Json {
  const cell = (type: string, text: string, attrs: Json = {}) => ({
    type,
    attrs,
    content: [paragraph(text)],
  });
  return {
    type: "table",
    content: [
      {
        type: "tableRow",
        content: columns.map((c) =>
          cell("tableHeader", c.name, {
            ...(c.type ? { colType: c.type } : {}),
            ...(c.options ? { colOptions: c.options } : {}),
          })
        ),
      },
      ...rows.map((row) => ({
        type: "tableRow",
        content: row.map((text) => cell("tableCell", text)),
      })),
    ],
  };
}

async function seedPage(user: V3User, title: string, nodes: Json[]) {
  const doc = await prisma.page.create({
    data: {
      userId: user.id,
      workspaceId: user.workspaceId,
      title,
      isPrivate: false,
    },
  });
  const ids: string[] = [];
  for (const [index, node] of nodes.entries()) {
    const id = `${doc.id}-b${index}`;
    ids.push(id);
    await prisma.pageBlock.create({
      data: {
        id,
        pageId: doc.id,
        type: node.type === "table" ? "TABLE" : "PARAGRAPH",
        position: (index + 1) * 1024,
        content: {
          json: {
            ...node,
            attrs: { ...((node.attrs as Json) ?? {}), blockId: id },
          },
        } as object,
      },
    });
  }
  return { id: doc.id, blockIds: ids };
}

async function account(page: Page, label: string, theme = "light") {
  const user = await createV3User(label);
  await prisma.userSettings.upsert({
    where: { userId: user.id },
    update: { theme },
    create: { userId: user.id, theme, timeZone: "Europe/Zurich" },
  });
  await signInAs(page, user);
  return user;
}

/* ───────── reading what was saved ───────── */

async function savedTables(pageId: string) {
  const blocks = await prisma.pageBlock.findMany({
    where: { pageId },
    orderBy: { position: "asc" },
  });
  return blocks.flatMap((block) => {
    const json = (block.content as { json?: Json } | null)?.json;
    return json?.type === "table" ? [readTable(json)] : [];
  });
}

async function savedText(pageId: string) {
  const blocks = await prisma.pageBlock.findMany({
    where: { pageId },
    orderBy: { position: "asc" },
  });
  return JSON.stringify(blocks.map((block) => block.content));
}

const savedRows = async (pageId: string) =>
  (await savedTables(pageId))[0]?.rows ?? [];
const savedColumns = async (pageId: string) =>
  (await savedTables(pageId))[0]?.columns.map((c) => `${c.name}:${c.type}`) ??
  [];

const SAVE = { timeout: 30_000 };

/* ───────── the page ───────── */

const editorOf = (page: Page) => page.locator(".needt-page-editor");
const tableOf = (page: Page, nth = 0) =>
  editorOf(page).locator("table").nth(nth);
const rowsOf = (table: Locator) => table.locator("tr");
const cellOf = (table: Locator, row: number, column: number) =>
  table.locator("tr").nth(row).locator(":scope > th, :scope > td").nth(column);

const liveSessions = (pageId: string) =>
  prisma.pageCollaborationSession.count({
    where: { pageId, expiresAt: { gt: new Date() } },
  });

async function openDoc(page: Page, pageId: string, ready: string | RegExp) {
  await page.goto(`/pages/${pageId}`);
  await expect(editorOf(page)).toContainText(ready, { timeout: 60_000 });
  if (LIVE) {
    await expect.poll(() => liveSessions(pageId), SAVE).toBeGreaterThan(0);
  }
  // The sheet eases in when a page opens: handles measured mid-ease are off.
  await page.waitForTimeout(700);
}

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

async function shot(page: Page, info: TestInfo, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  const file = path.join(SHOTS, `${name}.png`);
  await page.screenshot({ path: file, animations: "disabled" });
  await info.attach(name, { path: file, contentType: "image/png" });
}

/** Hover a cell, so its row and column handles and the "+" edges appear. */
async function hoverCell(page: Page, cell: Locator) {
  await cell.scrollIntoViewIfNeeded();
  const box = (await cell.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2 - 2, box.y + box.height / 2 - 2);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator(".needt-table-handle").first()).toBeVisible();
}

async function drag(page: Page, handle: Locator, x: number, y: number) {
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 12 });
  await expect(page.locator(".needt-table-drop")).toBeVisible();
  await page.mouse.up();
}

/** The column's menu, from its handle over the header cell. */
async function setType(
  page: Page,
  table: Locator,
  column: number,
  name: string,
  type: string
) {
  await hoverCell(page, cellOf(table, 0, column));
  await page.getByRole("button", { name: `Column ${name} options` }).click();
  await page.getByRole("menuitemradio", { name: type, exact: true }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
}

/** Where the editor and the browser each think the caret is. */
const whereIsTheCaret = (page: Page) =>
  page.evaluate(() => {
    const root = document.querySelector(".needt-page-editor") as HTMLElement & {
      editor: Editor;
    };
    const { $from } = root.editor.state.selection;
    let editor = "outside";
    for (let depth = $from.depth; depth > 2; depth -= 1) {
      const name = $from.node(depth).type.name;
      if (name === "tableCell" || name === "tableHeader") {
        editor = `${$from.index(depth - 2)}:${$from.index(depth - 1)}`;
      }
    }
    const node = window.getSelection()?.anchorNode;
    const element = node instanceof Element ? node : node?.parentElement;
    const cell = element?.closest<HTMLTableCellElement>("td, th");
    const row = cell?.parentElement as HTMLTableRowElement | undefined;
    const focus = document.activeElement;
    return {
      editor,
      browser:
        cell && row ? `${row.sectionRowIndex}:${cell.cellIndex}` : "outside",
      focus: `${focus?.tagName} ${focus?.getAttribute("aria-label") ?? ""}`,
    };
  });

/** "row:column" of the cell the editor's caret is in, or "outside". */
const caretCell = async (page: Page) => (await whereIsTheCaret(page)).editor;

/*
 * The editor learns of a click a few milliseconds after the browser does. A
 * key sent in between is applied where the caret was before. No hand is that
 * fast, so wait for the editor, as a person in effect does.
 */
async function clickCell(
  page: Page,
  table: Locator,
  row: number,
  column: number
) {
  await cellOf(table, row, column).click();
  await expect.poll(() => caretCell(page)).toBe(`${row}:${column}`);
}

async function typeInCell(
  page: Page,
  table: Locator,
  row: number,
  column: number,
  text: string
) {
  await clickCell(page, table, row, column);
  await page.keyboard.type(text);
}

/* ───────── 1. insert, types, labels, checkbox, date, reload ───────── */

test("Tables: insert from /, set types, fill cells, everything survives a reload", async ({
  page,
}, info) => {
  const errors = watchErrors(page);
  const user = await account(page, "tables-insert");
  const doc = await seedPage(user, "December batch", [
    paragraph("Batch notes"),
  ]);
  await openDoc(page, doc.id, "Batch notes");

  await editorOf(page).locator("p", { hasText: "Batch notes" }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/table");
  await page.getByRole("menuitem", { name: /Table/ }).click();
  const table = tableOf(page);
  await expect(rowsOf(table)).toHaveCount(3);
  await expect(table.locator("tr").first().locator("th")).toHaveCount(3);

  for (const [column, name] of ["Item", "Status", "Listed"].entries()) {
    await typeInCell(page, table, 0, column, name);
  }
  // Two more columns from the "+" edge.
  for (const [column, name] of [
    [3, "Arrived"],
    [4, "Cost CHF"],
  ] as const) {
    await hoverCell(page, cellOf(table, 1, column - 1));
    await page.getByRole("button", { name: "Add column", exact: true }).click();
    await expect(table.locator("tr").first().locator("th, td")).toHaveCount(
      column + 1
    );
    await typeInCell(page, table, 0, column, name);
  }

  await setType(page, table, 1, "Status", "Label");
  await setType(page, table, 2, "Listed", "Checkbox");
  await setType(page, table, 3, "Arrived", "Date");
  await setType(page, table, 4, "Cost CHF", "Number");

  await typeInCell(page, table, 1, 0, "Carhartt Detroit jacket");
  await typeInCell(page, table, 2, 0, "Levi's 501 90s");

  const picker = page.getByRole("combobox", { name: "Find or create a label" });
  const openLabel = async (row: number) => {
    const cell = cellOf(table, row, 1);
    await cell.hover();
    await cell.getByRole("button", { name: "Status: choose label" }).click();
    await expect(picker).toBeVisible();
  };
  // Create a label.
  await openLabel(1);
  await picker.fill("Listed");
  await page.getByRole("option", { name: /Create/ }).click();
  await expect(cellOf(table, 1, 1).locator(".needt-tag")).toHaveText("Listed");
  // Pick the existing one, with the keyboard.
  await openLabel(2);
  await expect(page.getByRole("option", { name: "Listed" })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(cellOf(table, 2, 1).locator(".needt-tag")).toHaveText("Listed");
  // Create a second one over it.
  await openLabel(2);
  await picker.fill("Sold");
  await page.keyboard.press("Enter");
  await expect(cellOf(table, 2, 1).locator(".needt-tag")).toHaveText("Sold");

  const box = cellOf(table, 1, 2).getByRole("checkbox");
  await expect(box).toHaveAttribute("aria-checked", "false");
  await box.click();
  await expect(box).toHaveAttribute("aria-checked", "true");

  // A date by shortcut, and one from the calendar.
  await cellOf(table, 1, 3).hover();
  await cellOf(table, 1, 3)
    .getByRole("button", { name: "Arrived: pick a date" })
    .click();
  // The calendar's day is "Today, ...", the shortcut "Today Tue Dec 29".
  await page.getByRole("button", { name: /^Today [A-Z]/ }).click();
  await expect(cellOf(table, 1, 3).locator(".needt-cell-date")).toBeVisible();
  await cellOf(table, 2, 3).hover();
  await cellOf(table, 2, 3)
    .getByRole("button", { name: "Arrived: pick a date" })
    .click();
  await page
    .getByRole("gridcell")
    .getByRole("button")
    .filter({ hasText: /^15$/ })
    .click();
  await expect(cellOf(table, 2, 3).locator(".needt-cell-date")).toContainText(
    /^15 /
  );
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await typeInCell(page, table, 1, 4, "45");
  await typeInCell(page, table, 2, 4, "18");

  const columns = [
    "Item:text",
    "Status:select",
    "Listed:checkbox",
    "Arrived:date",
    "Cost CHF:number",
  ];
  await expect.poll(() => savedColumns(doc.id), SAVE).toEqual(columns);
  await expect
    .poll(async () => (await savedRows(doc.id)).map((r) => r[4]), SAVE)
    .toEqual(["45", "18"]);
  const saved = (await savedTables(doc.id))[0];
  expect(saved.columns[1].options.map((o) => o.label)).toEqual([
    "Listed",
    "Sold",
  ]);
  expect(saved.rows[0].slice(0, 3)).toEqual([
    "Carhartt Detroit jacket",
    "Listed",
    "Yes",
  ]);
  expect(saved.rows[0][3]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(saved.rows[1][1]).toBe("Sold");
  expect(saved.rows[1][3]).toMatch(/^\d{4}-\d{2}-15$/);

  await page.reload();
  await openDoc(page, doc.id, "Carhartt Detroit jacket");
  await expect(cellOf(table, 1, 1).locator(".needt-tag")).toHaveText("Listed");
  await expect(cellOf(table, 2, 1).locator(".needt-tag")).toHaveText("Sold");
  await expect(cellOf(table, 1, 2).getByRole("checkbox")).toHaveAttribute(
    "aria-checked",
    "true"
  );
  await expect(cellOf(table, 2, 2).getByRole("checkbox")).toHaveAttribute(
    "aria-checked",
    "false"
  );
  await expect(cellOf(table, 2, 3).locator(".needt-cell-date")).toContainText(
    /^15 /
  );
  await expect(table.locator('[data-col-head="number"]')).toHaveCount(1);
  await shot(page, info, "built-by-hand-1440-light");
  expect(errors).toEqual([]);
});

/* ───────── 1b. the cell clicked after a date was picked ───────── */

/* Everything here is done at a person's pace: a second between the steps. */
for (const how of ["a calendar day", "the Today shortcut"] as const) {
  test(`Tables: after picking ${how}, typing goes into the cell clicked next`, async ({
    page,
  }, info) => {
    const user = await account(page, "tables-date");
    const doc = await seedPage(user, "Date batch", [
      paragraph("Above the table"),
      tableNode(
        [
          { name: "Item" },
          { name: "Arrived", type: "date" },
          { name: "Cost CHF", type: "number" },
        ],
        [
          ["Carhartt", "", ""],
          ["Levi's", "", ""],
        ]
      ),
      paragraph("Below the table"),
    ]);
    await openDoc(page, doc.id, "Above the table");
    const table = tableOf(page);
    await clickCell(page, table, 1, 0);
    await page.keyboard.press("End");
    await page.keyboard.type(" jacket", { delay: 80 });

    await cellOf(table, 1, 1).hover();
    await cellOf(table, 1, 1)
      .getByRole("button", { name: "Arrived: pick a date" })
      .click();
    if (how === "a calendar day") {
      await page
        .getByRole("gridcell")
        .getByRole("button")
        .filter({ hasText: /^15$/ })
        .click();
    } else {
      await page.getByRole("button", { name: /^Today [A-Z]/ }).click();
    }
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.waitForTimeout(1_500);

    await cellOf(table, 1, 2).click();
    await page.waitForTimeout(1_000);
    await page.keyboard.type("45", { delay: 150 });
    await page.waitForTimeout(500);
    await shot(page, info, `date-then-type-${how.split(" ").pop()}`);

    await expect
      .poll(async () => (await savedRows(doc.id))[0], SAVE)
      .toEqual([
        "Carhartt jacket",
        expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        "45",
      ]);
  });
}

/*
 * A key sent in the same instant as the click can reach the editor while its
 * caret is still in the date cell picked before. The date must stay.
 */
test("Tables: two dates picked, typing right after a click keeps the dates", async ({
  page,
}) => {
  const user = await account(page, "tables-date-fast");
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const doc = await seedPage(user, "Date batch", [
      paragraph("Above the table"),
      tableNode(
        [
          { name: "Item" },
          { name: "Arrived", type: "date" },
          { name: "Cost CHF", type: "number" },
        ],
        [
          ["Carhartt", "", ""],
          ["Levi's", "", ""],
        ]
      ),
      paragraph("Below the table"),
    ]);
    await openDoc(page, doc.id, "Above the table");
    const table = tableOf(page);
    await typeInCell(page, table, 1, 0, " jacket");
    for (const row of [1, 2]) {
      await cellOf(table, row, 1).hover();
      await cellOf(table, row, 1)
        .getByRole("button", { name: "Arrived: pick a date" })
        .click();
      if (row === 1) {
        await page.getByRole("button", { name: /^Today [A-Z]/ }).click();
      } else {
        await page
          .getByRole("gridcell")
          .getByRole("button")
          .filter({ hasText: /^15$/ })
          .click();
      }
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
    const dates = async () => (await savedRows(doc.id)).map((r) => r[1]);
    await expect
      .poll(async () => (await dates()).filter(Boolean).length, SAVE)
      .toBe(2);
    const picked = await dates();

    // No wait between the click and the keys.
    await cellOf(table, 1, 2).click();
    await page.keyboard.type("45");

    await expect
      .poll(async () => (await savedRows(doc.id))[0][2], SAVE)
      .toBe("45");
    await page.waitForTimeout(500);
    expect(await dates(), `attempt ${attempt}`).toEqual(picked);
    expect((await savedRows(doc.id))[1][2]).toBe("");
  }
});

/* ───────── 2. dragging, "+", undo ───────── */

test("Tables: drag a row and a column, add with both + edges", async ({
  page,
}) => {
  const errors = watchErrors(page);
  const user = await account(page, "tables-drag");
  const doc = await seedPage(user, "Drag batch", [
    paragraph("Above the table"),
    tableNode(BATCH_COLUMNS, BATCH_ROWS.slice(0, 4)),
    paragraph("Below the table"),
  ]);
  await openDoc(page, doc.id, "Above the table");
  const table = tableOf(page);
  const items = async () => (await savedRows(doc.id)).map((r) => r.join("|"));

  // Row 1 (Carhartt) below row 3 (Stone Island).
  await hoverCell(page, cellOf(table, 1, 0));
  const target = (await cellOf(table, 3, 0).boundingBox())!;
  const rowHandle = page.getByRole("button", { name: "Row 2 options" });
  const rowBox = (await rowHandle.boundingBox())!;
  await drag(page, rowHandle, rowBox.x + 6, target.y + target.height * 0.8);
  const order = [1, 2, 0, 3].map((i) => BATCH_ROWS[i].join("|"));
  await expect.poll(items, SAVE).toEqual(order);
  await expect(cellOf(table, 3, 0)).toContainText("Carhartt");

  // Column "Item" to the right of "Cost CHF".
  await page.mouse.move(5, 5);
  await hoverCell(page, cellOf(table, 0, 0));
  const to = (await cellOf(table, 0, 1).boundingBox())!;
  const columnHandle = page.getByRole("button", {
    name: "Column Item options",
  });
  const handleBox = (await columnHandle.boundingBox())!;
  await drag(page, columnHandle, to.x + to.width * 0.8, handleBox.y + 6);
  await expect
    .poll(() => savedColumns(doc.id), SAVE)
    .toEqual([
      "Cost CHF:number",
      "Item:text",
      "Status:select",
      "Listed:checkbox",
      "Arrived:date",
    ]);
  await expect
    .poll(async () => (await savedRows(doc.id)).map((r) => r[1]), SAVE)
    .toEqual([1, 2, 0, 3].map((i) => BATCH_ROWS[i][0]));

  await page.mouse.move(5, 5);
  await hoverCell(page, cellOf(table, 2, 2));
  await page.getByRole("button", { name: "Add row", exact: true }).click();
  await expect(rowsOf(table)).toHaveCount(6);
  await hoverCell(page, cellOf(table, 2, 2));
  await page.getByRole("button", { name: "Add column", exact: true }).click();
  await expect(table.locator("tr").first().locator("th, td")).toHaveCount(6);
  await expect.poll(async () => (await savedRows(doc.id)).length, SAVE).toBe(5);
  await expect
    .poll(async () => (await savedColumns(doc.id)).length, SAVE)
    .toBe(6);

  await page.reload();
  await openDoc(page, doc.id, "Above the table");
  await expect(rowsOf(table)).toHaveCount(6);
  await expect(cellOf(table, 3, 1)).toContainText("Carhartt");
  expect(errors).toEqual([]);
});

/** What every cell of the table shows, row by row. */
const grid = (table: Locator) =>
  table
    .locator("tr")
    .evaluateAll((rows) =>
      rows.map((row) =>
        Array.from(row.children, (cell) => cell.textContent ?? "")
      )
    );

/*
 * Undo is pressed with nothing clicked after the change: the key has to reach
 * the editor from wherever the change left the focus.
 */
const CHANGES: {
  name: string;
  change: (page: Page, table: Locator) => Promise<void>;
}[] = [
  {
    name: 'the "+" column edge',
    change: async (page, table) => {
      await hoverCell(page, cellOf(table, 2, 2));
      await page
        .getByRole("button", { name: "Add column", exact: true })
        .click();
    },
  },
  {
    name: 'the "+" row edge',
    change: async (page, table) => {
      await hoverCell(page, cellOf(table, 2, 2));
      await page.getByRole("button", { name: "Add row", exact: true }).click();
    },
  },
  {
    name: "a row drag",
    change: async (page, table) => {
      await hoverCell(page, cellOf(table, 1, 0));
      const target = (await cellOf(table, 3, 0).boundingBox())!;
      const handle = page.getByRole("button", { name: "Row 2 options" });
      const box = (await handle.boundingBox())!;
      await drag(page, handle, box.x + 6, target.y + target.height * 0.8);
    },
  },
  {
    name: "a column drag",
    change: async (page, table) => {
      await hoverCell(page, cellOf(table, 0, 0));
      const target = (await cellOf(table, 0, 1).boundingBox())!;
      const handle = page.getByRole("button", { name: "Column Item options" });
      const box = (await handle.boundingBox())!;
      await drag(page, handle, target.x + target.width * 0.8, box.y + 6);
    },
  },
];

for (const { name, change } of CHANGES) {
  test(`Tables: Ctrl+Z after ${name} takes back exactly that`, async ({
    page,
  }) => {
    const user = await account(page, "tables-undo");
    const doc = await seedPage(user, "Undo batch", [
      paragraph("Above the table"),
      tableNode(BATCH_COLUMNS, BATCH_ROWS.slice(0, 4)),
      paragraph("Below the table"),
    ]);
    await openDoc(page, doc.id, "Above the table");
    const table = tableOf(page);
    await expect(cellOf(table, 1, 2).locator(".needt-tag")).toBeVisible();
    const shown = await grid(table);
    const saved = (await savedTables(doc.id))[0];

    await change(page, table);
    await expect.poll(() => grid(table)).not.toEqual(shown);
    await expect
      .poll(async () => (await savedTables(doc.id))[0], SAVE)
      .not.toEqual(saved);

    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => grid(table), { timeout: 5_000 }).toEqual(shown);
    await expect
      .poll(async () => (await savedTables(doc.id))[0], SAVE)
      .toEqual(saved);
    await expect(editorOf(page)).toContainText("Above the table");
    await expect(editorOf(page)).toContainText("Below the table");
  });
}

/* ───────── the row handle ───────── */

test("Tables: the row handle stays clear of the text and can be reached", async ({
  page,
}, info) => {
  const user = await account(page, "tables-handle");
  const doc = await seedPage(user, "December batch", [
    paragraph("Winter drop"),
    tableNode(BATCH_COLUMNS, BATCH_ROWS),
    paragraph("After the table"),
  ]);
  await openDoc(page, doc.id, "Winter drop");
  const table = tableOf(page);
  for (let row = 0; row <= BATCH_ROWS.length; row += 1) {
    const cell = cellOf(table, row, 0);
    await page.mouse.move(5, 5);
    await hoverCell(page, cell);
    const handle = page.getByRole("button", { name: `Row ${row + 1} options` });
    await expect(handle).toBeVisible();
    // Where the words are, not the cell around them.
    const text = await cell.locator("p").evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const { left, top, height } = range.getBoundingClientRect();
      return { left, top, height };
    });
    const box = (await handle.boundingBox())!;
    expect(box.x + box.width, `row ${row}`).toBeLessThanOrEqual(text.left);
    // From the first letter to the handle, a few pixels at a time.
    const from = { x: text.left + 4, y: box.y + box.height / 2 };
    const to = box.x + box.width / 2;
    for (let x = from.x; x > to; x -= 2) {
      await page.mouse.move(x, from.y);
      // The handles follow the pointer a frame later.
      await page.evaluate(
        () =>
          new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done))
          )
      );
      expect(await handle.isVisible(), `row ${row} at x ${x}`).toBe(true);
    }
    await page.mouse.move(to, from.y);
    await page.waitForTimeout(200);
    await expect(handle).toBeVisible();
    if (row === 2) await shot(page, info, "row-handle-hover-1440-light");
  }
  await page.getByRole("button", { name: "Row 6 options" }).click();
  await expect(page.getByRole("menu")).toBeVisible();
});

/* ───────── 3. the API ───────── */

const apiTable = {
  columns: [
    { name: "Item" },
    { name: "Cost CHF", type: "number" },
    {
      name: "Status",
      type: "select",
      options: ["Bought", "Listed", "Sold"],
    },
    { name: "Listed", type: "checkbox" },
    { name: "Arrived", type: "date" },
  ],
  rows: [["Carhartt Detroit jacket", 45, "Listed", true, "2026-12-03"]],
};

/** The signed-in person's own call, with the cookies of the page. */
async function post(page: Page, url: string, data: unknown) {
  const response = await page.request.post(url, {
    data: data as object,
    headers: { origin: BASE },
  });
  return { status: response.status(), body: await response.json() };
}

async function storedAfterLeaving(page: Page, pageId: string) {
  // Not about:blank: the sign-in script cannot use its sessionStorage.
  await page.goto("/robots.txt");
  if (LIVE) await expect.poll(() => liveSessions(pageId), SAVE).toBe(0);
}

test("Tables API: a new table shows in the page, rows appended while it is closed stay", async ({
  page,
}) => {
  const errors = watchErrors(page);
  const user = await account(page, "tables-api");
  const doc = await seedPage(user, "API batch", [paragraph("Made by API")]);
  const tables = `/api/pages/${doc.id}/tables`;

  const made = await post(page, tables, apiTable);
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const rows = `${tables}/${made.body.tableId}/rows`;
  // Never opened yet.
  const first = await post(page, rows, {
    rows: [["Levi's 501 90s", 18, "Bought", false, "2026-12-05"]],
  });
  expect(first.status, JSON.stringify(first.body)).toBe(200);

  await openDoc(page, doc.id, "Levi's 501 90s");
  const table = tableOf(page);
  await expect(rowsOf(table)).toHaveCount(3);
  await expect(cellOf(table, 1, 2).locator(".needt-tag")).toHaveText("Listed");
  await expect(cellOf(table, 1, 3).getByRole("checkbox")).toHaveAttribute(
    "aria-checked",
    "true"
  );
  // An edit by hand, so an open page has stored its own state.
  // At the left edge: the table bar can lie over the right of this line (see
  // "opens without the table bar" below).
  await editorOf(page)
    .locator("p", { hasText: "Made by API" })
    .click({ position: { x: 20, y: 10 } });
  // Without a collaboration server the caret starts in the table's last cell:
  // wait until it has left (see clickCell).
  await expect.poll(() => caretCell(page)).toBe("outside");
  await page.keyboard.press("End");
  await page.keyboard.type(" and by hand");
  await expect.poll(() => savedText(doc.id), SAVE).toContain("and by hand");
  await storedAfterLeaving(page, doc.id);

  // Opened before, closed now.
  const second = await post(page, rows, {
    rows: [["Stone Island crewneck", 62, "Sold", false, "2026-12-11"]],
  });
  expect(second.status, JSON.stringify(second.body)).toBe(200);
  expect(second.body.live).toBe(false);

  await openDoc(page, doc.id, "Stone Island crewneck");
  await expect(rowsOf(table)).toHaveCount(4);
  await expect(editorOf(page)).toContainText("Made by API and by hand");
  await page.waitForTimeout(3_000);
  expect((await savedRows(doc.id)).length).toBe(3);
  expect(errors).toEqual([]);
});

test("Tables API: rows appended to an open page appear at once and typing survives", async ({
  page,
}, info) => {
  test.skip(!LIVE, "needs a collaboration server");
  const errors = watchErrors(page);
  const user = await account(page, "tables-live");
  const doc = await seedPage(user, "Live batch", [
    paragraph("Intro line"),
    tableNode(BATCH_COLUMNS, BATCH_ROWS.slice(0, 2)),
    paragraph("Notes:"),
  ]);
  await openDoc(page, doc.id, "Intro line");
  await page.evaluate(() => {
    (window as unknown as { __noReload: boolean }).__noReload = true;
  });
  const table = tableOf(page);
  await expect(rowsOf(table)).toHaveCount(3);
  await editorOf(page).locator("p", { hasText: "Notes:" }).click();
  await page.keyboard.press("End");

  const sentence =
    " the courier comes on Friday, photograph the shell before listing it";
  const typing = page.keyboard.type(sentence, { delay: 60 });
  await page.waitForTimeout(800);
  const rows = `/api/pages/${doc.id}/tables/${doc.blockIds[1]}/rows`;
  const first = await post(page, rows, {
    rows: [["Stone Island crewneck", 62, "Bought", false, "2026-12-11"]],
  });
  expect(first.status, JSON.stringify(first.body)).toBe(200);
  const second = await post(page, rows, {
    rows: [["Arc'teryx Beta shell", 120, "Listed", true, "2026-12-14"]],
  });
  expect(second.status, JSON.stringify(second.body)).toBe(200);
  await typing;
  expect(first.body.live).toBe(true);
  expect(second.body.live).toBe(true);

  await expect(rowsOf(table)).toHaveCount(5);
  await expect(cellOf(table, 3, 0)).toContainText("Stone Island crewneck");
  await expect(cellOf(table, 4, 2).locator(".needt-tag")).toHaveText("Listed");
  await expect(editorOf(page).locator("p", { hasText: "Notes:" })).toHaveText(
    `Notes:${sentence}`
  );

  // A second table, made while the page is open.
  const made = await post(page, `/api/pages/${doc.id}/tables`, apiTable);
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  await expect(editorOf(page).locator("table")).toHaveCount(2);
  expect(
    await page.evaluate(
      () => (window as unknown as { __noReload?: boolean }).__noReload
    )
  ).toBe(true);
  await shot(page, info, "api-rows-on-open-page-1440-light");

  await expect.poll(async () => (await savedRows(doc.id)).length, SAVE).toBe(4);
  await expect.poll(() => savedText(doc.id), SAVE).toContain(sentence.trim());
  await page.reload();
  await openDoc(page, doc.id, "Arc'teryx Beta shell");
  await expect(rowsOf(table)).toHaveCount(5);
  await expect(editorOf(page).locator("table")).toHaveCount(2);
  await expect(editorOf(page)).toContainText(`Notes:${sentence}`);
  expect(errors).toEqual([]);
});

test("Tables API: a page held by a room that cannot be used answers 409", async ({
  page,
}) => {
  test.skip(LIVE, "only when collaboration is switched off");
  const user = await account(page, "tables-409");
  const doc = await seedPage(user, "Held batch", [
    tableNode(BATCH_COLUMNS, BATCH_ROWS.slice(0, 1)),
  ]);
  await prisma.pageCollaborationSession.create({
    data: {
      pageId: doc.id,
      sessionId: "e2e-held",
      expiresAt: new Date(Date.now() + 60_000),
    },
  });
  const answer = await post(
    page,
    `/api/pages/${doc.id}/tables/${doc.blockIds[0]}/rows`,
    { rows: [["Nike vintage hoodie", 12, "Bought", false, "2026-12-20"]] }
  );
  expect(answer.status, JSON.stringify(answer.body)).toBe(409);
  expect(answer.body.error).toBe("PAGE_COLLABORATION_ACTIVE");
  expect((await savedRows(doc.id)).length).toBe(1);
});

/* ───────── 4. .xlsx ───────── */

test("Tables: the .xlsx download is a spreadsheet with the rows", async ({
  page,
}, info) => {
  const user = await account(page, "tables-xlsx");
  const doc = await seedPage(user, "Excel batch", [
    tableNode(BATCH_COLUMNS, BATCH_ROWS),
  ]);
  const response = await page.request.get(
    `/api/pages/${doc.id}/tables/${doc.blockIds[0]}?format=xlsx`
  );
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toBe(XLSX);
  expect(response.headers()["content-disposition"]).toContain(
    'filename="Excel-batch.xlsx"'
  );
  const file = info.outputPath("batch.xlsx");
  writeFileSync(file, await response.body());
  // Fails on a broken archive (bad CRC, cut file).
  expect(execFileSync("unzip", ["-t", file]).toString()).toContain(
    "No errors detected"
  );
  const xml = execFileSync("unzip", ["-p", file, "xl/*.xml"]).toString();
  for (const text of ["Cost CHF", "Carhartt Detroit jacket", "Sold"]) {
    expect(xml).toContain(text);
  }
});

/* ───────── 5. an old table without types ───────── */

test("Tables: an old table without column types opens unchanged and stays editable", async ({
  page,
}, info) => {
  const errors = watchErrors(page);
  const user = await account(page, "tables-old");
  const names = ["Item", "In stock", "Date", "Link"];
  const rows = [
    ["Carhartt Detroit jacket", "Yes", "2026-12-03", "https://example.com/a"],
    ["Levi's 501 90s", "1,5", "tomorrow", ""],
  ];
  const doc = await seedPage(user, "Old notes", [
    paragraph("An old page"),
    tableNode(
      names.map((name) => ({ name })),
      rows
    ),
  ]);
  await openDoc(page, doc.id, "An old page");
  const table = tableOf(page);
  await expect(rowsOf(table)).toHaveCount(3);
  for (const [r, row] of [names, ...rows].entries()) {
    for (const [c, text] of row.entries()) {
      await expect(cellOf(table, r, c)).toHaveText(text);
    }
  }
  await expect(table.locator("[data-cell-type], [data-col-head]")).toHaveCount(
    0
  );
  await expect(table.locator(".needt-tag, [role=checkbox]")).toHaveCount(0);
  await page.waitForTimeout(3_000);
  const before = (await savedTables(doc.id))[0];
  expect(before.rows).toEqual(rows);
  expect(before.columns.map((c) => c.type)).toEqual(Array(4).fill("text"));
  await shot(page, info, "old-untyped-table-1440-light");

  await clickCell(page, table, 2, 0);
  await page.keyboard.press("End");
  await page.keyboard.type(" W32");
  // Tab from the last cell adds a row.
  await clickCell(page, table, 2, 3);
  await page.keyboard.press("Tab");
  await page.keyboard.type("Stone Island crewneck");
  await expect(rowsOf(table)).toHaveCount(4);
  // So does the "+" edge, and typing goes into the new row.
  await hoverCell(page, cellOf(table, 2, 0));
  await page.getByRole("button", { name: "Add row", exact: true }).click();
  await expect(rowsOf(table)).toHaveCount(5);
  await page.keyboard.type("Nike vintage hoodie");
  await expect
    .poll(async () => (await savedRows(doc.id)).map((r) => r[0]), SAVE)
    .toEqual([
      "Carhartt Detroit jacket",
      "Levi's 501 90s W32",
      "Stone Island crewneck",
      "Nike vintage hoodie",
    ]);
  expect((await savedTables(doc.id))[0].columns.map((c) => c.type)).toEqual(
    Array(4).fill("text")
  );
  expect(errors).toEqual([]);
});

/*
 * Not asserted here: without a collaboration server, a page that ends in a
 * table opens with the table bar showing, though nothing was clicked (the
 * caret lands in the last cell when the saved blocks are put in the editor,
 * and PageTableBar's shouldShow does not ask for focus). main does the same.
 */

/* ───────── 6. the public page ───────── */

test("Tables: the published page shows the table with no controls", async ({
  page,
  browser,
}, info) => {
  const user = await account(page, "tables-public");
  const doc = await seedPage(user, "Public batch", [
    paragraph("Winter drop"),
    tableNode(
      [...BATCH_COLUMNS, { name: "Link", type: "url" }],
      BATCH_ROWS.map((row, i) => [...row, `https://example.com/item-${i}`])
    ),
  ]);
  const published = await post(page, `/api/pages/${doc.id}/publication`, {});
  expect(published.status, JSON.stringify(published.body)).toBe(200);

  const context = await browser.newContext({
    baseURL: BASE,
    viewport: DESKTOP,
    serviceWorkers: "block",
    storageState: declinedConsentStorageState(BASE),
  });
  const visitor = await context.newPage();
  const errors = watchErrors(visitor);
  await visitor.goto(new URL(published.body.url).pathname);
  const table = tableOf(visitor);
  await expect(rowsOf(table)).toHaveCount(6, { timeout: 60_000 });
  await expect(editorOf(visitor)).toHaveAttribute("contenteditable", "false");
  await expect(cellOf(table, 1, 2).locator(".needt-tag")).toHaveText("Listed");
  await expect(cellOf(table, 1, 3).getByRole("img")).toHaveAttribute(
    "aria-label",
    "Listed: checked"
  );
  await expect(cellOf(table, 1, 4)).toContainText("3 Dec 2026");

  await cellOf(table, 2, 0).hover();
  await cellOf(table, 2, 0).click();
  await visitor.waitForTimeout(500);
  await expect(
    visitor.locator(
      ".needt-table-controls, .needt-table-bar, .needt-table-handle, .needt-table-add"
    )
  ).toHaveCount(0);
  await expect(
    table.locator("button, input, select, [role=checkbox]")
  ).toHaveCount(0);
  await shot(visitor, info, "public-page-1440");
  expect(errors).toEqual([]);
  await context.close();
});

/* ───────── 7. the phone ───────── */

async function phoneContext(browser: Browser, theme: "light" | "dark") {
  const context = await browser.newContext({
    ...devices["iPhone 14"],
    viewport: { width: 390, height: 844 },
    serviceWorkers: "block",
    baseURL: BASE,
    colorScheme: theme,
    storageState: declinedConsentStorageState(BASE),
  });
  const page = await context.newPage();
  const user = await account(page, `tables-phone-${theme}`, theme);
  await context.addCookies([{ name: "needt-ui", value: "phone", url: BASE }]);
  return { context, page, user };
}

/** Whether the window or anything that holds the table scrolls sideways. */
const sideways = (page: Page) =>
  page.evaluate(() => {
    const scrollers: string[] = [];
    let element = document.querySelector(
      ".needt-page-editor .tableWrapper"
    )?.parentElement;
    for (; element; element = element.parentElement) {
      if (
        element.scrollWidth > element.clientWidth + 1 &&
        /auto|scroll/.test(getComputedStyle(element).overflowX)
      ) {
        scrollers.push(element.outerHTML.slice(0, 120));
      }
    }
    window.scrollTo(500, window.scrollY);
    return {
      windowX: window.scrollX,
      documentExtra: document.documentElement.scrollWidth - window.innerWidth,
      scrollers,
    };
  });

test("Tables on a phone: the table scrolls sideways, not the page, and its bar works", async ({
  browser,
}, info) => {
  const { context, page, user } = await phoneContext(browser, "light");
  const errors = watchErrors(page);
  const doc = await seedPage(user, "Phone batch", [
    paragraph("Winter drop"),
    tableNode(BATCH_COLUMNS, BATCH_ROWS),
    paragraph("After the table"),
  ]);
  await openDoc(page, doc.id, "Winter drop");
  const table = tableOf(page);
  await expect(rowsOf(table)).toHaveCount(6);
  const wrapper = editorOf(page).locator(".tableWrapper");
  const sizes = await wrapper.evaluate((el) => ({
    scroll: el.scrollWidth,
    client: el.clientWidth,
    right: el.getBoundingClientRect().right,
  }));
  expect(sizes.scroll).toBeGreaterThan(sizes.client);
  expect(sizes.right).toBeLessThanOrEqual(390);
  expect(await sideways(page)).toEqual({
    windowX: 0,
    documentExtra: 0,
    scrollers: [],
  });

  // A finger swipe over the table moves the table.
  const cdp = await context.newCDPSession(page);
  /** A finger put down at x, dragged 200px left in small steps, lifted. */
  const swipeLeft = async (x: number, y: number) => {
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", at: number) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x: at, y: Math.round(y) }],
      });
    await touch("touchStart", x);
    for (let step = 1; step <= 20; step += 1) {
      await touch("touchMove", x - step * 10);
      await page.waitForTimeout(16);
    }
    await touch("touchEnd", x - 200);
    await page.waitForTimeout(800);
  };
  const box = (await cellOf(table, 2, 1).boundingBox())!;
  const at = { x: 300, y: box.y + box.height / 2 };
  await swipeLeft(at.x, at.y);
  const moved = await wrapper.evaluate((el) => el.scrollLeft);
  // The same gesture on a plain scroller of the test's own, to know that the
  // gesture itself works here.
  await page.evaluate(() => {
    const control = document.createElement("div");
    control.id = "e2e-swipe";
    control.style.cssText =
      "position:fixed;left:0;top:300px;width:390px;height:120px;" +
      "overflow-x:auto;z-index:2147483647;background:#ddd";
    control.innerHTML = '<div style="width:1200px;height:100px"></div>';
    document.body.appendChild(control);
  });
  await swipeLeft(300, 360);
  const control = await page.evaluate(() => {
    const element = document.getElementById("e2e-swipe")!;
    const left = element.scrollLeft;
    element.remove();
    return left;
  });
  const under = await page.evaluate(({ x, y }) => {
    const chain: string[] = [];
    let element = document.elementFromPoint(x, y);
    for (; element; element = element.parentElement) {
      const style = getComputedStyle(element);
      if (style.touchAction !== "auto" || style.overflowX !== "visible") {
        chain.push(
          `${element.tagName}.${element.classList[0] ?? ""}` +
            ` touch=${style.touchAction} x=${style.overflowX}`
        );
      }
    }
    return chain.join(" < ");
  }, at);
  console.log(`swipe: table ${moved}, control ${control}; ${under}`);
  expect
    .soft(control, "the gesture moves a plain scroller")
    .toBeGreaterThan(40);
  expect.soft(moved, "the swipe moves the table").toBeGreaterThan(40);
  expect(await page.evaluate(() => window.scrollX)).toBe(0);
  // Scrolled by code, the table still has to reach its last column.
  await wrapper.evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
  await expect(cellOf(table, 1, 4)).toBeInViewport();
  await shot(page, info, "phone-scrolled-390-light");
  await wrapper.evaluate((el) => el.scrollTo({ left: 0 }));

  // The bar over the table, by touch.
  await cellOf(table, 2, 0).tap();
  const bar = page.getByRole("toolbar", { name: "Table actions" });
  await expect(bar).toBeVisible();
  await page.waitForTimeout(400);
  const barBox = (await bar.boundingBox())!;
  expect(barBox.x).toBeGreaterThanOrEqual(0);
  expect(barBox.x + barBox.width).toBeLessThanOrEqual(390.5);
  await shot(page, info, "phone-bar-390-light");

  await bar.getByRole("button", { name: "Add row below" }).tap();
  await expect(rowsOf(table)).toHaveCount(7);
  await expect.poll(async () => (await savedRows(doc.id)).length, SAVE).toBe(6);

  await cellOf(table, 2, 0).tap();
  await bar.getByRole("button", { name: "Row options: move, duplicate" }).tap();
  await page.getByRole("menuitem", { name: "Move up" }).tap();
  await expect
    .poll(async () => (await savedRows(doc.id))[0]?.[0], SAVE)
    .toBe("Levi's 501 90s");

  await cellOf(table, 1, 0).tap();
  const columnOptions = bar.getByRole("button", {
    name: "Column options: type, move, duplicate",
  });
  await columnOptions.tap();
  await expect(page.getByRole("menu")).toBeVisible();
  await shot(page, info, "phone-column-menu-390-light");
  const menu = (await page.getByRole("menu").boundingBox())!;
  expect(menu.x).toBeGreaterThanOrEqual(0);
  expect(menu.x + menu.width).toBeLessThanOrEqual(390.5);
  expect(menu.y).toBeGreaterThanOrEqual(0);
  expect(menu.y + menu.height).toBeLessThanOrEqual(844.5);
  await page.getByRole("menuitem", { name: "Duplicate column" }).tap();
  await expect(table.locator("tr").first().locator("th, td")).toHaveCount(6);

  // Labels open in a sheet on a phone.
  await cellOf(table, 1, 3)
    .getByRole("button", { name: /choose label/ })
    .tap();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("option", { name: "Bought" })).toBeVisible();
  await shot(page, info, "phone-label-sheet-390-light");
  await sheet.getByRole("option", { name: "Bought" }).tap();
  await expect(cellOf(table, 1, 3).locator(".needt-tag")).toHaveText("Bought");

  expect((await sideways(page)).documentExtra).toBe(0);
  expect(errors).toEqual([]);
  await context.close();
});

/* ───────── menus, pickers and sheets: theme, place, closing ───────── */

const BATCH = [
  paragraph("Winter drop"),
  tableNode(BATCH_COLUMNS, BATCH_ROWS),
  paragraph("After the table"),
];

/**
 * What is wrong with an open menu or sheet, as a list: another theme than the
 * page's, hard to read, cut off by the screen, or with something on top.
 */
const faults = (overlay: Locator) =>
  overlay.evaluate((root) => {
    const out: string[] = [];
    const seen: { what: string; ratio: number }[] = [];
    const frame = root.getBoundingClientRect();
    if (
      frame.left < -0.5 ||
      frame.top < -0.5 ||
      frame.right > window.innerWidth + 0.5 ||
      frame.bottom > window.innerHeight + 0.5
    ) {
      out.push(
        `cut off: ${Math.round(frame.left)},${Math.round(frame.top)} to ` +
          `${Math.round(frame.right)},${Math.round(frame.bottom)}`
      );
    }

    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const paint = canvas.getContext("2d", { willReadFrequently: true })!;
    /** How the colours look stacked, as relative luminance. */
    const luminance = (colors: string[], opacity = 1) => {
      paint.globalAlpha = 1;
      paint.fillStyle = "#fff";
      paint.fillRect(0, 0, 1, 1);
      colors.forEach((color, index) => {
        // The last colour is the ink: faded by the element's own opacity.
        paint.globalAlpha = index === colors.length - 1 ? opacity : 1;
        paint.fillStyle = color;
        paint.fillRect(0, 0, 1, 1);
      });
      const [r, g, b] = Array.from(
        paint.getImageData(0, 0, 1, 1).data.slice(0, 3),
        (value) => {
          const c = value / 255;
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        }
      );
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };

    /** Whether what is behind an element reads as a light or a dark surface. */
    const side = (element: Element) => {
      const behind: string[] = [];
      for (let e: Element | null = element; e; e = e.parentElement) {
        behind.unshift(getComputedStyle(e).backgroundColor);
      }
      return luminance(behind) > 0.4 ? "light" : "dark";
    };
    const page = document.querySelector(".needt-page-editor")!;
    if (side(root) !== side(page)) {
      out.push(
        `a ${side(root)} surface over a ${side(page)} page ` +
          `(html theme: ${document.documentElement.dataset.theme})`
      );
    }

    /** Nothing lies over the middle of a control, the dock included. */
    const controls = root.querySelectorAll<HTMLElement>(
      "button, input, [role^=menuitem], [role=option]"
    );
    for (const control of Array.from(controls)) {
      const box = control.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      // Scrolled out of a long menu: not on screen, nothing to check.
      if (!box.width || y < frame.top || y > frame.bottom) continue;
      if (control.closest("[data-disabled], :disabled")) continue;
      const top = document.elementFromPoint(x, y);
      if (!top || !(control.contains(top) || top.contains(control))) {
        const name = control.getAttribute("aria-label") ?? control.textContent;
        out.push(`${name} is under ${top?.tagName}.${top?.classList[0]}`);
      }
    }

    /** The contrast of a colour on an element against all that is behind it. */
    const contrast = (element: Element, color: string) => {
      const behind: string[] = [];
      let opacity = 1;
      for (let e: Element | null = element; e; e = e.parentElement) {
        behind.unshift(getComputedStyle(e).backgroundColor);
        opacity *= Number(getComputedStyle(e).opacity);
      }
      const back = luminance(behind);
      const front = luminance([...behind, color], opacity);
      return (Math.max(back, front) + 0.05) / (Math.min(back, front) + 0.05);
    };
    /*
     * 4.5 for body text, 3 for large text and marks. A placeholder and the
     * days of the neighbouring months may be fainter, but not invisible.
     * Disabled entries are exempt.
     */
    const check = (element: Element, color: string, what: string) => {
      if (element.closest("[data-disabled], :disabled")) return;
      const box = element.getBoundingClientRect();
      // Screen-reader text and what is scrolled away are not read by eye.
      if (box.width <= 1 || box.height <= 1) return;
      if (box.bottom <= frame.top || box.top >= frame.bottom) return;
      const style = getComputedStyle(element);
      if (style.visibility === "hidden") return;
      const size = parseFloat(style.fontSize);
      const large =
        size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
      const faint =
        what.startsWith("placeholder") || !!element.closest("[data-outside]");
      const need = faint ? 1.5 : what.startsWith("mark") || large ? 3 : 4.5;
      const got = contrast(element, color);
      const picked = element.closest('[aria-selected="true"]')
        ? " (selected)"
        : element.closest("[data-today]")
          ? " (today)"
          : "";
      seen.push({ what: what + picked, ratio: Math.round(got * 10) / 10 });
      if (got < need) {
        out.push(`${what}${picked}: ${got.toFixed(2)}, needs ${need}`);
      }
    };

    for (const element of [root, ...Array.from(root.querySelectorAll("*"))]) {
      const words = Array.from(element.childNodes)
        .filter((node) => node.nodeType === 3)
        .map((node) => node.textContent?.trim())
        .join(" ")
        .trim();
      if (words) check(element, getComputedStyle(element).color, words);
      for (const pseudo of ["::before", "::after"]) {
        const style = getComputedStyle(element, pseudo);
        const content = /^"(.+)"$/.exec(style.content)?.[1]?.trim();
        if (content) check(element, style.color, content);
      }
      if (element.tagName.toLowerCase() === "svg") {
        const name =
          element.closest("[aria-label]")?.getAttribute("aria-label") ??
          element.parentElement?.textContent?.trim();
        check(element, getComputedStyle(element).color, `mark ${name}`);
      }
      if (element instanceof HTMLInputElement && element.placeholder) {
        check(
          element,
          getComputedStyle(element, "::placeholder").color,
          `placeholder ${element.placeholder}`
        );
      }
    }
    // The lowest ratios, for the log.
    const lowest = seen
      .sort((a, b) => a.ratio - b.ratio)
      .filter(
        (entry, index) =>
          index < 3 || /selected|today|placeholder/.test(entry.what)
      )
      .map((entry) => `${entry.what} ${entry.ratio}`);
    console.log(`contrast: ${lowest.join(" | ")}`);
    return out;
  });

for (const theme of ["light", "dark"] as const) {
  test(`Tables on a phone, ${theme}: menus and sheets wear the theme, work and close`, async ({
    browser,
  }, info) => {
    const { context, page, user } = await phoneContext(browser, theme);
    const errors = watchErrors(page);
    const doc = await seedPage(user, "Phone batch", BATCH);
    await openDoc(page, doc.id, "Winter drop");
    const table = tableOf(page);
    await expect(rowsOf(table)).toHaveCount(6);
    const bar = page.getByRole("toolbar", { name: "Table actions" });
    const menu = page.getByRole("menu");
    const sheet = page.getByRole("dialog");

    const fromBar = (name: string) => async () => {
      await cellOf(table, 2, 0).tap();
      await bar.getByRole("button", { name }).tap();
    };
    const overlays = [
      {
        name: "column-menu",
        overlay: menu,
        open: fromBar("Column options: type, move, duplicate"),
        use: async () => {
          await page
            .getByRole("menuitem", { name: "Insert column right" })
            .tap();
          await expect(
            table.locator("tr").first().locator("th, td")
          ).toHaveCount(6);
        },
      },
      {
        name: "row-menu",
        overlay: menu,
        open: fromBar("Row options: move, duplicate"),
        use: async () => {
          await page.getByRole("menuitem", { name: "Duplicate row" }).tap();
          await expect(rowsOf(table)).toHaveCount(7);
        },
      },
      {
        name: "label-sheet",
        overlay: sheet,
        open: async () => {
          await table
            .locator("tr")
            .nth(1)
            .getByRole("button", { name: /choose label/ })
            .tap();
        },
        use: async () => {
          await sheet.getByRole("option", { name: "Sold" }).tap();
          await expect(
            table.locator("tr").nth(1).locator(".needt-tag")
          ).toHaveText("Sold");
        },
      },
      {
        name: "date-sheet",
        overlay: sheet,
        open: async () => {
          await table
            .locator("tr")
            .nth(1)
            .getByRole("button", { name: /Change date/ })
            .tap();
        },
        use: async () => {
          await sheet
            .getByRole("gridcell")
            .getByRole("button")
            .filter({ hasText: /^20$/ })
            .tap();
          await expect(
            table.locator("tr").nth(1).locator(".needt-cell-date")
          ).toContainText(/^20 /);
        },
      },
    ];

    for (const { name, overlay, open, use } of overlays) {
      await open();
      await expect(overlay).toBeVisible();
      await page.waitForTimeout(700);
      await shot(page, info, `phone-${theme}-${name}-390`);
      console.log(`phone ${theme} ${name}:`);
      expect.soft(await faults(overlay), name).toEqual([]);
      // Closed by a tap outside it: above the sheet, or beside the menu.
      const box = (await overlay.boundingBox())!;
      const outside =
        box.y > 80
          ? { x: 195, y: box.y / 2 }
          : { x: box.x + box.width + 20, y: 420 };
      await page.touchscreen.tap(outside.x, outside.y);
      await expect(overlay).toHaveCount(0);
      // And it does its work by touch.
      await open();
      await expect(overlay).toBeVisible();
      await page.waitForTimeout(500);
      await use();
      await expect(overlay).toHaveCount(0);
    }
    expect((await sideways(page)).documentExtra).toBe(0);
    expect(errors).toEqual([]);
    await context.close();
  });

  test(`Tables on the desktop, ${theme}: menus and pickers open in place and close`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme: theme });
    const user = await account(page, `tables-over-${theme}`, theme);
    const doc = await seedPage(user, "December batch", BATCH);
    await openDoc(page, doc.id, "Winter drop");
    const table = tableOf(page);
    await expect(rowsOf(table)).toHaveCount(6);
    const menu = page.getByRole("menu");
    const pop = page.getByRole("dialog");

    const overlays = [
      {
        name: "column-menu",
        overlay: menu,
        anchor: cellOf(table, 0, 2),
        open: async () => {
          await hoverCell(page, cellOf(table, 0, 2));
          await page
            .getByRole("button", { name: "Column Status options" })
            .click();
        },
      },
      {
        name: "row-menu",
        overlay: menu,
        anchor: cellOf(table, 2, 0),
        open: async () => {
          await hoverCell(page, cellOf(table, 2, 0));
          await page.getByRole("button", { name: "Row 3 options" }).click();
        },
      },
      {
        name: "label-picker",
        overlay: pop,
        anchor: cellOf(table, 2, 2),
        open: async () => {
          await cellOf(table, 2, 2).hover();
          await cellOf(table, 2, 2)
            .getByRole("button", { name: /choose label/ })
            .click();
        },
      },
      {
        name: "calendar",
        overlay: pop,
        anchor: cellOf(table, 2, 4),
        open: async () => {
          await cellOf(table, 2, 4)
            .getByRole("button", { name: /Change date/ })
            .click();
        },
      },
    ];

    for (const { name, overlay, anchor, open } of overlays) {
      await page.mouse.move(5, 5);
      await open();
      await expect(overlay).toBeVisible();
      await page.waitForTimeout(500);
      await shot(page, info, `desktop-${theme}-${name}-1440`);
      console.log(`desktop ${theme} ${name}:`);
      expect.soft(await faults(overlay), name).toEqual([]);
      const a = (await anchor.boundingBox())!;
      const b = (await overlay.boundingBox())!;
      // The gap between the two boxes, sideways and up or down.
      const gap = Math.max(
        b.x - (a.x + a.width),
        a.x - (b.x + b.width),
        b.y - (a.y + a.height),
        a.y - (b.y + b.height),
        0
      );
      expect.soft(gap, `${name} opens by its cell`).toBeLessThanOrEqual(24);

      await page.keyboard.press("Escape");
      await expect(overlay, `${name}: Escape`).toHaveCount(0);
      await page.mouse.move(5, 5);
      await open();
      await expect(overlay).toBeVisible();
      await page.waitForTimeout(300);
      // The bare canvas right of the sheet.
      await page.mouse.click(1360, 300);
      await expect(overlay, `${name}: click outside`).toHaveCount(0);
    }
  });
}

/* ───────── the calendar: a chosen today, and the month arrows ───────── */

const monthName = (ahead: number) => {
  const now = new Date();
  return new Date(
    now.getFullYear(),
    now.getMonth() + ahead,
    1
  ).toLocaleDateString("en-US", { month: "long", year: "numeric" });
};

/** Today chosen, the calendar opened again, then both arrows by hand. */
async function chosenToday(
  page: Page,
  press: (target: Locator) => Promise<void>,
  info: TestInfo,
  name: string
) {
  const table = tableOf(page);
  const calendar = page.getByRole("dialog");
  const open = () =>
    press(
      table
        .locator("tr")
        .nth(2)
        .getByRole("button", { name: /Change date/ })
    );
  await open();
  await press(calendar.getByRole("button", { name: /^Today [A-Z]/ }));
  await expect(calendar).toHaveCount(0);
  await open();
  await expect(calendar).toBeVisible();
  await page.waitForTimeout(700);
  await expect(
    calendar.locator('[data-today][aria-selected="true"]')
  ).toHaveCount(1);
  await shot(page, info, `${name}-chosen-today`);
  console.log(`${name} chosen today:`);
  expect.soft(await faults(calendar), name).toEqual([]);

  const month = (ahead: number) =>
    calendar.getByText(monthName(ahead), { exact: true });
  await expect(month(0)).toBeVisible();
  await press(calendar.getByRole("button", { name: /Next Month/ }));
  await expect(month(1)).toBeVisible();
  await press(calendar.getByRole("button", { name: /Previous Month/ }));
  await expect(month(0)).toBeVisible();
  await press(calendar.getByRole("button", { name: /Previous Month/ }));
  await expect(month(-1)).toBeVisible();
}

for (const theme of ["light", "dark"] as const) {
  test(`Calendar on the desktop, ${theme}: a chosen today is readable, the arrows work`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme: theme });
    const user = await account(page, `tables-today-${theme}`, theme);
    const doc = await seedPage(user, "December batch", BATCH);
    await openDoc(page, doc.id, "Winter drop");
    await chosenToday(
      page,
      (target) => target.click(),
      info,
      `desktop-${theme}`
    );
  });

  test(`Calendar on a phone, ${theme}: a chosen today is readable, the arrows work`, async ({
    browser,
  }, info) => {
    const { context, page, user } = await phoneContext(browser, theme);
    const doc = await seedPage(user, "Phone batch", BATCH);
    await openDoc(page, doc.id, "Winter drop");
    await chosenToday(page, (target) => target.tap(), info, `phone-${theme}`);
    await context.close();
  });
}

/* ───────── the phone: dates in columns scrolled out of view ───────── */

test("Tables on a phone: opening a date in a column scrolled out keeps the page's width", async ({
  browser,
}, info) => {
  const { context, page, user } = await phoneContext(browser, "light");
  const doc = await seedPage(user, "Wide batch", [
    paragraph("Winter drop"),
    tableNode(
      [
        ...BATCH_COLUMNS,
        { name: "Listed on", type: "date" },
        { name: "Sold on", type: "date" },
      ],
      BATCH_ROWS.map((row) => [...row, "2026-12-21", "2026-12-27"])
    ),
    paragraph("After the table"),
  ]);
  await openDoc(page, doc.id, "Winter drop");
  const table = tableOf(page);
  const wrapper = editorOf(page).locator(".tableWrapper");
  const widths = () =>
    page.evaluate(() => {
      const reader = document.querySelector(".pd-reader-scroll");
      return {
        window: window.innerWidth,
        visual: Math.round(window.visualViewport!.width),
        scrollX: window.scrollX,
        documentExtra: document.documentElement.scrollWidth - 390,
        readerExtra: reader ? reader.scrollWidth - reader.clientWidth : null,
        readerLeft: reader ? reader.scrollLeft : null,
      };
    });
  const still = {
    window: 390,
    visual: 390,
    scrollX: 0,
    documentExtra: 0,
    readerExtra: 0,
    readerLeft: 0,
  };
  expect(await widths()).toEqual(still);
  const sheet = page.getByRole("dialog");
  const chip = (column: number) =>
    cellOf(table, 1, column).getByRole("button", { name: /Change date/ });
  const close = async () => {
    await page.touchscreen.tap(195, 40);
    await expect(sheet).toHaveCount(0);
  };

  // Partly out: the table is scrolled so the date cell is cut by its edge.
  await wrapper.evaluate((el) => {
    const cell = el.querySelectorAll("tr")[1].children[4] as HTMLElement;
    el.scrollLeft +=
      cell.getBoundingClientRect().left - el.getBoundingClientRect().right + 60;
  });
  const frame = (await wrapper.boundingBox())!;
  const part = (await chip(4).boundingBox())!;
  expect(part.x).toBeLessThan(frame.x + frame.width);
  expect(part.x + part.width).toBeGreaterThan(frame.x + frame.width);
  await page.touchscreen.tap(part.x + 12, part.y + part.height / 2);
  await expect(sheet).toBeVisible();
  await page.waitForTimeout(700);
  await shot(page, info, "phone-date-partly-out-390");
  expect.soft(await widths(), "sheet open, column partly out").toEqual(still);
  await close();
  expect.soft(await widths(), "sheet closed, column partly out").toEqual(still);

  // Far out: the last column, clicked without scrolling the table to it.
  await wrapper.evaluate((el) => el.scrollTo({ left: 0 }));
  const far = (await chip(6).boundingBox())!;
  expect(far.x).toBeGreaterThan(390);
  await chip(6).dispatchEvent("click");
  await expect(sheet).toBeVisible();
  await page.waitForTimeout(700);
  await shot(page, info, "phone-date-far-out-390");
  expect.soft(await widths(), "sheet open, column far out").toEqual(still);
  const box = (await sheet.boundingBox())!;
  expect.soft(box.x).toBeGreaterThanOrEqual(0);
  expect.soft(box.x + box.width).toBeLessThanOrEqual(390.5);
  await close();
  expect.soft(await widths(), "sheet closed, column far out").toEqual(still);
  await context.close();
});

/* ───────── screenshots of a filled typed table ───────── */

for (const theme of ["light", "dark"] as const) {
  test(`Tables: screenshots of a filled batch, ${theme}`, async ({
    page,
    browser,
  }, info) => {
    await page.emulateMedia({ colorScheme: theme });
    const user = await account(page, `tables-shot-${theme}`, theme);
    const nodes = [
      paragraph("Winter drop: five pieces from the Zurich pickup."),
      tableNode(BATCH_COLUMNS, BATCH_ROWS),
      paragraph("Photograph the shell before listing it."),
    ];
    const doc = await seedPage(user, "December batch", nodes);
    await openDoc(page, doc.id, "Winter drop");
    const table = tableOf(page);
    await expect(cellOf(table, 1, 2).locator(".needt-tag")).toBeVisible();
    await page.mouse.move(5, 5);
    await shot(page, info, `batch-1440-${theme}`);
    await hoverCell(page, cellOf(table, 2, 1));
    await shot(page, info, `batch-hover-1440-${theme}`);
    await hoverCell(page, cellOf(table, 0, 2));
    await page.getByRole("button", { name: "Column Status options" }).click();
    await expect(page.getByRole("menu")).toBeVisible();
    await shot(page, info, `column-menu-1440-${theme}`);
    await page.keyboard.press("Escape");
    await cellOf(table, 2, 2).hover();
    await cellOf(table, 2, 2)
      .getByRole("button", { name: "Status: choose label" })
      .click();
    await expect(page.getByRole("listbox", { name: "Labels" })).toBeVisible();
    await shot(page, info, `label-picker-1440-${theme}`);
    await page.keyboard.press("Escape");

    const phone = await phoneContext(browser, theme);
    const phoneDoc = await seedPage(phone.user, "December batch", nodes);
    await openDoc(phone.page, phoneDoc.id, "Winter drop");
    await expect(
      cellOf(tableOf(phone.page), 1, 2).locator(".needt-tag")
    ).toBeVisible();
    await shot(phone.page, info, `batch-390-${theme}`);
    await phone.context.close();
  });
}

/* ═════════ spreadsheet habits: selecting, keys, clipboard, fill ═════════ */

/** The cells drawn as selected, as "row:column". */
const picked = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    document
      .querySelectorAll(".needt-page-editor table")[0]
      .querySelectorAll("tr")
      .forEach((row, y) =>
        Array.from(row.children).forEach((cell, x) => {
          if (cell.classList.contains("selectedCell")) out.push(`${y}:${x}`);
        })
      );
    return out;
  });

const expectPicked = (page: Page, ...cells: string[]) =>
  expect.poll(() => picked(page), { timeout: 5_000 }).toEqual(cells);

/** A caret in the cell and nothing drawn as selected. */
async function expectCaret(page: Page, at: string) {
  await expect.poll(() => caretCell(page), { timeout: 5_000 }).toBe(at);
  expect(await picked(page)).toEqual([]);
}

/*
 * A point of a cell beside what it shows: the chip of a date opens the
 * calendar and a box ticks. The strip above them is clear of both, of the
 * fill handle in the corner and of the column borders that resize.
 */
async function beside(cell: Locator) {
  const box = (await cell.boundingBox())!;
  return { position: { x: box.width / 2, y: 3 } };
}

/** Selects a cell from whatever is in it: a click, then Escape if written. */
async function select(page: Page, table: Locator, row: number, column: number) {
  const cell = cellOf(table, row, column);
  await cell.click(await beside(cell));
  await expect.poll(() => caretCell(page)).toBe(`${row}:${column}`);
  if (!(await picked(page)).includes(`${row}:${column}`)) {
    await page.keyboard.press("Escape");
  }
  await expectPicked(page, `${row}:${column}`);
}

const SHEET_COLUMNS: Column[] = [
  { name: "Item" },
  { name: "Cost CHF", type: "number" },
  { name: "Status", type: "select", options: STATUS },
  { name: "Listed", type: "checkbox" },
  { name: "Arrived", type: "date" },
];
const SHEET_ROWS = [
  ["Carhartt jacket", "45", "Listed", "Yes", "2026-12-03"],
  ["Levi's 501", "18", "Sold", "No", "2026-12-05"],
  ["Stone crewneck", "62", "Bought", "No", "2026-12-11"],
  ["", "", "", "", ""],
];

async function sheet(
  page: Page,
  label: string,
  columns: Column[] = SHEET_COLUMNS,
  rows: string[][] = SHEET_ROWS,
  theme = "light"
) {
  const user = await account(page, label, theme);
  const doc = await seedPage(user, "Batch sheet", [
    paragraph("Above the table"),
    tableNode(columns, rows),
    paragraph("Below the table"),
  ]);
  await openDoc(page, doc.id, "Above the table");
  return { user, doc, table: tableOf(page) };
}

const rowsAre = (pageId: string, rows: string[][]) =>
  expect.poll(() => savedRows(pageId), SAVE).toEqual(rows);

async function reloadHolds(page: Page, pageId: string, rows: string[][]) {
  await rowsAre(pageId, rows);
  await page.waitForTimeout(2_500);
  await page.reload();
  await openDoc(page, pageId, "Above the table");
  await rowsAre(pageId, rows);
}

/* ───────── 8.1 selecting and keys ───────── */

/**
 * The rest of the spreadsheet checks take about four minutes. They run with
 * DOC_TABLES_FULL=1, after a change to the tables; the ones that guard what
 * people typed run every time.
 */
const extra = process.env.DOC_TABLES_FULL === "1" ? test : test.skip;

test("Sheet: a click selects values and empty cells, words take a caret, keys move", async ({
  page,
}) => {
  const errors = watchErrors(page);
  const { table } = await sheet(page, "sheet-select");

  // Number, label, date, checkbox and empty cells are selected by one click.
  for (const [row, column] of [
    [1, 1],
    [1, 2],
    [1, 4],
    [1, 3],
    [4, 0],
    [4, 1],
    [4, 2],
    [4, 3],
    [4, 4],
  ]) {
    await page.mouse.move(5, 5);
    const cell = cellOf(table, row, column);
    await cell.click(await beside(cell));
    await expectPicked(page, `${row}:${column}`);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await expect(cellOf(table, 1, 3).getByRole("checkbox")).toHaveAttribute(
    "aria-checked",
    "true"
  );

  // Written text takes a caret; Escape then selects the cell.
  await cellOf(table, 2, 0).click();
  await expectCaret(page, "2:0");
  await page.keyboard.press("Escape");
  await expectPicked(page, "2:0");

  await cellOf(table, 1, 1).click();
  for (const [key, at] of [
    ["ArrowDown", "2:1"],
    ["ArrowRight", "2:2"],
    ["ArrowUp", "1:2"],
    ["ArrowLeft", "1:1"],
    ["Tab", "1:2"],
    ["Shift+Tab", "1:1"],
    ["Shift+Enter", "0:1"],
    ["ArrowDown", "1:1"],
  ]) {
    await page.keyboard.press(key);
    await expectPicked(page, at);
  }
  // Enter edits a number at its end; Escape selects it again.
  await page.keyboard.press("Enter");
  await expectCaret(page, "1:1");
  await page.keyboard.press("Escape");
  await expectPicked(page, "1:1");

  await page.keyboard.press("Shift+ArrowDown");
  await expectPicked(page, "1:1", "2:1");
  await page.keyboard.press("Shift+ArrowRight");
  await expectPicked(page, "1:1", "1:2", "2:1", "2:2");
  await page.keyboard.press("Shift+ArrowUp");
  await expectPicked(page, "1:1", "1:2");

  // A range dragged with the mouse.
  const from = (await cellOf(table, 1, 0).boundingBox())!;
  const to = (await cellOf(table, 3, 2).boundingBox())!;
  await page.mouse.move(from.x + from.width - 20, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {
    steps: 15,
  });
  await page.mouse.up();
  await expectPicked(
    page,
    "1:0",
    "1:1",
    "1:2",
    "2:0",
    "2:1",
    "2:2",
    "3:0",
    "3:1",
    "3:2"
  );
  expect(errors).toEqual([]);
});

/* ───────── 8.2 typing over, Delete, one undo each ───────── */

const TYPE_OVER = [
  { what: "a number", row: 1, column: 1, keys: "99", after: "99" },
  { what: "written text", row: 2, column: 0, keys: "Nike", after: "Nike" },
  { what: "an empty cell", row: 4, column: 0, keys: "Nike", after: "Nike" },
  { what: "a label", row: 1, column: 2, keys: "Bought", after: "Bought" },
  {
    what: "a label in small letters",
    row: 1,
    column: 2,
    keys: "sold",
    after: "Sold",
  },
  {
    what: "a date",
    row: 1,
    column: 4,
    keys: "2027-01-05",
    after: "2027-01-05",
  },
  {
    what: "a date written by hand",
    row: 1,
    column: 4,
    keys: "5.1.2027",
    after: "2027-01-05",
  },
];

TYPE_OVER.push({
  what: "a checkbox with x",
  row: 2,
  column: 3,
  keys: "x",
  after: "Yes",
});

for (const { what, row, column, keys, after } of TYPE_OVER) {
  const run = what === "a label in small letters" ? test : extra;
  run(
    `Sheet: typing over ${what}, one Ctrl+Z puts it back`,
    async ({ page }) => {
      const { doc, table } = await sheet(page, "sheet-type");
      const changed = SHEET_ROWS.map((r) => [...r]);
      changed[row - 1][column] = after;

      await select(page, table, row, column);
      await page.keyboard.type(keys, { delay: 40 });
      // A person looks before pressing Enter.
      await page.waitForTimeout(2_000);
      await page.keyboard.press("Enter");
      await rowsAre(doc.id, changed);
      if (row < 4) await expectPicked(page, `${row + 1}:${column}`);
      await page.waitForTimeout(700);
      await page.keyboard.press("ControlOrMeta+z");
      await rowsAre(doc.id, SHEET_ROWS);
      await page.keyboard.press("ControlOrMeta+Shift+z");
      await reloadHolds(page, doc.id, changed);
    }
  );
}

test("Sheet: Delete on a range clears it, one Ctrl+Z brings it back", async ({
  page,
}) => {
  const { doc, table } = await sheet(page, "sheet-delete");
  const cleared = SHEET_ROWS.map((r) => [...r]);
  for (const row of [0, 1])
    for (const column of [1, 2]) cleared[row][column] = "";

  await select(page, table, 1, 1);
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Delete");
  await rowsAre(doc.id, cleared);
  await expectPicked(page, "1:1", "1:2", "2:1", "2:2");
  await page.waitForTimeout(700);
  await page.keyboard.press("ControlOrMeta+z");
  await rowsAre(doc.id, SHEET_ROWS);
  await select(page, table, 3, 1);
  await page.keyboard.press("Backspace");
  cleared[0] = [...SHEET_ROWS[0]];
  const one = SHEET_ROWS.map((r) => [...r]);
  one[2][1] = "";
  await reloadHolds(page, doc.id, one);
});

/* ───────── 8.3 pasting from spreadsheets ───────── */

/** Puts on the clipboard what another program would, markup and all. */
async function toClipboard(
  context: BrowserContext,
  data: { text: string; html?: string }
) {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: BASE,
  });
  const source = await context.newPage();
  await source.goto(`${BASE}/robots.txt`);
  await source.evaluate(({ text, html }) => {
    const area = document.createElement("textarea");
    area.value = "x";
    document.body.append(area);
    area.select();
    document.addEventListener(
      "copy",
      (event) => {
        event.clipboardData!.setData("text/plain", text);
        if (html) event.clipboardData!.setData("text/html", html);
        event.preventDefault();
      },
      { once: true }
    );
    if (!document.execCommand("copy")) throw new Error("copy refused");
  }, data);
  await source.close();
}

async function pasteKeys(page: Page, keys = "ControlOrMeta+v") {
  await page.bringToFront();
  await page.keyboard.press(keys);
}

type Shown = { shown: string; num?: number; bool?: boolean };

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

const plainOf = (rows: Shown[][]) =>
  rows.map((row) => row.map((c) => c.shown).join("\t")).join("\r\n") + "\r\n";

/** The clipboard of Excel: a whole document, values behind in x:num. */
const excelClip = (rows: Shown[][]) => ({
  text: plainOf(rows),
  html:
    '<html xmlns:v="urn:schemas-microsoft-com:vml" ' +
    'xmlns:o="urn:schemas-microsoft-com:office:office" ' +
    'xmlns:x="urn:schemas-microsoft-com:office:excel" ' +
    'xmlns="http://www.w3.org/TR/REC-html40"><head>' +
    '<meta http-equiv=Content-Type content="text/html; charset=utf-8">' +
    "<meta name=ProgId content=Excel.Sheet>" +
    '<meta name=Generator content="Microsoft Excel 15">' +
    "<style>td{mso-number-format:General;}</style></head><body>" +
    "<table border=0 cellpadding=0 cellspacing=0><!--StartFragment-->" +
    rows
      .map(
        (row) =>
          "<tr height=19>" +
          row
            .map(
              (c) =>
                `<td${c.num === undefined ? "" : ` align=right x:num="${c.num}"`}>` +
                `${escapeHtml(c.shown)}</td>`
            )
            .join("") +
          "</tr>"
      )
      .join("") +
    "<!--EndFragment--></table></body></html>",
});

/** The clipboard of Google Sheets. */
const sheetsClip = (rows: Shown[][]) => ({
  text: plainOf(rows),
  html:
    "<google-sheets-html-origin><table " +
    'xmlns="http://www.w3.org/1999/xhtml" cellspacing="0" cellpadding="0" ' +
    'dir="ltr"><tbody>' +
    rows
      .map(
        (row) =>
          "<tr>" +
          row
            .map((c) => {
              const value =
                c.bool !== undefined
                  ? { 1: 4, 4: c.bool ? 1 : 0 }
                  : c.num !== undefined
                    ? { 1: 3, 3: c.num }
                    : { 1: 2, 2: c.shown };
              return (
                `<td data-sheets-value="${escapeHtml(JSON.stringify(value))}">` +
                `${escapeHtml(c.shown)}</td>`
              );
            })
            .join("") +
          "</tr>"
      )
      .join("") +
    "</tbody></table></google-sheets-html-origin>",
});

/* Serial days: 29.12.2026 is 46385. */
const EXCEL_BLOCK: Shown[][] = [
  [
    { shown: "Carhartt" },
    { shown: "1'234.50", num: 1234.5 },
    { shown: "29.12.2026", num: 46385 },
    { shown: "007" },
    { shown: "1.23457E+14", num: 123456789012345 },
  ],
  [
    { shown: "Levi's" },
    { shown: "12,5", num: 12.5 },
    { shown: "12/31/2026", num: 46387 },
    { shown: "00042", num: 42 },
    { shown: "9007199254740993" },
  ],
  [
    { shown: "Stone" },
    { shown: "1.000,00", num: 1000 },
    { shown: "31-Dec", num: 46387 },
    { shown: "0049" },
    { shown: "756.1234.5678.97" },
  ],
  [
    { shown: "Nike" },
    { shown: "-3", num: -3 },
    { shown: "1/2/2027", num: 46389 },
    { shown: "+41791234567" },
    { shown: "INV-2026-001" },
  ],
];

const SHEETS_BLOCK: Shown[][] = [
  [
    { shown: "Jacket" },
    { shown: "45.50", num: 45.5 },
    { shown: "TRUE", bool: true },
    { shown: "12/29/2026", num: 46385 },
    { shown: "0012" },
    { shown: "123456789012345678" },
  ],
  [
    { shown: "Jeans" },
    { shown: "1,234.50", num: 1234.5 },
    { shown: "FALSE", bool: false },
    { shown: "1/2/2027", num: 46389 },
    { shown: "000" },
    { shown: "9007199254740993" },
  ],
];

test("Sheet: an Excel block grows a typed table and keeps its values", async ({
  page,
  context,
}) => {
  const errors = watchErrors(page);
  const { doc, table } = await sheet(
    page,
    "sheet-excel",
    [
      { name: "Item" },
      { name: "Price", type: "number" },
      { name: "Arrived", type: "date" },
    ],
    [["Old", "1", ""]]
  );
  await toClipboard(context, excelClip(EXCEL_BLOCK));
  await select(page, table, 1, 0);
  await pasteKeys(page);
  const expected = [
    ["Carhartt", "1234.50", "2026-12-29", "007", "123456789012345"],
    ["Levi's", "12.5", "2026-12-31", "00042", "9007199254740993"],
    ["Stone", "1000.00", "2026-12-31", "0049", "756.1234.5678.97"],
    ["Nike", "-3", "2027-01-02", "+41791234567", "INV-2026-001"],
  ];
  await rowsAre(doc.id, expected);
  await expect(rowsOf(table)).toHaveCount(5);
  await page.waitForTimeout(700);
  await page.keyboard.press("ControlOrMeta+z");
  await rowsAre(doc.id, [["Old", "1", ""]]);
  await expect(table.locator("tr").first().locator("th, td")).toHaveCount(3);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await reloadHolds(page, doc.id, expected);
  expect(errors).toEqual([]);
});

test("Sheet: a Google Sheets block grows a typed table and keeps its values", async ({
  page,
  context,
}) => {
  const errors = watchErrors(page);
  const { doc, table } = await sheet(
    page,
    "sheet-google",
    [
      { name: "Item" },
      { name: "Qty", type: "number" },
      { name: "Done", type: "checkbox" },
      { name: "Day", type: "date" },
    ],
    [["Old", "1", "No", ""]]
  );
  await toClipboard(context, sheetsClip(SHEETS_BLOCK));
  await select(page, table, 1, 0);
  await pasteKeys(page);
  const expected = [
    ["Jacket", "45.50", "Yes", "2026-12-29", "0012", "123456789012345678"],
    ["Jeans", "1234.50", "No", "2027-01-02", "000", "9007199254740993"],
  ];
  await rowsAre(doc.id, expected);
  await reloadHolds(page, doc.id, expected);
  expect(errors).toEqual([]);
});

for (const [name, clip, rows] of [
  ["Excel", excelClip(EXCEL_BLOCK), EXCEL_BLOCK],
  ["Google Sheets", sheetsClip(SHEETS_BLOCK), SHEETS_BLOCK],
] as const) {
  extra(
    `Sheet: a ${name} block in an empty paragraph becomes a table`,
    async ({ page, context }) => {
      const user = await account(page, "sheet-new");
      const doc = await seedPage(user, "Empty", [
        paragraph("Above the table"),
        paragraph(""),
      ]);
      await openDoc(page, doc.id, "Above the table");
      await toClipboard(context, clip);
      await editorOf(page).locator("p").nth(1).click();
      await expect.poll(() => caretCell(page)).toBe("outside");
      await pasteKeys(page);
      const table = tableOf(page);
      await expect(rowsOf(table)).toHaveCount(rows.length);
      const read = async () => {
        const saved = (await savedTables(doc.id))[0];
        return saved
          ? [saved.columns.map((c) => c.name), ...saved.rows]
          : undefined;
      };
      // As shown in the spreadsheet; a long number must not lose its digits.
      const expected = rows.map((row) =>
        row.map((c) => (c.shown === "1.23457E+14" ? String(c.num) : c.shown))
      );
      await expect.poll(read, SAVE).toEqual(expected);
    }
  );
}

/* ───────── 8.4 ordinary pastes leave the neighbours alone ───────── */

const WORDS: { what: string; text: string; html?: string; has: string }[] = [
  { what: "a sentence", text: "two plain words", has: "two plain words" },
  {
    what: "code with tabs",
    text: "if (x) {\n\treturn 1;\n}",
    has: "return 1;",
  },
  { what: "a tab inside a line", text: "size\tmedium", has: "medium" },
  {
    what: "a link",
    text: "https://example.com/item?id=7",
    has: "example.com/item?id=7",
  },
  {
    what: "formatted words",
    text: "bold words here",
    html: "<p><b>bold</b> words <i>here</i></p>",
    has: "bold words here",
  },
];

for (const keys of ["ControlOrMeta+v", "ControlOrMeta+Shift+v"]) {
  for (const clip of WORDS) {
    extra(
      `Sheet: ${keys} of ${clip.what} into a filled cell and a paragraph`,
      async ({ page, context }) => {
        const before = [
          ["one", "two", "three"],
          ["four", "five", "six"],
        ];
        const { doc, table } = await sheet(
          page,
          "sheet-words",
          [{ name: "A" }, { name: "B" }, { name: "C" }],
          before
        );
        await toClipboard(context, { text: clip.text, html: clip.html });
        const others = async () => {
          const rows = await savedRows(doc.id);
          expect(rows).toHaveLength(2);
          expect([rows[0][1], rows[0][2], ...rows[1]]).toEqual([
            "two",
            "three",
            ...before[1],
          ]);
          return rows[0][0];
        };

        // At a caret inside written words.
        await clickCell(page, table, 1, 0);
        await page.keyboard.press("End");
        await pasteKeys(page, keys);
        await expect.poll(others, SAVE).toContain(clip.has);
        expect(await others()).toContain("one");
        await expect(editorOf(page).locator("table")).toHaveCount(1);

        // In a paragraph under the table.
        const times = async () =>
          (await editorOf(page).innerText()).split(clip.has).length - 1;
        expect(await times()).toBe(1);
        await editorOf(page)
          .locator("p", { hasText: "Below the table" })
          .click();
        await expect.poll(() => caretCell(page)).toBe("outside");
        await page.keyboard.press("End");
        await pasteKeys(page, keys);
        await expect.poll(times).toBe(2);
        await expect(editorOf(page).locator("table")).toHaveCount(1);
        await page.waitForTimeout(1_000);
        expect(await others()).toContain(clip.has);

        // A single line with a tab over a selected cell is two cells, as in a
        // spreadsheet.
        if (clip.what === "a tab inside a line") return;
        // Over a selected filled cell: that cell alone changes.
        await select(page, table, 1, 1);
        await pasteKeys(page, keys);
        await expect
          .poll(async () => (await savedRows(doc.id))[0][1], SAVE)
          .toContain(clip.has);
        const rows = await savedRows(doc.id);
        expect(rows).toHaveLength(2);
        expect(rows[0][2]).toBe("three");
        expect(rows[1]).toEqual(before[1]);
      }
    );
  }
}

/* A caret in a drawn cell: a click selects it, a later click goes inside. */
async function caretInDrawn(
  page: Page,
  table: Locator,
  row: number,
  column: number
) {
  await page.mouse.move(5, 5);
  const cell = cellOf(table, row, column);
  await cell.click(await beside(cell));
  await expectPicked(page, `${row}:${column}`);
  // Not a double click, which would open the calendar.
  await page.waitForTimeout(700);
  await cell.click(await beside(cell));
  await expectCaret(page, `${row}:${column}`);
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

const ONE_CELL: {
  what: string;
  column: number;
  clip: { text: string; html?: string };
  value: string;
}[] = [
  {
    what: "an Excel date",
    column: 4,
    clip: excelClip([[{ shown: "05.01.2027", num: 46392 }]]),
    value: "2027-01-05",
  },
  {
    what: "a Google Sheets date",
    column: 4,
    clip: sheetsClip([[{ shown: "1/5/2027", num: 46392 }]]),
    value: "2027-01-05",
  },
  {
    what: "a date as bare text",
    column: 4,
    clip: { text: "2027-01-05" },
    value: "2027-01-05",
  },
  {
    what: "an Excel FALSE",
    column: 3,
    clip: excelClip([[{ shown: "FALSE" }]]),
    value: "No",
  },
  {
    what: "a Google Sheets FALSE",
    column: 3,
    clip: sheetsClip([[{ shown: "FALSE", bool: false }]]),
    value: "No",
  },
];

for (const { what, column: col, clip, value } of ONE_CELL) {
  test(`Sheet: ${what} pasted at a caret replaces what the cell holds`, async ({
    page,
    context,
  }) => {
    const { doc, table } = await sheet(page, "sheet-one");
    await toClipboard(context, clip);
    await caretInDrawn(page, table, 1, col);
    await pasteKeys(page);
    const changed = SHEET_ROWS.map((r) => [...r]);
    changed[0][col] = value;
    await rowsAre(doc.id, changed);
    await page.waitForTimeout(1_000);
    await rowsAre(doc.id, changed);
    await page.keyboard.press("ControlOrMeta+z");
    await rowsAre(doc.id, SHEET_ROWS);
  });
}

for (const [what, col] of [
  ["a date", 4],
  ["a checkbox", 3],
] as const) {
  test(`Sheet: ${what} copied from our table replaces the one pasted on`, async ({
    page,
    context,
  }) => {
    const { doc, table } = await sheet(page, "sheet-own");
    await context.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: BASE,
    });
    // Row 2 holds another value than row 1.
    await select(page, table, 2, col);
    await page.keyboard.press("ControlOrMeta+c");
    await caretInDrawn(page, table, 1, col);
    await pasteKeys(page);
    const changed = SHEET_ROWS.map((r) => [...r]);
    changed[0][col] = SHEET_ROWS[1][col];
    await rowsAre(doc.id, changed);
    await page.waitForTimeout(1_000);
    await rowsAre(doc.id, changed);
    // The same value again must not double it.
    await pasteKeys(page);
    await page.waitForTimeout(1_000);
    await rowsAre(doc.id, changed);
  });
}

for (const [what, col, typed] of [
  ["a date", 4, "2027"],
  ["a checkbox", 3, "Maybe"],
] as const) {
  extra(
    `Sheet: Escape while typing over ${what} brings the value and its drawing back`,
    async ({ page }) => {
      const { doc, table } = await sheet(page, "sheet-escape");
      await select(page, table, 1, col);
      await page.keyboard.type(typed, { delay: 40 });
      await expect(cellOf(table, 1, col)).toHaveText(typed);
      await page.keyboard.press("Escape");
      await expectPicked(page, `1:${col}`);
      await rowsAre(doc.id, SHEET_ROWS);
      // Drawn again, not left as the stored text.
      await expect(cellOf(table, 1, col)).toHaveAttribute(
        "data-cell-drawn",
        ""
      );
    }
  );
}

extra(
  "Sheet: one long Excel number pasted into text keeps every digit",
  async ({ page, context }) => {
    const user = await account(page, "sheet-long");
    const doc = await seedPage(user, "Long number", [
      paragraph("Above the table"),
      paragraph("Id "),
    ]);
    await openDoc(page, doc.id, "Above the table");
    await toClipboard(
      context,
      excelClip([[{ shown: "1.23457E+14", num: 123456789012345 }]])
    );
    await editorOf(page).locator("p").nth(1).click();
    await page.keyboard.press("End");
    await pasteKeys(page);
    await expect
      .poll(() => savedText(doc.id), SAVE)
      .toContain("123456789012345");
    await expect(editorOf(page).locator("table")).toHaveCount(0);
  }
);

test("Sheet: Ctrl+D on a column chosen with its header leaves the header behind", async ({
  page,
}) => {
  const { doc, table } = await sheet(
    page,
    "sheet-header",
    FILL_COLUMNS,
    FILL_ROWS
  );
  const header = () =>
    savedTables(doc.id).then((t) => t[0].columns.map((c) => c.name));

  // The header and one row: nothing to copy.
  await select(page, table, 0, 1);
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("ControlOrMeta+d");
  await page.waitForTimeout(1_500);
  await rowsAre(doc.id, FILL_ROWS);
  expect(await header()).toEqual(["Item", "Cost", "Note"]);

  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("ControlOrMeta+d");
  await rowsAre(doc.id, withColumn(["10", "10", "10", "", "99", ""]));
  expect(await header()).toEqual(["Item", "Cost", "Note"]);
});

for (const [what, row, extend] of [
  ["a filled cell", 1, 0],
  ["an empty cell", 4, 0],
  ["two selected cells", 1, 1],
] as const) {
  extra(
    `Sheet: a link pasted on ${what} replaces what is there, as a link`,
    async ({ page, context }) => {
      const link = "https://example.com/item?id=7";
      const { doc, table } = await sheet(page, "sheet-link");
      await toClipboard(context, { text: link });
      await select(page, table, row, 0);
      if (extend) await page.keyboard.press("Shift+ArrowDown");
      await pasteKeys(page);
      const changed = SHEET_ROWS.map((r) => [...r]);
      changed[row - 1][0] = link;
      if (extend) changed[row][0] = link;
      await rowsAre(doc.id, changed);
      const links = async () =>
        (await savedText(doc.id)).split('"href":"' + link + '"').length - 1;
      await expect.poll(links, SAVE).toBe(extend ? 2 : 1);
      await page.waitForTimeout(700);
      await page.keyboard.press("ControlOrMeta+z");
      await rowsAre(doc.id, SHEET_ROWS);
    }
  );
}

/* ───────── 8.5 the fill handle and Ctrl+D ───────── */

const FILL_COLUMNS: Column[] = [
  { name: "Item" },
  { name: "Cost", type: "number" },
  { name: "Note" },
];
const FILL_ROWS = [
  ["a", "10", ""],
  ["b", "20", ""],
  ["c", "", ""],
  ["d", "", ""],
  ["e", "99", ""],
  ["f", "", ""],
];
const column = (rows: string[][], index: number) => rows.map((r) => r[index]);
const withColumn = (values: string[]) =>
  FILL_ROWS.map((row, i) => [row[0], values[i], row[2]]);
const handle = (page: Page) => page.locator(".needt-table-fill");

async function dragFill(page: Page, to: Locator, release = true) {
  const from = (await handle(page).boundingBox())!;
  const end = (await to.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x - 10, end.y + end.height / 2, { steps: 12 });
  await expect(page.locator(".needt-table-fill-area")).toBeVisible();
  if (release) await page.mouse.up();
}

test("Sheet: dragging the fill handle continues 10, 20 and one undo takes it back", async ({
  page,
}) => {
  const errors = watchErrors(page);
  const { doc, table } = await sheet(
    page,
    "sheet-fill",
    FILL_COLUMNS,
    FILL_ROWS
  );
  await select(page, table, 1, 1);
  await page.keyboard.press("Shift+ArrowDown");
  await expect(handle(page)).toBeVisible();
  await dragFill(page, cellOf(table, 4, 1));
  const filled = withColumn(["10", "20", "30", "40", "99", ""]);
  await rowsAre(doc.id, filled);
  await expectPicked(page, "1:1", "2:1", "3:1", "4:1");
  await page.waitForTimeout(700);
  await page.keyboard.press("ControlOrMeta+z");
  await rowsAre(doc.id, FILL_ROWS);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await reloadHolds(page, doc.id, filled);
  expect(errors).toEqual([]);
});

test("Sheet: a double click on the handle fills down to a filled cell, one undo", async ({
  page,
}) => {
  const { doc, table } = await sheet(
    page,
    "sheet-double",
    FILL_COLUMNS,
    FILL_ROWS
  );
  await select(page, table, 1, 1);
  await page.keyboard.press("Shift+ArrowDown");
  await handle(page).dblclick();
  const filled = withColumn(["10", "20", "30", "40", "99", ""]);
  await rowsAre(doc.id, filled);
  await page.waitForTimeout(700);
  expect(column(await savedRows(doc.id), 1)).toEqual(column(filled, 1));
  await page.keyboard.press("ControlOrMeta+z");
  await rowsAre(doc.id, FILL_ROWS);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await reloadHolds(page, doc.id, filled);
});

extra("Sheet: Ctrl+D copies down, one undo", async ({ page }) => {
  const { doc, table } = await sheet(
    page,
    "sheet-ctrl-d",
    FILL_COLUMNS,
    FILL_ROWS
  );
  await select(page, table, 2, 1);
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("ControlOrMeta+d");
  const filled = withColumn(["10", "20", "20", "20", "99", ""]);
  await rowsAre(doc.id, filled);
  await page.waitForTimeout(700);
  await page.keyboard.press("ControlOrMeta+z");
  await rowsAre(doc.id, FILL_ROWS);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await reloadHolds(page, doc.id, filled);
});

/* ───────── 8.6 copying a range ───────── */

test("Sheet: a copied range is tab separated text and an HTML table", async ({
  page,
  context,
}) => {
  const { doc, table } = await sheet(page, "sheet-copy");
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: BASE,
  });
  await select(page, table, 1, 0);
  await page.keyboard.press("Shift+ArrowDown");
  for (let i = 0; i < 4; i += 1) await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("ControlOrMeta+c");
  const read = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const of = async (type: string) =>
      item.types.includes(type) ? (await item.getType(type)).text() : "";
    return { text: await of("text/plain"), html: await of("text/html") };
  });
  expect(read.text).toBe(
    SHEET_ROWS.slice(0, 2)
      .map((r) => r.join("\t"))
      .join("\n")
  );
  const cells = await page.evaluate((html) => {
    const parsed = new DOMParser().parseFromString(html, "text/html");
    return Array.from(parsed.querySelectorAll("table tr"), (row) =>
      Array.from(row.children, (cell) => cell.textContent ?? "")
    );
  }, read.html);
  expect(cells).toEqual(SHEET_ROWS.slice(0, 2));
  await rowsAre(doc.id, SHEET_ROWS);
});

/* ───────── 8.7 two browsers ───────── */

/** A cell's words without the name label of the other person's cursor. */
const wordsIn = (cell: Locator) => () =>
  cell.evaluate((element) => {
    const copy = element.cloneNode(true) as Element;
    copy
      .querySelectorAll('[class*="collaboration-carets"]')
      .forEach((node) => node.remove());
    return copy.textContent;
  });

for (const way of ["a paste", "a fill"] as const) {
  test(`Sheet: two browsers, ${way} in one while the other types, and undo`, async ({
    page,
    context,
    browser,
  }) => {
    test.skip(!LIVE, "needs a collaboration server");
    const errors = watchErrors(page);
    const rows = [
      ["a", "10", ""],
      ["b", "20", ""],
      ["c", "", ""],
      ["d", "", ""],
      ["e", "", ""],
    ];
    const { user, doc, table } = await sheet(
      page,
      "sheet-two",
      FILL_COLUMNS,
      rows
    );
    const second = await browser.newContext({
      baseURL: BASE,
      viewport: DESKTOP,
      serviceWorkers: "block",
      storageState: declinedConsentStorageState(BASE),
    });
    const other = await second.newPage();
    await signInAs(other, user);
    const otherErrors = watchErrors(other);
    await openDoc(other, doc.id, "Above the table");
    // Both in the room: what one types, the other shows.
    await editorOf(other).locator("p", { hasText: "Below the table" }).click();
    await other.keyboard.press("End");
    await other.keyboard.type(" joined");
    await expect(editorOf(page)).toContainText("Below the table joined", SAVE);

    await select(other, tableOf(other), 5, 2);
    await page.bringToFront();
    if (way === "a paste") {
      await toClipboard(
        context,
        excelClip([
          [{ shown: "30", num: 30 }],
          [{ shown: "40", num: 40 }],
          [{ shown: "50", num: 50 }],
        ])
      );
      await select(page, table, 3, 1);
    } else {
      await select(page, table, 1, 1);
      await page.keyboard.press("Shift+ArrowDown");
    }

    const words = "typed in the other browser while this one worked";
    const typing = other.keyboard.type(words, { delay: 70 });
    await page.waitForTimeout(900);
    if (way === "a paste") await page.keyboard.press("ControlOrMeta+v");
    else await dragFill(page, cellOf(table, 5, 1));
    await typing;

    const both = rows.map((r) => [...r]);
    both[2][1] = "30";
    both[3][1] = "40";
    both[4][1] = "50";
    both[4][2] = words;
    await rowsAre(doc.id, both);
    for (const view of [page, other]) {
      await expect.poll(wordsIn(cellOf(tableOf(view), 5, 2))).toBe(words);
      await expect.poll(wordsIn(cellOf(tableOf(view), 3, 1))).toBe("30");
    }

    await page.waitForTimeout(700);
    await page.keyboard.press("ControlOrMeta+z");
    const mine = rows.map((r) => [...r]);
    mine[4][2] = words;
    await rowsAre(doc.id, mine);
    for (const view of [page, other]) {
      await expect.poll(wordsIn(cellOf(tableOf(view), 5, 2))).toBe(words);
      await expect.poll(wordsIn(cellOf(tableOf(view), 3, 1))).toBe("");
    }
    expect([...errors, ...otherErrors]).toEqual([]);
    await second.close();
  });
}

/* ───────── 8.9 the phone ───────── */

test("Sheet on a phone: a tap gives a caret, no fill handle, paste works", async ({
  browser,
}, info) => {
  const { context, page, user } = await phoneContext(browser, "light");
  const errors = watchErrors(page);
  const doc = await seedPage(user, "Phone sheet", [
    paragraph("Above the table"),
    tableNode(SHEET_COLUMNS, SHEET_ROWS),
    paragraph("Below the table"),
  ]);
  await openDoc(page, doc.id, "Above the table");
  const table = tableOf(page);
  for (const [row, col] of [
    [1, 0],
    [1, 1],
    [4, 0],
    [4, 1],
    [1, 2],
  ]) {
    await cellOf(table, row, col).tap();
    await expectCaret(page, `${row}:${col}`);
    await expect(handle(page)).toHaveCount(0);
  }
  await shot(page, info, "phone-sheet-caret-390");
  await toClipboard(
    context,
    excelClip([
      [{ shown: "Nike" }, { shown: "12", num: 12 }],
      [{ shown: "Arcteryx" }, { shown: "120", num: 120 }],
    ])
  );
  await cellOf(table, 4, 0).tap();
  await expectCaret(page, "4:0");
  await pasteKeys(page);
  const expected = [
    ...SHEET_ROWS.slice(0, 3),
    ["Nike", "12", "", "", ""],
    ["Arcteryx", "120", "", "", ""],
  ];
  await rowsAre(doc.id, expected);
  await shot(page, info, "phone-sheet-pasted-390");
  expect(errors).toEqual([]);
  await context.close();
});

/* ───────── 8.10 what a selection looks like ───────── */

for (const theme of ["light", "dark"] as const) {
  extra(
    `Sheet: ring, range and fill preview, ${theme}`,
    async ({ browser }, info) => {
      const context = await browser.newContext({
        baseURL: BASE,
        viewport: DESKTOP,
        deviceScaleFactor: 2,
        colorScheme: theme,
        serviceWorkers: "block",
        storageState: declinedConsentStorageState(BASE),
      });
      const page = await context.newPage();
      const { table } = await sheet(
        page,
        `sheet-look-${theme}`,
        SHEET_COLUMNS,
        SHEET_ROWS,
        theme
      );
      const wrapper = editorOf(page).locator(".tableWrapper");
      const near = async (name: string) => {
        const box = (await wrapper.boundingBox())!;
        mkdirSync(SHOTS, { recursive: true });
        const file = path.join(SHOTS, `sheet-${name}-${theme}.png`);
        await page.screenshot({
          path: file,
          animations: "disabled",
          clip: {
            x: box.x - 40,
            y: box.y - 30,
            width: box.width + 80,
            height: box.height + 60,
          },
        });
        await info.attach(name, { path: file, contentType: "image/png" });
      };

      await select(page, table, 2, 0);
      await page.mouse.move(5, 5);
      await near("ring-first-column");
      await hoverCell(page, cellOf(table, 2, 0));
      await near("ring-first-column-hover");
      await page.mouse.move(5, 5);
      await cellOf(table, 4, 0).click();
      await page.mouse.move(5, 5);
      await near("ring-empty-first-column");
      await cellOf(table, 1, 1).click();
      await page.mouse.move(5, 5);
      await near("ring-number");
      await select(page, table, 1, 0);
      await page.keyboard.press("Shift+ArrowDown");
      await page.keyboard.press("Shift+ArrowRight");
      await page.mouse.move(5, 5);
      await near("range");
      await dragFill(page, cellOf(table, 4, 0), false);
      await near("fill-preview-first-column");
      await page.keyboard.press("Escape");
      await page.mouse.up();
      // Out of the range first: its formatting bar lies over the header.
      await editorOf(page).locator("p", { hasText: "Below the table" }).click();
      await select(page, table, 0, 0);
      await page.mouse.move(5, 5);
      await near("ring-header");
      await context.close();
    }
  );
}

for (const theme of ["light", "dark"] as const) {
  test(`Sheet: the formatting bar leaves the column names in sight, ${theme}`, async ({
    page,
  }, info) => {
    await page.setViewportSize(DESKTOP);
    const { table } = await sheet(
      page,
      `sheet-bar-${theme}`,
      SHEET_COLUMNS,
      SHEET_ROWS,
      theme
    );
    await select(page, table, 1, 0);
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Shift+ArrowRight");
    await page.mouse.move(5, 5);
    const bar = page.getByLabel("Text formatting");
    await expect(bar).toBeVisible();
    await shot(page, info, `format-bar-1440-${theme}`);
    const boxes = async () => ({
      bar: (await bar.boundingBox())!,
      tableBar: (await page.locator(".needt-table-bar").boundingBox())!,
      header: (await table.locator("tr").first().boundingBox())!,
    });
    await expect
      .poll(async () => {
        const { bar: own, header } = await boxes();
        return own.y + own.height <= header.y;
      })
      .toBe(true);
    const { bar: own, tableBar } = await boxes();
    expect(own.x + own.width).toBeLessThanOrEqual(tableBar.x);
  });

  test(`Sheet on a phone: Done fits its button, ${theme}`, async ({
    browser,
  }, info) => {
    const { context, page, user } = await phoneContext(browser, theme);
    const doc = await seedPage(user, "Phone sheet", [
      paragraph("Above the table"),
      tableNode(SHEET_COLUMNS, SHEET_ROWS),
    ]);
    await openDoc(page, doc.id, "Above the table");
    await cellOf(tableOf(page), 1, 0).tap();
    const done = page.locator('[data-pd-acc="done"]');
    await expect(done).toBeVisible();
    await shot(page, info, `done-390-${theme}`);
    const button = (await done.boundingBox())!;
    const icon = (await done.locator("svg").boundingBox())!;
    const label = (await done.locator(".pd-glass-label").boundingBox())!;
    expect(icon.x - button.x).toBeGreaterThanOrEqual(8);
    expect(
      button.x + button.width - label.x - label.width
    ).toBeGreaterThanOrEqual(8);
    await context.close();
  });
}
