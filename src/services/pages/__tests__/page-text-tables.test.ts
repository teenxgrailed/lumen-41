import { pageBlocksFromText } from "@/services/pages/page-text-blocks";

import { pageToMarkdown } from "@/lib/pages/export-markdown";
import { buildTable, readTable } from "@/lib/pages/table-data";

const blocks = (text: string) => pageBlocksFromText(text);
const types = (text: string) => blocks(text).map((block) => block.type);
const tableOf = (text: string, at = 0) =>
  readTable(
    (blocks(text)[at].content as { json: Parameters<typeof readTable>[0] }).json
  );

describe("Markdown pipe tables", () => {
  it("becomes a real table", () => {
    const table = tableOf(
      "| Item | Note |\n|:---|---:|\n| Coat | a \\| b |\n| Bag | one<br>two |"
    );
    expect(table.header).toBe(true);
    expect(table.columns.map((column) => column.name)).toEqual([
      "Item",
      "Note",
    ]);
    expect(table.rows).toEqual([
      ["Coat", "a | b"],
      ["Bag", "one\ntwo"],
    ]);
  });

  it("is found without outer pipes and right after a paragraph", () => {
    const text = "Prices:\nItem | CHF\n--- | ---\nCoat | 120\n\nDone";
    expect(types(text)).toEqual(["PARAGRAPH", "TABLE", "PARAGRAPH"]);
    expect(tableOf(text, 1).rows).toEqual([["Coat", "120"]]);
  });

  it("keeps every cell of an uneven row", () => {
    expect(tableOf("|a|b|\n|-|-|\n|1|\n|1|2|3|").rows).toEqual([
      ["1", ""],
      ["1", "2 | 3"],
    ]);
  });

  it.each([
    "a | b",
    "either this | or that\nand more | here",
    "| a | b |\n| c | d |",
    "a | b\n---",
    "| a | b |\n|---|",
    "```\n| a |\n|---|\n```",
  ])("leaves other text with pipes alone: %j", (text) => {
    expect(types(text)).not.toContain("TABLE");
  });

  it("leaves a table too wide to edit as text", () => {
    const line = `|${"a|".repeat(31)}`;
    expect(types(`${line}\n|${"-|".repeat(31)}`)).toEqual(["PARAGRAPH"]);
  });

  it.each([
    ["thousands of delimiter-like lines", "|-|\n".repeat(24_999)],
    [
      "a very long run of spaces in a cell",
      `|a|\n|-|\n|x${" ".repeat(99_000)}y|`,
    ],
    [
      "thousands of lines under a header too wide",
      `${`|${"a|".repeat(31)}\n|${"-|".repeat(31)}\n`.repeat(700)}`,
    ],
  ])("parses %s without stalling", (_, text) => {
    const started = Date.now();
    blocks(text);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("keeps the rows beyond the limit as text", () => {
    const rows = Array.from({ length: 1_203 }, (_, i) => `| r${i + 1} |`);
    const text = ["| n |", "|---|", ...rows].join("\n");
    expect(types(text)).toEqual(["TABLE", "PARAGRAPH"]);
    expect(tableOf(text).rows).toHaveLength(1_000);
    expect(JSON.stringify(blocks(text)[1].content)).toContain("| r1001 |");
    expect(JSON.stringify(blocks(text)[1].content)).toContain("| r1203 |");
  });

  it.each([
    ["- item | with a pipe", "BULLET_LIST"],
    ["1. item | with a pipe", "NUMBERED_LIST"],
    ["## heading | with a pipe", "HEADING"],
    ["> quote | with a pipe", "QUOTE"],
  ])("ends the table before %j", (line) => {
    const text = `| a |\n|---|\n| 1 |\n${line}`;
    const made = types(text);
    expect(made).toHaveLength(2);
    expect(made[0]).toBe("TABLE");
    expect(made[1]).not.toBe("TABLE");
    expect(tableOf(text).rows).toEqual([["1"]]);
  });

  it("leaves plain format alone", () => {
    expect(
      pageBlocksFromText("|a|\n|-|", "plain").map((block) => block.type)
    ).toEqual(["PARAGRAPH", "PARAGRAPH"]);
  });

  it("comes back the same after an export", () => {
    const json = buildTable(
      [{ name: "A|B" }, { name: "Path" }],
      [["x | y", "c:\\new\nnext"]]
    );
    const markdown = pageToMarkdown({
      title: "T",
      blocks: [
        {
          id: "t",
          type: "TABLE",
          content: { json },
          position: 1,
          parentBlockId: null,
        },
      ],
    } as never);
    expect(markdown).toContain("| A\\|B | Path |");
    expect(markdown).toContain("| x \\| y | c:\\\\new<br>next |");
    const table = tableOf(markdown.slice(markdown.indexOf("|")));
    expect(table.columns.map((column) => column.name)).toEqual(["A|B", "Path"]);
    expect(table.rows).toEqual([["x | y", "c:\\new\nnext"]]);
  });
});
