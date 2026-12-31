/**
 * A page table as an .xlsx workbook: a ZIP of a few XML parts, written with
 * `node:zlib` so no dependency is added. Server only.
 *
 * Every word is written as an inline string, which a spreadsheet never
 * evaluates, so text such as `=HYPERLINK(…)` stays text. Cells starting with a
 * formula character also get Excel's quote prefix, so editing one does not
 * turn it into a formula either. Typed columns become real numbers, dates,
 * TRUE/FALSE, links and dropdowns; a value that does not fit its column is
 * written as the text it is.
 */
import { deflateRawSync } from "node:zlib";

import {
  type TableData,
  isWebAddress,
  parseDateText,
  parseNumberText,
} from "@/lib/pages/table-data";

export const XLSX_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return value >>> 0;
});

function crc32(data: Buffer) {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function zip(files: [name: string, body: string][]) {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, body] of files) {
    const fileName = Buffer.from(name, "utf8");
    const data = Buffer.from(body, "utf8");
    const packed = deflateRawSync(data);
    // Shared by the local header and the directory entry: version, UTF-8
    // flag, deflate, a fixed 1980-01-01 time stamp, CRC and sizes.
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(0x0800, 2);
    common.writeUInt16LE(8, 4);
    common.writeUInt16LE(0x21, 8);
    common.writeUInt32LE(crc32(data), 10);
    common.writeUInt32LE(packed.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(fileName.length, 22);

    const local = Buffer.alloc(4);
    local.writeUInt32LE(0x04034b50);
    parts.push(local, common, fileName, packed);

    const entry = Buffer.alloc(6);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE(20, 4);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    directory.push(entry, common, tail, fileName);

    offset += 4 + common.length + fileName.length + packed.length;
  }
  const central = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, central, end]);
}

/** Text as XML, without the characters XML cannot carry. */
function xml(text: string) {
  return (
    text
      .replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "")
      // Excel reads `_x0041_` as a letter; keep the words as they were typed.
      .replace(/_x(?=[0-9a-fA-F]{4}_)/g, "_x005F_x")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/\r/g, "&#13;")
  );
}

const STYLE = {
  text: 1,
  quoted: 2,
  header: 3,
  quotedHeader: 4,
  date: 5,
  link: 6,
} as const;

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE_REL =
  "http://schemas.openxmlformats.org/package/2006/relationships";
const TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml";

const align = '<alignment vertical="top" wrapText="1"/>';
const xf = (numFmt: number, font: number, extra = "") =>
  `<xf numFmtId="${numFmt}" fontId="${font}" fillId="0" borderId="0" xfId="0" applyAlignment="1"${extra}>${align}</xf>`;

const STYLES = `${XML}<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><u/><sz val="11"/><color rgb="FF0563C1"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="7"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>${xf(0, 0)}${xf(0, 0, ' quotePrefix="1"')}${xf(0, 1, ' applyFont="1"')}${xf(0, 1, ' applyFont="1" quotePrefix="1"')}${xf(164, 0, ' applyNumberFormat="1"')}${xf(0, 2, ' applyFont="1"')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

function columnName(index: number): string {
  const letter = String.fromCharCode(65 + (index % 26));
  return index < 26
    ? letter
    : `${columnName(Math.floor(index / 26) - 1)}${letter}`;
}

/** Excel's longest cell. */
const MAX_CELL = 32_767;

function textCell(ref: string, value: string, header = false, link = false) {
  const text = value.slice(0, MAX_CELL);
  const formulaLike = /^[=+\-@\t\r]/.test(text);
  const style = header
    ? formulaLike
      ? STYLE.quotedHeader
      : STYLE.header
    : formulaLike
      ? STYLE.quoted
      : link
        ? STYLE.link
        : STYLE.text;
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(text)}</t></is></c>`;
}

/** More digits than a spreadsheet number keeps: better left as text. */
const tooPrecise = (text: string) =>
  text.split(/e/i)[0].replace(/\D/g, "").replace(/^0+/, "").length > 15;

function dataCell(
  ref: string,
  type: TableData["columns"][number]["type"],
  value: string,
  link: boolean
) {
  const text = value.trim();
  if (!text) return "";
  if (type === "number") {
    const number = tooPrecise(text) ? null : parseNumberText(text);
    if (number !== null) return `<c r="${ref}"><v>${number}</v></c>`;
  }
  if (type === "checkbox" && /^(yes|no)$/i.test(text)) {
    return `<c r="${ref}" t="b"><v>${/^yes$/i.test(text) ? 1 : 0}</v></c>`;
  }
  if (type === "date") {
    const date = parseDateText(text);
    // Serial days; before March 1900 the spreadsheet calendar is wrong.
    if (date && (date.year > 1900 || (date.year === 1900 && date.month > 2))) {
      const serial =
        (Date.UTC(date.year, date.month - 1, date.day) -
          Date.UTC(1899, 11, 30)) /
        86_400_000;
      return `<c r="${ref}" s="${STYLE.date}"><v>${serial}</v></c>`;
    }
  }
  return textCell(ref, value, false, link);
}

/** The longest address Excel accepts for a link. */
const MAX_LINK = 2_000;

export function tableToXlsx(table: TableData): Buffer {
  const { columns } = table;
  const rows: string[] = [];
  const links: { ref: string; url: string }[] = [];
  const widths = columns.map((column) =>
    table.header ? column.name.length : 0
  );
  const firstDataRow = table.header ? 2 : 1;

  if (table.header) {
    rows.push(
      `<row r="1">${columns
        .map((column, index) =>
          textCell(`${columnName(index)}1`, column.name, true)
        )
        .join("")}</row>`
    );
  }
  table.rows.forEach((values, rowIndex) => {
    const r = rowIndex + firstDataRow;
    const cells = values.map((value, index) => {
      const ref = `${columnName(index)}${r}`;
      const type = columns[index].type;
      for (const line of value.split("\n")) {
        widths[index] = Math.max(widths[index], line.length);
      }
      const address =
        table.links[rowIndex]?.[index] ??
        (type === "url" ? value.trim() : null);
      let url: string | null = null;
      if (address && /^(https?:|mailto:)/i.test(address)) {
        if (address.startsWith("mailto:") || isWebAddress(address)) {
          const href = new URL(address).href;
          if (href.length <= MAX_LINK) url = href;
        }
      }
      if (url) links.push({ ref, url });
      return dataCell(ref, type, value, Boolean(url));
    });
    rows.push(`<row r="${r}">${cells.join("")}</row>`);
  });

  // Dropdown choices live on a hidden sheet: a label may hold a comma or a
  // quote, which an inline list cannot.
  const options: string[] = [];
  const validations: string[] = [];
  const lastRow = Math.max(1_001, table.rows.length + firstDataRow + 100);
  columns.forEach((column, index) => {
    if (column.type !== "select" || !column.options.length) return;
    const start = options.length + 1;
    options.push(...column.options.map((option) => option.label));
    const letter = columnName(index);
    validations.push(
      `<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="${letter}${firstDataRow}:${letter}${lastRow}"><formula1>Options!$A$${start}:$A$${options.length}</formula1></dataValidation>`
    );
  });

  const pane = table.header
    ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/>'
    : "";
  const cols = widths
    .map((width, index) => {
      const size = Math.min(60, Math.max(10, width + 3));
      return `<col min="${index + 1}" max="${index + 1}" width="${size}" customWidth="1"/>`;
    })
    .join("");
  const sheet = `${XML}<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols ? `<cols>${cols}</cols>` : ""}<sheetData>${rows.join("")}</sheetData>${
    validations.length
      ? `<dataValidations count="${validations.length}">${validations.join("")}</dataValidations>`
      : ""
  }${
    links.length
      ? `<hyperlinks>${links
          .map(
            (link, index) => `<hyperlink ref="${link.ref}" r:id="l${index}"/>`
          )
          .join("")}</hyperlinks>`
      : ""
  }</worksheet>`;

  const sheets = ["Table", ...(options.length ? ["Options"] : [])];
  const relationship = (id: string, type: string, target: string) =>
    `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`;
  const relationships = (items: string[]) =>
    `${XML}<Relationships xmlns="${PACKAGE_REL}">${items.join("")}</Relationships>`;

  const files: [string, string][] = [
    [
      "[Content_Types].xml",
      `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/>${sheets
        .map(
          (_, index) =>
            `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="${TYPE}.worksheet+xml"/>`
        )
        .join("")}</Types>`,
    ],
    [
      "_rels/.rels",
      relationships([
        relationship("rId1", "officeDocument", "xl/workbook.xml"),
      ]),
    ],
    [
      "xl/workbook.xml",
      `${XML}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>${sheets
        .map(
          (name, index) =>
            `<sheet name="${name}" sheetId="${index + 1}"${name === "Options" ? ' state="hidden"' : ""} r:id="rId${index + 1}"/>`
        )
        .join("")}</sheets></workbook>`,
    ],
    [
      "xl/_rels/workbook.xml.rels",
      relationships([
        ...sheets.map((_, index) =>
          relationship(
            `rId${index + 1}`,
            "worksheet",
            `worksheets/sheet${index + 1}.xml`
          )
        ),
        relationship(`rId${sheets.length + 1}`, "styles", "styles.xml"),
      ]),
    ],
    ["xl/styles.xml", STYLES],
    ["xl/worksheets/sheet1.xml", sheet],
  ];
  if (options.length) {
    files.push([
      "xl/worksheets/sheet2.xml",
      `${XML}<worksheet xmlns="${MAIN}"><sheetData>${options
        .map(
          (label, index) =>
            `<row r="${index + 1}">${textCell(`A${index + 1}`, label)}</row>`
        )
        .join("")}</sheetData></worksheet>`,
    ]);
  }
  if (links.length) {
    files.push([
      "xl/worksheets/_rels/sheet1.xml.rels",
      relationships(
        links.map(
          (link, index) =>
            `<Relationship Id="l${index}" Type="${REL}/hyperlink" Target="${xml(link.url)}" TargetMode="External"/>`
        )
      ),
    ]);
  }
  return zip(files);
}
