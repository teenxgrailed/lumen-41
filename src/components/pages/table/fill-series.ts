/**
 * What the fill handle writes past the selected cells: a series when two or
 * more cells show one, otherwise the cells over again. Pure.
 */
import { newDate } from "@/lib/date-utils";

import { isoDay, plainNumber } from "./cell-convert";

/** `from` is a source cell to copy; `text` is the next value of a series. */
export type Filled = { from: number } | { text: string };

type Series = (step: number) => string | null;

/** The common step, or null when the values are not evenly spaced. */
function evenStep(values: number[]): number | null {
  const step = values[1] - values[0];
  const even = values.every(
    (value, i) => !i || Math.abs(value - values[i - 1] - step) < 1e-9
  );
  return even ? step : null;
}

/** A number as people write one: thousands grouped or not, any decimals. */
const NUMBER_TEXT =
  /^-?(\d{1,3}(['’ \u00a0\u202f]\d{3})+|\d+)([.,]\d+)?$|^-?\d{1,3}(,\d{3})+(\.\d+)?$|^-?\d{1,3}(\.\d{3})+,\d+$/;
/** "29.12": as likely a day and month as a decimal. */
const DAY_MONTH = /^(0?[1-9]|[12]\d|3[01])\.(0[1-9]|1[0-2])$/;
/** Past this many digits arithmetic changes them. */
const MAX_DIGITS = 15;

function numberSeries(texts: string[]): Series | null {
  if (texts.every((text) => DAY_MONTH.test(text))) return null;
  const plain = texts.map((text) =>
    NUMBER_TEXT.test(text) ? plainNumber(text) : null
  );
  if (
    plain.some(
      (value) => value === null || value.replace(/\D/g, "").length > MAX_DIGITS
    )
  ) {
    return null;
  }
  const values = plain.map(Number);
  const step = evenStep(values);
  if (step === null) return null;
  const decimals = Math.min(
    12,
    Math.max(...plain.map((value) => value!.split(".")[1]?.length ?? 0))
  );
  const comma = texts.some((text) => /\d,\d{1,2}$/.test(text));
  const group = /\d(['’ \u00a0\u202f])\d{3}/.exec(texts.join("|"))?.[1];
  // "007", "008": the zeros in front are part of the value.
  const width = texts.some((text) => /^-?0\d/.test(text))
    ? plain[plain.length - 1]!.split(".")[0].replace("-", "").length
    : 0;
  return (n) => {
    const next = values[values.length - 1] + step * n;
    if (!Number.isSafeInteger(Math.round(next * 10 ** decimals))) return null;
    const [digits, fraction] = Math.abs(next).toFixed(decimals).split(".");
    let whole = digits.padStart(width, "0");
    if (group) whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, group);
    const sign = next < 0 && Number(next.toFixed(decimals)) !== 0 ? "-" : "";
    const tail = fraction ? `${comma ? "," : "."}${fraction}` : "";
    return `${sign}${whole}${tail}`;
  };
}

function dateSeries(texts: string[]): Series | null {
  const dotted = texts.every((text) => /^\d{1,2}\.\d{1,2}\.\d{4}$/.test(text));
  const iso = texts.every((text) => /^\d{4}-\d{2}-\d{2}$/.test(text));
  if (!dotted && !iso) return null;
  const parts = texts.map((text) => {
    const split = text.split(dotted ? "." : "-").map(Number);
    return dotted ? split.reverse() : split;
  });
  if (parts.some(([y, m, d]) => !isoDay(y, m, d))) return null;
  const last = parts[parts.length - 1];
  const write = (year: number, m: number, day: number) => {
    const out = isoDay(year, m, day);
    if (!out || !dotted) return out;
    const [y, mm, dd] = out.split("-");
    return `${dd}.${mm}.${y}`;
  };
  // Same day of the month, months apart: monthly, quarterly, yearly.
  const months = evenStep(parts.map(([y, m]) => y * 12 + m - 1));
  if (months && parts.every(([, , day]) => day === last[2])) {
    return (n) => {
      const at = last[0] * 12 + last[1] - 1 + months * n;
      const year = Math.floor(at / 12);
      const m = (at % 12) + 1;
      const days = newDate(Date.UTC(year, m, 0)).getUTCDate();
      return write(year, m, Math.min(last[2], days));
    };
  }
  // The last day of each month: 31 January, 28 February, 31 March.
  const lastDay = (year: number, m: number) =>
    newDate(Date.UTC(year, m, 0)).getUTCDate();
  if (months && parts.every(([y, m, d]) => d === lastDay(y, m))) {
    return (n) => {
      const at = last[0] * 12 + last[1] - 1 + months * n;
      const year = Math.floor(at / 12);
      return write(year, (at % 12) + 1, lastDay(year, (at % 12) + 1));
    };
  }
  const days = evenStep(
    parts.map(([y, m, d]) => Date.UTC(y, m - 1, d) / 86_400_000)
  );
  if (days === null) return null;
  return (n) => {
    const date = newDate(Date.UTC(last[0], last[1] - 1, last[2] + days * n));
    return write(
      date.getUTCFullYear(),
      date.getUTCMonth() + 1,
      date.getUTCDate()
    );
  };
}

/**
 * A whole date with hyphens, or a year and month after words: its last part is
 * no counter. "INV-2026-001" and "A1-001" are not dates.
 */
const DATE_IN =
  /(19|20)\d\d-\d{1,2}-\d{1,2}(?!\d)|(^|\D)\d{1,2}-\d{1,2}-(19|20)?\d\d(?!\d)|(^|\s)(19|20)\d\d-(0[1-9]|1[0-2])$/;

/** "Batch 1", "Batch 2": the same words around a counting number. */
function labelSeries(texts: string[]): Series | null {
  const parts = texts.map((text) => /^(.*?\D)(\d{1,12})(\D*)$/.exec(text));
  if (parts.some((part) => !part)) return null;
  const [, before, digits, after] = parts[parts.length - 1]!;
  if (parts.some((part) => part![1] !== before || part![3] !== after)) {
    return null;
  }
  // The end of a decimal, a time or a date ("CHF 9.95", "09:30", "12-29"), or
  // of a number grouped by spaces ("CHF 1 999"): counting on would break it.
  if (
    /\d[.,:/'’h]$|\d\.\s$/i.test(before) ||
    (digits.length === 3 && /\d[ \u00a0\u202f]$/.test(before)) ||
    (/\d-$/.test(before) && !/\p{L}/u.test(before)) ||
    texts.some((text) => DATE_IN.test(text))
  ) {
    return null;
  }
  const step = evenStep(parts.map((part) => Number(part![2])));
  if (step === null) return null;
  const width = digits.startsWith("0") ? digits.length : 0;
  return (n) => {
    const value = Number(digits) + step * n;
    return value < 0
      ? null
      : `${before}${String(value).padStart(width, "0")}${after}`;
  };
}

/**
 * The next `count` cells after `texts`, going away from them. For a fill up or
 * left, pass the source cells nearest the edge last (reversed); `from` then
 * indexes the reversed list.
 */
export function fillLine(texts: readonly string[], count: number): Filled[] {
  const trimmed = texts.map((text) => text.trim());
  const series =
    trimmed.length > 1
      ? (dateSeries(trimmed) ?? numberSeries(trimmed) ?? labelSeries(trimmed))
      : null;
  return Array.from({ length: count }, (_, i) => {
    const next = series?.(i + 1);
    return next === null || next === undefined
      ? { from: i % texts.length }
      : { text: next };
  });
}
