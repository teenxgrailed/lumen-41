/**
 * Reading and changing a table inside a page, on its editor JSON. Pure: the
 * API, the connector tools, the live collaboration write and the .xlsx export
 * all use these rules, so a value one of them accepts is a value all accept.
 *
 * The column contract is `table-columns.ts`: a cell holds plain text, and the
 * type sits on the first row's cells. A change is first planned as a
 * `TablePatch` (rows to add, cells to replace) and only then applied, so the
 * saved blocks and an open collaborative document get exactly the same edit
 * and nothing outside it is rewritten.
 */
import type { JSONContent } from "@tiptap/core";

import { newDate } from "@/lib/date-utils";
import { safeUrl } from "@/lib/pages/safe-url";
import {
  CHECKBOX_OFF,
  CHECKBOX_ON,
  COLUMN_OPTIONS_ATTR,
  COLUMN_TYPE_ATTR,
  TABLE_MAX_OPTIONS,
  TABLE_MAX_OPTION_LENGTH,
  type TableColumnOption,
  type TableColumnSpec,
  type TableColumnType,
  columnSpec,
  matchOption,
  parseColumnOptions,
} from "@/lib/pages/table-columns";

export const TABLE_MAX_COLUMNS = 30;
/** Data rows a table may hold after an API or connector write. */
export const TABLE_MAX_ROWS = 1000;
export const TABLE_MAX_ROWS_PER_WRITE = 200;
export const TABLE_MAX_CELL_LENGTH = 4000;
export const TABLE_MAX_NAME_LENGTH = 120;
/** All cell text of one write together. */
export const TABLE_MAX_WRITE_LENGTH = 100_000;

/** Something the caller sent is wrong; the message says what. */
export class TableInputError extends Error {
  readonly code = "TABLE_INPUT";
}

export class TableNotFoundError extends Error {
  readonly code = "TABLE_NOT_FOUND";

  constructor() {
    super("There is no table with that id on this page");
  }
}

/** The row no longer holds what the caller expected. */
export class TableConflictError extends Error {
  readonly code = "TABLE_ROW_CHANGED";
}

export type TableValue = string | number | boolean | null;

/** A row is a list in column order, or an object keyed by column name. */
export type TableRowInput = TableValue[] | Record<string, TableValue>;

export interface TableColumnInput {
  name: string;
  type?: TableColumnType;
  /** `select` only: labels, or labels with a page palette colour id. */
  options?: (string | { label: string; color: string })[];
}

export interface TableColumn {
  name: string;
  type: TableColumnType;
  options: TableColumnOption[];
}

export interface TableData {
  /** Whether the first row is a header row that names the columns. */
  header: boolean;
  columns: TableColumn[];
  /** Data rows (the header row is not one), cells as plain text. */
  rows: string[][];
  /** The address a cell links to, in the same shape as `rows`. */
  links: (string | null)[][];
  /** No merged or missing cells: only such a table can be written to. */
  regular: boolean;
}

export interface TablePatch {
  /** Row nodes to add after the last row. */
  append: JSONContent[];
  /** Cells whose content is replaced; `row` and `cell` index the node tree. */
  set: { row: number; cell: number; content: JSONContent[] }[];
}

function nodeText(node: JSONContent): string {
  if (node.type === "text") return node.text ?? "";
  if (node.type === "hardBreak") return "\n";
  const inline =
    node.type === "paragraph" ||
    node.type === "heading" ||
    node.type === "codeBlock";
  return (node.content ?? []).map(nodeText).join(inline ? "" : "\n");
}

export function cellText(cell: JSONContent): string {
  return (cell.content ?? []).map(nodeText).join("\n");
}

function firstLink(node: JSONContent): string | null {
  const mark = node.marks?.find((candidate) => candidate.type === "link");
  if (mark) return safeUrl(mark.attrs?.href, { allowMailto: true });
  for (const child of node.content ?? []) {
    const href = firstLink(child);
    if (href) return href;
  }
  return null;
}

/** A cell's text as paragraph content; new lines become line breaks. */
export function textContent(text: string): JSONContent[] {
  if (!text) return [{ type: "paragraph" }];
  const content: JSONContent[] = [];
  text.split("\n").forEach((line, index) => {
    if (index > 0) content.push({ type: "hardBreak" });
    if (line) content.push({ type: "text", text: line });
  });
  return [{ type: "paragraph", content }];
}

const span = (value: unknown) => {
  const number = Number(value);
  return Number.isInteger(number) && number > 1 ? Math.min(number, 1000) : 1;
};

/** The cells of each row placed where the eye sees them (merges leave gaps). */
function grid(rows: JSONContent[]) {
  const out: (JSONContent | null | undefined)[][] = rows.map(() => []);
  let merged = false;
  rows.forEach((row, rowIndex) => {
    let column = 0;
    for (const cell of row.content ?? []) {
      while (out[rowIndex][column] !== undefined) column += 1;
      const down = span(cell.attrs?.rowspan);
      const across = span(cell.attrs?.colspan);
      if (down > 1 || across > 1) merged = true;
      for (let y = 0; y < down && rowIndex + y < rows.length; y += 1) {
        for (let x = 0; x < across; x += 1) {
          out[rowIndex + y][column + x] = x || y ? null : cell;
        }
      }
      column += across;
    }
  });
  const width = Math.max(0, ...out.map((row) => row.length));
  const regular =
    !merged && rows.every((row) => (row.content?.length ?? 0) === width);
  return {
    cells: out.map((row) =>
      Array.from({ length: width }, (_, index) => row[index] ?? null)
    ),
    width,
    regular,
  };
}

export function hasHeaderRow(table: JSONContent) {
  const first = table.content?.[0]?.content;
  return Boolean(
    first?.length && first.every((cell) => cell.type === "tableHeader")
  );
}

export function readTable(table: JSONContent): TableData {
  const rows = table.content ?? [];
  const { cells, width, regular } = grid(rows);
  const header = hasHeaderRow(table);
  const columns = Array.from({ length: width }, (_, index) => {
    const first = cells[0]?.[index] ?? null;
    const name = header && first ? cellText(first).trim() : "";
    return {
      name: name || `Column ${index + 1}`,
      ...columnSpec(first?.attrs),
    };
  });
  const data = header ? cells.slice(1) : cells;
  return {
    header,
    columns,
    rows: data.map((row) => row.map((cell) => (cell ? cellText(cell) : ""))),
    links: data.map((row) =>
      row.map((cell) => (cell ? firstLink(cell) : null))
    ),
    regular,
  };
}

const NUMBER_RE = /^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i;
const PLAIN_NUMBER_RE = /^-?\d+(\.\d+)?$/;

/**
 * A number typed by a person: spaces and ' are thousands marks; with both a
 * comma and a dot the last one is the decimal mark; a lone comma is decimal
 * unless it groups thousands ("1,5" is 1.5, "1,234" is 1234). Null when the
 * text is not a finite number.
 */
export function parseNumberText(raw: string): number | null {
  let text = raw.replace(/[\s'\u00a0\u202f]/g, "");
  const comma = text.lastIndexOf(",");
  const dot = text.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) {
    text =
      comma > dot
        ? text.replace(/\./g, "").replace(",", ".")
        : text.replace(/,/g, "");
  } else if (comma >= 0) {
    text = /^[+-]?[1-9]\d{0,2}(,\d{3})+$/.test(text)
      ? text.replace(/,/g, "")
      : text.replace(",", ".");
  }
  if (!NUMBER_RE.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/** A real calendar day written as YYYY-MM-DD, as UTC parts. */
export function parseDateText(raw: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const probe = newDate(Date.UTC(year, month - 1, day));
  return year >= 1000 &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
    ? { year, month, day }
    : null;
}

export function isWebAddress(text: string) {
  if (/\s/.test(text)) return false;
  try {
    const { protocol } = new URL(text);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

const quote = (value: unknown) => {
  const text = String(value);
  return `"${text.length > 60 ? `${text.slice(0, 60)}…` : text}"`;
};

/**
 * One value, checked against its column, as the text the cell will hold. Empty
 * input clears the cell in every type.
 */
export function cellValue(
  column: { name: string } & TableColumnSpec,
  value: TableValue | undefined
): string {
  if (value === undefined || value === null) return "";
  if (!["string", "number", "boolean"].includes(typeof value)) {
    throw new TableInputError(
      `A value must be text, a number or true/false (column "${column.name}")`
    );
  }
  const raw = String(value)
    .replace(/\r\n?/g, "\n")
    // Control characters have no place in a page (tab and new line stay).
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
  const text = raw.trim();
  if (!text) return "";
  if (raw.length > TABLE_MAX_CELL_LENGTH) {
    throw new TableInputError(
      `A cell holds at most ${TABLE_MAX_CELL_LENGTH} characters (column "${column.name}")`
    );
  }
  const fail = (what: string): never => {
    throw new TableInputError(
      `${quote(value)} is not ${what} (column "${column.name}")`
    );
  };
  switch (column.type) {
    case "text":
      return raw;
    case "number": {
      if (typeof value === "boolean") return fail("a number");
      if (typeof value === "number") {
        return Number.isFinite(value) ? String(value) : fail("a number");
      }
      const parsed = parseNumberText(text);
      if (parsed === null) return fail("a number");
      // Keep "1.50" and long numbers as written.
      return PLAIN_NUMBER_RE.test(text) ? text : String(parsed);
    }
    case "checkbox": {
      const word = text.toLowerCase();
      if (["true", "yes", "1", "x", "✓"].includes(word)) return CHECKBOX_ON;
      if (["false", "no", "0"].includes(word)) return CHECKBOX_OFF;
      return fail("yes or no");
    }
    case "date":
      return parseDateText(text) ? text : fail("a real date as YYYY-MM-DD");
    case "url":
      return isWebAddress(text)
        ? text
        : fail("a web address starting with http:// or https://");
    case "select": {
      const option = matchOption(column, text);
      if (option) return option.label;
      return fail(
        column.options.length
          ? `one of the options (${column.options.map((o) => o.label).join(", ")})`
          : "an option: this column has none"
      );
    }
  }
}

function writeBudget() {
  let left = TABLE_MAX_WRITE_LENGTH;
  return (text: string) => {
    left -= text.length;
    if (left < 0) {
      throw new TableInputError(
        `One call writes at most ${TABLE_MAX_WRITE_LENGTH} characters; send the rows in smaller batches`
      );
    }
    return text;
  };
}

/**
 * The column indexes a row's values go to. A list fills columns from the left;
 * an object names them, whatever the letter case.
 */
function rowValues(
  columns: TableColumn[],
  row: TableRowInput
): Map<number, TableValue> {
  const values = new Map<number, TableValue>();
  if (Array.isArray(row)) {
    if (row.length > columns.length) {
      throw new TableInputError(
        `A row has ${row.length} values but the table has ${columns.length} columns`
      );
    }
    row.forEach((value, index) => values.set(index, value));
    return values;
  }
  if (!row || typeof row !== "object") {
    throw new TableInputError("A row is a list or an object keyed by column");
  }
  for (const [key, value] of Object.entries(row)) {
    const wanted = key.trim().toLowerCase();
    const found = columns.flatMap((column, index) =>
      column.name.toLowerCase() === wanted ? [index] : []
    );
    if (found.length === 0) {
      throw new TableInputError(
        `There is no column ${quote(key)}. Columns: ${columns.map((c) => c.name).join(", ")}`
      );
    }
    if (found.length > 1) {
      throw new TableInputError(
        `Two columns are called ${quote(key)}; send the row as a list instead`
      );
    }
    values.set(found[0], value);
  }
  return values;
}

function assertRowCount(count: number) {
  if (count > TABLE_MAX_ROWS_PER_WRITE) {
    throw new TableInputError(
      `One call adds at most ${TABLE_MAX_ROWS_PER_WRITE} rows`
    );
  }
}

function assertWritable(data: TableData) {
  if (!data.regular) {
    throw new TableInputError(
      "This table has merged or missing cells; it can be read but not changed this way"
    );
  }
}

/** `widths` carries each column's stored width over to the new cells. */
function dataRows(
  columns: TableColumn[],
  rows: TableRowInput[],
  widths: unknown[] = []
): JSONContent[] {
  const spend = writeBudget();
  return rows.map((row, rowIndex) => {
    let values: Map<number, TableValue>;
    let cells: string[];
    try {
      values = rowValues(columns, row);
      cells = columns.map((column, index) =>
        spend(cellValue(column, values.get(index)))
      );
    } catch (error) {
      if (!(error instanceof TableInputError)) throw error;
      throw new TableInputError(`Row ${rowIndex + 1}: ${error.message}`);
    }
    return {
      type: "tableRow",
      content: cells.map((text, index) => ({
        type: "tableCell",
        attrs: {
          colspan: 1,
          rowspan: 1,
          ...(widths[index] ? { colwidth: widths[index] } : {}),
        },
        content: textContent(text),
      })),
    };
  });
}

function buildColumns(input: TableColumnInput[]): TableColumn[] {
  if (!input.length) {
    throw new TableInputError("A table needs at least one column");
  }
  if (input.length > TABLE_MAX_COLUMNS) {
    throw new TableInputError(
      `A table has at most ${TABLE_MAX_COLUMNS} columns`
    );
  }
  const seen = new Set<string>();
  return input.map((raw) => {
    const name = String(raw.name ?? "")
      .replace(/\s+/g, " ")
      .trim();
    if (!name || name.length > TABLE_MAX_NAME_LENGTH) {
      throw new TableInputError(
        `A column name has 1 to ${TABLE_MAX_NAME_LENGTH} characters`
      );
    }
    if (seen.has(name.toLowerCase())) {
      throw new TableInputError(`Column ${quote(name)} is given twice`);
    }
    seen.add(name.toLowerCase());
    const type = raw.type ?? "text";
    const given = raw.options ?? [];
    if (type !== "select") {
      if (given.length) {
        throw new TableInputError(
          `Only a select column has options (column "${name}")`
        );
      }
      return { name, ...columnSpec({ [COLUMN_TYPE_ATTR]: type }) };
    }
    if (given.length > TABLE_MAX_OPTIONS) {
      throw new TableInputError(
        `A select column has at most ${TABLE_MAX_OPTIONS} options (column "${name}")`
      );
    }
    const long = given.some(
      (option) =>
        (typeof option === "string" ? option : String(option?.label)).trim()
          .length > TABLE_MAX_OPTION_LENGTH
    );
    if (long) {
      throw new TableInputError(
        `An option has at most ${TABLE_MAX_OPTION_LENGTH} characters (column "${name}")`
      );
    }
    const options = parseColumnOptions(given);
    if (!options.length) {
      throw new TableInputError(
        `Column "${name}" is a select and needs options`
      );
    }
    return { name, type, options };
  });
}

/** A new table node: a header row of columns, then the rows. */
export function buildTable(
  columnInput: TableColumnInput[],
  rows: TableRowInput[] = [],
  blockId: string | null = null
): JSONContent {
  const columns = buildColumns(columnInput);
  assertRowCount(rows.length);
  return {
    type: "table",
    attrs: { blockId },
    content: [
      {
        type: "tableRow",
        content: columns.map((column) => ({
          type: "tableHeader",
          attrs: {
            colspan: 1,
            rowspan: 1,
            ...(column.type === "text"
              ? {}
              : { [COLUMN_TYPE_ATTR]: column.type }),
            ...(column.type === "select"
              ? { [COLUMN_OPTIONS_ATTR]: column.options }
              : {}),
          },
          content: textContent(column.name),
        })),
      },
      ...dataRows(columns, rows),
    ],
  };
}

export function planAppend(
  table: JSONContent,
  rows: TableRowInput[]
): TablePatch {
  const data = readTable(table);
  assertWritable(data);
  if (!data.columns.length) {
    throw new TableInputError("This table has no columns");
  }
  if (!rows.length) throw new TableInputError("Give at least one row");
  assertRowCount(rows.length);
  if (data.rows.length + rows.length > TABLE_MAX_ROWS) {
    throw new TableInputError(`A table holds at most ${TABLE_MAX_ROWS} rows`);
  }
  const widths = (table.content?.[0]?.content ?? []).map(
    (cell) => cell.attrs?.colwidth
  );
  return { append: dataRows(data.columns, rows, widths), set: [] };
}

/**
 * Changes one data row. `rowNumber` counts data rows from 1. A list sets the
 * columns from the left, an object only the ones it names; the rest stay.
 * `expect` refuses the change when the row no longer holds those values.
 */
export function planUpdate(
  table: JSONContent,
  rowNumber: number,
  values: TableRowInput,
  expect?: TableRowInput
): TablePatch {
  const data = readTable(table);
  assertWritable(data);
  if (
    !Number.isInteger(rowNumber) ||
    rowNumber < 1 ||
    rowNumber > data.rows.length
  ) {
    throw new TableInputError(
      data.rows.length
        ? `There is no row ${rowNumber}; the table has rows 1 to ${data.rows.length}`
        : "The table has no rows yet; add them first"
    );
  }
  const current = data.rows[rowNumber - 1];
  if (expect !== undefined) {
    for (const [index, value] of rowValues(data.columns, expect)) {
      const wanted =
        typeof value === "boolean"
          ? value
            ? CHECKBOX_ON
            : CHECKBOX_OFF
          : String(value ?? "");
      if (current[index].trim() !== wanted.trim()) {
        throw new TableConflictError(
          `Row ${rowNumber} changed: column "${data.columns[index].name}" is now ${quote(current[index])}. Read the table again.`
        );
      }
    }
  }
  const changes = rowValues(data.columns, values);
  if (!changes.size) throw new TableInputError("Give at least one value");
  const spend = writeBudget();
  const row = data.header ? rowNumber : rowNumber - 1;
  const set: TablePatch["set"] = [];
  for (const [cell, value] of changes) {
    // Without a header row the first row's cells also carry the column types,
    // which stay: only the content is replaced.
    const text = spend(cellValue(data.columns[cell], value));
    if (text !== current[cell]) {
      set.push({ row, cell, content: textContent(text) });
    }
  }
  return { append: [], set };
}

export function applyPatch(table: JSONContent, patch: TablePatch): JSONContent {
  const next = structuredClone(table);
  const rows = (next.content ??= []);
  for (const { row, cell, content } of patch.set) {
    const target = rows[row]?.content?.[cell];
    if (target) target.content = structuredClone(content);
  }
  rows.push(...structuredClone(patch.append));
  return next;
}

export const appendRows = (table: JSONContent, rows: TableRowInput[]) =>
  applyPatch(table, planAppend(table, rows));

export const updateRow = (
  table: JSONContent,
  rowNumber: number,
  values: TableRowInput,
  expect?: TableRowInput
) => applyPatch(table, planUpdate(table, rowNumber, values, expect));
