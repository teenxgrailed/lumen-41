import { inflateRawSync } from "node:zlib";

import { buildTable, readTable } from "@/lib/pages/table-data";
import { tableToXlsx } from "@/lib/pages/table-xlsx";

/** The parts of a ZIP, read through its central directory. */
function unzip(file: Buffer) {
  const end = file.length - 22;
  expect(file.readUInt32LE(end)).toBe(0x06054b50);
  const parts = new Map<string, string>();
  let entry = file.readUInt32LE(end + 16);
  for (let i = 0; i < file.readUInt16LE(end + 10); i += 1) {
    const size = file.readUInt32LE(entry + 20);
    const nameLength = file.readUInt16LE(entry + 28);
    const local = file.readUInt32LE(entry + 42);
    const name = file.toString("utf8", entry + 46, entry + 46 + nameLength);
    const start = local + 30 + file.readUInt16LE(local + 26);
    parts.set(
      name,
      inflateRawSync(file.subarray(start, start + size)).toString("utf8")
    );
    entry += 46 + nameLength;
  }
  return parts;
}

const table = () =>
  buildTable(
    [
      { name: "=Name" },
      { name: "Price", type: "number" },
      { name: "State", type: "select", options: ["Open, soon", 'Say "done"'] },
      { name: "Paid", type: "checkbox" },
      { name: "Due", type: "date" },
      { name: "Link", type: "url" },
    ],
    [
      [
        '=HYPERLINK("http://evil.test","x")',
        "1 200,50",
        'say "done"',
        true,
        "2026-12-31",
        "https://example.com/a?b=1&c=<2>",
      ],
      ["+41 79 000", "", "", "no", "", ""],
      ["@SUM(A1)\n_x0041_ & <b>", -2],
      ["-1\u0001", "12345678901234567890"],
    ]
  );

describe("table as .xlsx", () => {
  const parts = unzip(tableToXlsx(readTable(table())));
  const sheet = parts.get("xl/worksheets/sheet1.xml")!;
  const cells = sheet.match(/<c r="[^"]*"[^>]*?(\/>|>[\s\S]*?<\/c>)/g) ?? [];
  const cell = (ref: string) =>
    cells.find((xml) => xml.startsWith(`<c r="${ref}"`));

  it("freezes a bold header", () => {
    expect(sheet).toContain('<pane ySplit="1" topLeftCell="A2"');
    expect(cell("B1")).toContain('s="3"');
    expect(parts.get("xl/styles.xml")).toContain("<b/>");
  });

  it("never writes a formula", () => {
    expect(sheet).not.toContain("<f>");
    for (const ref of ["A1", "A2", "A3", "A4", "A5"]) {
      expect(cell(ref)).toContain('t="inlineStr"');
      expect(cell(ref)).toMatch(/s="[24]"/);
    }
    expect(cell("A2")).toContain("=HYPERLINK(&quot;http://evil.test&quot;");
    expect(cell("A4")).toContain("_x005F_x0041_ &amp; &lt;b&gt;");
    expect(cell("A5")).toContain(">-1</t>");
  });

  it("writes real numbers, dates and yes/no", () => {
    expect(cell("B2")).toBe('<c r="B2"><v>1200.5</v></c>');
    expect(cell("B4")).toBe('<c r="B4"><v>-2</v></c>');
    // Too long for a spreadsheet number: kept as text.
    expect(cell("B5")).toContain("12345678901234567890</t>");
    expect(cell("D2")).toBe('<c r="D2" t="b"><v>1</v></c>');
    expect(cell("D3")).toBe('<c r="D3" t="b"><v>0</v></c>');
    expect(cell("E2")).toBe('<c r="E2" s="5"><v>46387</v></c>');
  });

  it("links web addresses", () => {
    expect(sheet).toContain('<hyperlink ref="F2" r:id="l0"/>');
    expect(parts.get("xl/worksheets/_rels/sheet1.xml.rels")).toContain(
      'Target="https://example.com/a?b=1&amp;c=%3C2%3E" TargetMode="External"'
    );
  });

  it("offers a select column's options as a dropdown", () => {
    expect(sheet).toContain(
      'sqref="C2:C1001"><formula1>Options!$A$1:$A$2</formula1>'
    );
    expect(parts.get("xl/worksheets/sheet2.xml")).toContain("Open, soon");
    expect(parts.get("xl/workbook.xml")).toContain('state="hidden"');
  });

  it("writes a table with no header and no types as it is", () => {
    const plain = table();
    plain.content!.shift();
    const sheetXml = unzip(tableToXlsx(readTable(plain))).get(
      "xl/worksheets/sheet1.xml"
    )!;
    expect(sheetXml).not.toContain("<pane");
    expect(sheetXml).toContain('<c r="A1"');
  });
});
