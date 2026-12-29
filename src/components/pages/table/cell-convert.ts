/**
 * A value arriving from elsewhere (a paste, a fill) as the text a cell of a
 * given column type holds. What does not fit is kept as it came. Pure.
 */
import type { Fragment } from "@tiptap/pm/model";

import { newDate } from "@/lib/date-utils";
import type { TableColumnType } from "@/lib/pages/table-columns";
import { CHECKBOX_OFF, CHECKBOX_ON } from "@/lib/pages/table-columns";
import { isWebAddress } from "@/lib/pages/table-data";

export interface SourceCell {
  /** What the cell showed; "\n" is a line break. */
  text: string;
  /** The value behind it, where the source says. */
  raw?: number | boolean;
  /** Shown only as "####": the text is the value behind it. */
  hidden?: boolean;
  link?: string | null;
  /** The cell's own content, when it was copied from a page. */
  content?: Fragment;
  /** The column type it was filled from: a copy into the same is verbatim. */
  type?: TableColumnType;
}

/**
 * A bare number as people and spreadsheets write one: an optional sign, digits
 * ungrouped or grouped in threes by one mark, and any decimals. Dates, times,
 * percents, currencies and brackets are not.
 */
const NUMBER_SHOWN =
  /^[+-]?(\d+([.,]\d+)?|\d{1,3}([ '’\u00a0\u202f])\d{3}(\3\d{3})*([.,]\d+)?|\d{1,3}(,\d{3})+(\.\d+)?|\d{1,3}(\.\d{3})+(,\d+)?)$/;

/**
 * A plain number without its thousands marks, with a dot for decimals and the
 * decimals as written ("1'234.50" is "1234.50", "1,5" is "1.5"). Null for
 * anything else: it stays as it is.
 */
export function plainNumber(input: string): string | null {
  const shown = input.trim();
  if (!NUMBER_SHOWN.test(shown)) return null;
  let text = shown.replace(/[\s'’\u00a0\u202f]/g, "").replace(/^\+/, "");
  const comma = text.lastIndexOf(",");
  const dot = text.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) {
    text =
      comma > dot
        ? text.replace(/\./g, "").replace(",", ".")
        : text.replace(/,/g, "");
  } else if (comma >= 0) {
    text = /^-?[1-9]\d{0,2}(,\d{3})+$/.test(text)
      ? text.replace(/,/g, "")
      : text.replace(",", ".");
  }
  return PLAIN.test(text) ? text : null;
}

const PLAIN = /^-?\d+(\.\d+)?$/;

/** Every number the shown words could mean, the separators read each way. */
function readings(text: string): string[] {
  const compact = text.replace(/[\s'’\u00a0\u202f]/g, "").replace(/^\+/, "");
  return [
    compact.replace(/,/g, ""),
    compact.replace(/\./g, "").replace(",", "."),
    compact.replace(",", "."),
    compact.replace(/[.,]/g, ""),
  ].filter((reading) => PLAIN.test(reading));
}

/** "1.23E+05" is how a spreadsheet shows a long number in a narrow cell. */
const SCIENTIFIC = /^[+-]?\d+([.,]\d+)?E\+\d+$/i;

/** Every digit of a spreadsheet's value, without float noise. */
export const rawText = (raw: number) =>
  String(Number.isSafeInteger(raw) ? raw : Number(raw.toPrecision(15)));

/** Whether `shown` is `raw` rounded to the places it shows. */
function rounds(shown: string, raw: number) {
  const [mantissa, power = "0"] = shown.split(/e/i);
  const places = (mantissa.split(".")[1]?.length ?? 0) - Number(power);
  return Math.abs(Number(shown) - raw) <= 0.500001 * 10 ** -places;
}

/**
 * A spreadsheet's number cell. The value behind it counts only when the shown
 * words are a bare or scientific number that agrees with it: equal, or rounded,
 * whole or in thousands or millions. Then the value decides the size and the
 * words the decimals. Anything else shown (a date, a time, "12%", "CHF 5",
 * "(5.00)") stays as it is.
 */
function numberFromRaw(text: string, raw: number): string {
  const shown = text.trim();
  const scientific = SCIENTIFIC.test(shown);
  if (!scientific && !NUMBER_SHOWN.test(shown)) return text;
  const meant = scientific ? [shown.replace(",", ".")] : readings(shown);
  if (!scientific) {
    const same = meant.find((reading) => Number(reading) === raw);
    if (same !== undefined) return same;
  }
  const units = scientific ? [1] : [1, 1e3, 1e6];
  const agrees = meant.some((reading) =>
    units.some((unit) => rounds(reading, raw / unit))
  );
  const exact = rawText(raw);
  return agrees && PLAIN.test(exact) ? exact : text;
}

const YES = new Set(["true", "yes", "1", "x", "✓", "✔", "wahr", "ja", "vrai"]);
const NO = new Set(["false", "no", "0", "✗", "falsch", "nein", "faux"]);

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  mär: 3,
  mrz: 3,
  apr: 4,
  may: 5,
  mai: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  okt: 10,
  nov: 11,
  dec: 12,
  dez: 12,
};

const month = (name: string) => MONTHS[name.toLowerCase().slice(0, 3)];

/** Excel reads 00 to 29 as this century. */
const fullYear = (year: string) =>
  year.length === 4
    ? Number(year)
    : Number(year) + (Number(year) < 30 ? 2000 : 1900);

const pad = (value: number) => String(value).padStart(2, "0");

/** YYYY-MM-DD for a real day, else null. */
export function isoDay(year: number, m: number, day: number): string | null {
  const probe = newDate(Date.UTC(year, m - 1, day));
  return year >= 1000 &&
    year <= 9999 &&
    probe.getUTCMonth() === m - 1 &&
    probe.getUTCDate() === day
    ? `${year}-${pad(m)}-${pad(day)}`
    : null;
}

/** An Excel or Sheets serial day, counted from 30 December 1899. */
function serialDay(serial: number): string | null {
  if (!(serial >= 61 && serial < 2_958_466)) return null;
  const date = newDate(Date.UTC(1899, 11, 30 + Math.floor(serial)));
  return isoDay(
    date.getUTCFullYear(),
    date.getUTCMonth() + 1,
    date.getUTCDate()
  );
}

/**
 * The day a written date names: ISO, DD.MM.YYYY, slashes when only one order
 * is possible, and the forms with a month name. A spreadsheet's serial number
 * settles what the words leave open. Null when unsure: nothing is guessed.
 */
export function readDate(input: string, serial?: number): string | null {
  const text = input
    .trim()
    .replace(/\s+\d{1,2}:\d{2}(:\d{2})?(\s?[AP]M)?$/i, "");
  let match = /^(\d{4})([-./])(\d{1,2})\2(\d{1,2})$/.exec(text);
  if (match)
    return isoDay(Number(match[1]), Number(match[3]), Number(match[4]));
  match = /^(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{2}|\d{4})$/.exec(text);
  if (match) {
    return isoDay(fullYear(match[3]), Number(match[2]), Number(match[1]));
  }
  match = /^(\d{1,2})([/-])(\d{1,2})\2(\d{2}|\d{4})$/.exec(text);
  if (match) {
    const [a, b, year] = [
      Number(match[1]),
      Number(match[3]),
      fullYear(match[4]),
    ];
    if (a > 12) return isoDay(year, b, a);
    if (b > 12 || a === b) return isoDay(year, a, b);
    return serial === undefined ? null : serialDay(serial);
  }
  match = /^(\d{1,2})(?:\.\s?|[ -])(\p{L}{3,})\.?[ -](\d{2}|\d{4})$/u.exec(
    text
  );
  if (match && month(match[2])) {
    return isoDay(fullYear(match[3]), month(match[2]), Number(match[1]));
  }
  match = /^(?:\p{L}+, )?(\p{L}{3,})\.? (\d{1,2}), (\d{4})$/u.exec(text);
  if (match && month(match[1])) {
    return isoDay(Number(match[3]), month(match[1]), Number(match[2]));
  }
  // "29-Dec", "Dec-26", "29.12", "12/2026": the rest is in the number behind.
  const partial =
    /^\d{1,2}[./-]\d{1,2}\.?$|^\d{1,2}[/-]\d{4}$/.test(text) ||
    (/\d/.test(text) && text.split(/[^\p{L}]+/u).some((word) => month(word)));
  return serial !== undefined && partial ? serialDay(serial) : null;
}

function convertDate(text: string, serial?: number): string | null {
  const written = readDate(text);
  if (written && /\d{4}/.test(text)) return written;
  if (serial === undefined) return written;
  // A two digit year, or day and month either way round: the number knows.
  return written ? (serialDay(serial) ?? written) : readDate(text, serial);
}

export function convertCell(source: SourceCell, type: TableColumnType): string {
  const { text, raw } = source;
  const trimmed = text.trim();
  const number = typeof raw === "number" ? raw : undefined;
  // A long number shown shortened in a narrow cell: all of its digits.
  if (
    number !== undefined &&
    SCIENTIFIC.test(trimmed) &&
    (type === "text" || type === "select")
  ) {
    return numberFromRaw(text, number);
  }
  if (type === "text" || type === "select") return text;
  if (type === "number") {
    if (number !== undefined) return numberFromRaw(text, number);
    return plainNumber(trimmed) ?? text;
  }
  if (type === "checkbox") {
    if (typeof raw === "boolean") return raw ? CHECKBOX_ON : CHECKBOX_OFF;
    const word = trimmed.toLowerCase();
    if (YES.has(word)) return CHECKBOX_ON;
    return NO.has(word) ? CHECKBOX_OFF : text;
  }
  if (type === "date") {
    const day =
      source.hidden && number !== undefined
        ? serialDay(number)
        : convertDate(trimmed, number);
    return day ?? text;
  }
  if (isWebAddress(trimmed)) return trimmed;
  return source.link && isWebAddress(source.link) ? source.link : text;
}
