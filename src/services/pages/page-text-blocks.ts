import type { PageBlockInput } from "@/services/pages/page-write-path";
import { PageAuthor } from "@prisma/client";
import type { JSONContent } from "@tiptap/core";

import { pageBlocksFromDocument } from "@/components/pages/page-document";

import {
  TABLE_MAX_COLUMNS,
  TABLE_MAX_ROWS,
  textContent,
} from "@/lib/pages/table-data";

/** Longest body one connector call may write, in characters. */
export const PAGE_TEXT_MAX_LENGTH = 100_000;

export type PageTextFormat = "markdown" | "plain";

function textNodes(lines: string[]): JSONContent[] | undefined {
  const content: JSONContent[] = [];
  lines.forEach((line, index) => {
    if (index > 0) content.push({ type: "hardBreak" });
    if (line) content.push({ type: "text", text: line });
  });
  // A paragraph made only of breaks is still an empty paragraph.
  return content.some((node) => node.type === "text") ? content : undefined;
}

function paragraph(lines: string[]): JSONContent {
  return { type: "paragraph", content: textNodes(lines) };
}

const HEADING = /^(#{1,6})\s+(.*)$/;
const TASK = /^\s*[-*+]\s+\[( |x|X)\]\s+(.*)$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const ORDERED = /^\s*\d+[.)]\s+(.*)$/;
const QUOTE = /^>\s?(.*)$/;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const FENCE = /^```\s*([\w+-]*)\s*$/;

const DELIMITER_CELL = /^:?-+:?$/;

/**
 * A pipe row split into its cells, or null when the line has no unescaped
 * pipe. `\|` is a pipe inside a cell, `\\` a backslash, `<br>` a new line.
 */
function pipeCells(line: string): string[] | null {
  const source = line.trim();
  const cells: string[] = [];
  let cell = "";
  let pipes = 0;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];
    if (char === "\\" && (next === "|" || next === "\\")) {
      cell += next;
      index += 1;
    } else if (char === "|") {
      pipes += 1;
      // The pipe that opens a row starts no cell.
      if (index > 0) cells.push(cell);
      cell = "";
      if (index === source.length - 1) break;
    } else {
      cell += char;
    }
    if (index === source.length - 1) cells.push(cell);
  }
  if (!pipes) return null;
  // Split, then trim: `\s*<br` as one pattern is quadratic on long blank runs.
  return cells.map((value) =>
    value
      .split(/<br\s*\/?>/i)
      .map((part) => part.trim())
      .join("\n")
      .trim()
  );
}

/** A line that begins another kind of block, so no paragraph or table goes on. */
const startsBlock = (line: string) =>
  [FENCE, HEADING, RULE, BULLET, ORDERED, QUOTE].some((pattern) =>
    pattern.test(line)
  );

/**
 * The header cells of a GitHub-style table starting at `lines[start]`: a header
 * row followed by a delimiter row with as many cells. Anything else that holds
 * pipes is text. Looks at those two lines only, so it can be asked of every
 * line without the parse growing quadratic.
 */
function tableHeader(lines: string[], start: number) {
  const header = pipeCells(lines[start]);
  const delimiter = pipeCells(lines[start + 1] ?? "");
  if (
    !header ||
    !delimiter ||
    header.length !== delimiter.length ||
    header.length > TABLE_MAX_COLUMNS ||
    !delimiter.every((cell) => DELIMITER_CELL.test(cell))
  ) {
    return null;
  }
  return header;
}

/**
 * The table starting at `lines[start]`. It takes at most `TABLE_MAX_ROWS` rows;
 * lines after that are read on as ordinary text, so nothing is lost.
 */
function pipeTable(lines: string[], start: number) {
  const header = tableHeader(lines, start);
  if (!header) return null;
  const rows: string[][] = [];
  let end = start + 2;
  while (
    end < lines.length &&
    rows.length < TABLE_MAX_ROWS &&
    !startsBlock(lines[end])
  ) {
    const cells = pipeCells(lines[end]);
    if (!cells) break;
    // A row with too many cells keeps them all, in the last column.
    const extra = cells.splice(header.length - 1);
    cells.push(extra.join(" | "));
    while (cells.length < header.length) cells.push("");
    rows.push(cells);
    end += 1;
  }

  const row = (cells: string[], type: "tableHeader" | "tableCell") => ({
    type: "tableRow",
    content: cells.map((value) => ({
      type,
      attrs: { colspan: 1, rowspan: 1, colwidth: null },
      content: textContent(value),
    })),
  });
  const node: JSONContent = {
    type: "table",
    content: [
      // An all-empty header is how a table without one is written.
      ...(header.some(Boolean) || !rows.length
        ? [row(header, "tableHeader")]
        : []),
      ...rows.map((cells) => row(cells, "tableCell")),
    ],
  };
  return { node, end };
}

/**
 * Turns Markdown into the editor's document nodes: headings, bulleted,
 * numbered and check lists, quotes, code fences, rules, pipe tables and
 * paragraphs. Inline
 * Markdown (bold, links) stays as literal text.
 */
function markdownNodes(text: string): JSONContent[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const nodes: JSONContent[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    const fence = FENCE.exec(line);
    if (fence) {
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !FENCE.test(lines[index])) {
        code.push(lines[index]);
        index += 1;
      }
      index += 1; // closing fence
      const body = code.join("\n");
      nodes.push({
        type: "codeBlock",
        attrs: { language: fence[1] || null },
        content: body ? [{ type: "text", text: body }] : undefined,
      });
      continue;
    }
    if (!line.trim()) {
      index += 1;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      nodes.push({
        type: "heading",
        attrs: { level: Math.min(3, heading[1].length) },
        content: textNodes([heading[2].trim()]),
      });
      index += 1;
      continue;
    }
    if (RULE.test(line)) {
      nodes.push({ type: "horizontalRule" });
      index += 1;
      continue;
    }
    if (TASK.test(line)) {
      const items: JSONContent[] = [];
      let match: RegExpExecArray | null;
      while (index < lines.length && (match = TASK.exec(lines[index]))) {
        items.push({
          type: "taskItem",
          attrs: { checked: match[1] !== " " },
          content: [paragraph([match[2]])],
        });
        index += 1;
      }
      nodes.push({ type: "taskList", content: items });
      continue;
    }
    const list = BULLET.test(line)
      ? { type: "bulletList", pattern: BULLET }
      : ORDERED.test(line)
        ? { type: "orderedList", pattern: ORDERED }
        : null;
    if (list) {
      const items: JSONContent[] = [];
      let match: RegExpExecArray | null;
      while (
        index < lines.length &&
        !TASK.test(lines[index]) &&
        (match = list.pattern.exec(lines[index]))
      ) {
        items.push({ type: "listItem", content: [paragraph([match[1]])] });
        index += 1;
      }
      nodes.push({ type: list.type, content: items });
      continue;
    }
    if (QUOTE.test(line)) {
      const quoted: string[] = [];
      let match: RegExpExecArray | null;
      while (index < lines.length && (match = QUOTE.exec(lines[index]))) {
        quoted.push(match[1]);
        index += 1;
      }
      nodes.push({ type: "blockquote", content: [paragraph(quoted)] });
      continue;
    }
    const table = pipeTable(lines, index);
    if (table) {
      nodes.push(table.node);
      index = table.end;
      continue;
    }
    const text: string[] = [];
    while (
      index < lines.length &&
      lines[index].trim() &&
      !startsBlock(lines[index]) &&
      !(text.length && tableHeader(lines, index))
    ) {
      text.push(lines[index]);
      index += 1;
    }
    nodes.push(paragraph(text));
  }
  return nodes;
}

/** One paragraph per non-empty line. */
function plainNodes(text: string): JSONContent[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => paragraph([line]));
}

/**
 * Page blocks, in the format the editor saves (`{ json: node }`), for text an
 * external caller sends. Positions are left for the writer to assign.
 */
export function pageBlocksFromText(
  text: string,
  format: PageTextFormat = "markdown",
  createdBy: PageAuthor = PageAuthor.AI
): PageBlockInput[] {
  const content = format === "plain" ? plainNodes(text) : markdownNodes(text);
  if (content.length === 0) return [];
  return pageBlocksFromDocument({ type: "doc", content }).map((block) => ({
    ...block,
    content: JSON.parse(JSON.stringify(block.content)),
    createdBy,
  }));
}
