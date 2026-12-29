/**
 * Cells on the clipboard: what Excel, Google Sheets and Numbers put there, and
 * what they read back. Pasted HTML is somebody else's text: it is parsed into
 * an inert document (no scripts, no loads) and only words and web addresses
 * are taken from it.
 */
import { safeUrl } from "@/lib/pages/safe-url";
import {
  TABLE_MAX_CELL_LENGTH,
  TABLE_MAX_COLUMNS,
  TABLE_MAX_ROWS,
} from "@/lib/pages/table-data";

import { type SourceCell, rawText } from "./cell-convert";

/** One row more than a table takes: the header. */
export const MAX_GRID_ROWS = TABLE_MAX_ROWS + 1;
/** A paste larger than this is left to the editor. */
const MAX_HTML_LENGTH = 8_000_000;

export interface Grid {
  /** Rows of equal length. */
  cells: SourceCell[][];
  /** Rows or columns beyond what a table holds were left out. */
  clipped: boolean;
  /** Written by a spreadsheet, not by a web page that happens to have a table. */
  spreadsheet: boolean;
  /** Every row came with the same number of cells, before any padding. */
  even: boolean;
}

/** Rows made equally long and cut to what a table holds. */
function grid(rows: SourceCell[][], spreadsheet: boolean): Grid | null {
  if (!rows.length) return null;
  const widest = rows.reduce((width, row) => Math.max(width, row.length), 0);
  if (!widest) return null;
  const width = Math.min(widest, TABLE_MAX_COLUMNS);
  const long = rows.some((row) =>
    row.some((cell) => cell.text.length > TABLE_MAX_CELL_LENGTH)
  );
  return {
    cells: rows.slice(0, MAX_GRID_ROWS).map((row) =>
      Array.from({ length: width }, (_, i) => {
        const cell = row[i] ?? { text: "" };
        return cell.text.length > TABLE_MAX_CELL_LENGTH
          ? { ...cell, text: cell.text.slice(0, TABLE_MAX_CELL_LENGTH) }
          : cell;
      })
    ),
    clipped: long || widest > width || rows.length > MAX_GRID_ROWS,
    spreadsheet,
    even: rows.every((row) => row.length === widest),
  };
}

/* ───────── tab separated text ───────── */

/**
 * The rows of a copied block. A field in quotes may hold tabs and new lines,
 * with "" for a quote; a quote that never closes is an ordinary character.
 */
export function parseTsv(input: string): string[][] {
  const text = input.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  const rows: string[][] = [[]];
  let at = 0;
  for (;;) {
    let field: string | null = null;
    if (text[at] === '"') {
      let value = "";
      for (let i = at + 1; i < text.length; i += 1) {
        if (text[i] !== '"') {
          value += text[i];
        } else if (text[i + 1] === '"') {
          value += '"';
          i += 1;
        } else {
          const next = text[i + 1];
          if (next === undefined || next === "\t" || next === "\n") {
            field = value;
            at = i + 1;
          }
          break;
        }
      }
    }
    if (field === null) {
      let end = at;
      while (end < text.length && text[end] !== "\t" && text[end] !== "\n") {
        end += 1;
      }
      field = text.slice(at, end);
      at = end;
    }
    rows[rows.length - 1].push(field);
    if (at >= text.length) return rows;
    if (text[at] === "\n") rows.push([]);
    at += 1;
  }
}

export function toTsv(rows: readonly (readonly string[])[]): string {
  return rows
    .map((row) =>
      row
        .map((value) =>
          /[\t\n\r]|^"/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
        )
        .join("\t")
    )
    .join("\n");
}

/** Text with tabs in it, read as cells. Null for ordinary text. */
export function textGrid(text: string): Grid | null {
  if (!text.includes("\t")) return null;
  return grid(
    parseTsv(text).map((row) => row.map((value) => ({ text: value }))),
    false
  );
}

/**
 * Rows of one width, not all of them indented: what a spreadsheet copies, as
 * against code or an outline with tabs in it.
 */
export function cellShaped({ cells, even }: Grid): boolean {
  return (
    even &&
    cells.some((row) => row[0].text !== "") &&
    cells.every((row) => row.some((cell) => cell.text !== ""))
  );
}

/** Whether such text is a table on its own: two rows and two columns. */
export function looksTabular(grid: Grid): boolean {
  return cellShaped(grid) && grid.cells.length > 1 && grid.cells[0].length > 1;
}

/* ───────── HTML ───────── */

const BLOCKS = new Set(["P", "DIV", "LI", "H1", "H2", "H3", "H4", "H5", "H6"]);
const SKIPPED = new Set(["STYLE", "SCRIPT", "TEMPLATE", "NOSCRIPT", "TITLE"]);

/** The words of a cell as a browser would show them. */
function visibleText(cell: Element): string {
  let out = "";
  const breakLine = () => {
    if (out && !out.endsWith("\n")) out += "\n";
  };
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      // New lines in the source are only wrapping.
      out += (node.nodeValue ?? "").replace(/[\t\n\f\r ]+/g, " ");
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    const name = element.tagName.toUpperCase();
    if (SKIPPED.has(name)) return;
    if (name === "BR") {
      out += "\n";
      return;
    }
    // Excel's run of spaces: each one counts.
    if (/mso-spacerun:\s*yes/i.test(element.getAttribute("style") ?? "")) {
      out += (element.textContent ?? "").replace(/[\t\n\f\r ]/g, "\u00a0");
      return;
    }
    if (BLOCKS.has(name)) breakLine();
    element.childNodes.forEach(walk);
    if (BLOCKS.has(name)) breakLine();
  };
  cell.childNodes.forEach(walk);
  return (
    out
      .split("\n")
      .map((line) => line.replace(/^ +| +$/g, "").replace(/\u00a0/g, " "))
      .join("\n")
      // Control characters have no place in a page (tab and new line stay).
      .replace(/[\u0000-\u0008\u000b-\u001f]/g, "")
      .replace(/^\n+|\n+$/g, "")
  );
}

/** What Google Sheets says the cell holds. */
function sheetsValue(cell: Element): Record<string, unknown> | null {
  const json = cell.getAttribute("data-sheets-value");
  if (!json) return null;
  try {
    return JSON.parse(json) as Record<string, unknown> | null;
  } catch {
    // Not Sheets' own shape: the shown words will do.
    return null;
  }
}

/** The value behind the shown words, where Excel or Sheets give one. */
function rawValue(cell: Element): number | boolean | undefined {
  const bool = cell.getAttribute("x:bool");
  if (bool) return bool.toUpperCase() === "TRUE";
  const number = cell.getAttribute("x:num");
  if (number && Number.isFinite(Number(number))) return Number(number);
  const value = sheetsValue(cell);
  if (value?.["1"] === 3 && typeof value["3"] === "number") return value["3"];
  if (value?.["1"] === 4) return Boolean(value["4"]);
  return undefined;
}

function sourceCell(cell: Element): SourceCell {
  // Words come from Sheets as they are: spaces and line breaks included.
  const value = sheetsValue(cell);
  const exact =
    value?.["1"] === 2 && typeof value["2"] === "string"
      ? value["2"]
          .replace(/\r\n?/g, "\n")
          .replace(/[\u0000-\u0008\u000b-\u001f]/g, "")
      : null;
  const out: SourceCell = { text: exact ?? visibleText(cell) };
  const raw = rawValue(cell);
  if (raw !== undefined) out.raw = raw;
  const href = cell.querySelector("a[href]")?.getAttribute("href");
  const link = href ? safeUrl(href, { allowMailto: true, paths: [] }) : null;
  if (link) out.link = link;
  return out;
}

const span = (value: string | null, max: number) => {
  const number = Number(value);
  return Number.isInteger(number) && number > 1 ? Math.min(number, max) : 1;
};

const SPREADSHEET =
  /urn:schemas-microsoft-com:office:excel|ProgId["' =]+content=["']?Excel|google-sheets-html-origin|data-sheets-|Cocoa HTML Writer/i;

/**
 * The one table of a clipboard fragment that is nothing but that table. Null
 * for anything else: prose with a table in it pastes as prose.
 */
export function htmlGrid(html: string): Grid | null {
  if (!/<table[\s>]/i.test(html) || html.length > MAX_HTML_LENGTH) return null;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const body = doc.body;
  body
    .querySelectorAll("style, script, meta, link, title, template, noscript")
    .forEach((node) => node.remove());
  const tables = body.querySelectorAll("table");
  if (tables.length !== 1) return null;
  const table = tables[0] as HTMLTableElement;
  const around = body.cloneNode(true) as HTMLElement;
  around.querySelector("table")!.remove();
  if (around.textContent?.trim() || around.querySelector("img")) return null;

  const rows: SourceCell[][] = [];
  const list = Array.from(table.rows).slice(0, MAX_GRID_ROWS + 1);
  list.forEach((row, y) => {
    rows[y] ??= [];
    let x = 0;
    for (const cell of Array.from(row.cells)) {
      while (rows[y][x]) x += 1;
      if (x >= TABLE_MAX_COLUMNS + 1) break;
      const across = span(cell.getAttribute("colspan"), TABLE_MAX_COLUMNS);
      const down = span(cell.getAttribute("rowspan"), list.length - y);
      const value = sourceCell(cell);
      for (let dy = 0; dy < down; dy += 1) {
        rows[y + dy] ??= [];
        for (let dx = 0; dx < across; dx += 1) {
          rows[y + dy][x + dx] = dx || dy ? { text: "" } : value;
        }
      }
      x += across;
    }
  });
  return grid(rows, SPREADSHEET.test(html));
}

/**
 * "####" is how a narrow column shows a number. The plain text beside the
 * HTML has the value, where it has the same shape; else the number behind it.
 */
export function unhide(found: Grid, text: string): Grid {
  const hidden = (cell: SourceCell) => /^#+$/.test(cell.text);
  if (!found.cells.some((row) => row.some(hidden))) return found;
  const plain = parseTsv(text);
  const same =
    !!text &&
    plain.length === found.cells.length &&
    plain.every((row) => row.length === found.cells[0].length);
  return {
    ...found,
    cells: found.cells.map((row, y) =>
      row.map((cell, x) => {
        if (!hidden(cell)) return cell;
        // The plain text may show the hashes too.
        const value = same ? plain[y][x] : "";
        if (!/^#*$/.test(value)) return { ...cell, text: value };
        return typeof cell.raw === "number"
          ? { ...cell, text: rawText(cell.raw), hidden: true }
          : cell;
      })
    ),
  };
}

/** Copied cells, not a picture: spreadsheets put both on the clipboard. */
export function hasCellClipboard(data: DataTransfer | null | undefined) {
  const html = data?.getData?.("text/html") ?? "";
  return /<table[\s>]/i.test(html);
}
