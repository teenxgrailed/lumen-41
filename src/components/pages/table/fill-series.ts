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

function numberSeries(texts: string[]): Series | null {
  const plain = texts.map((text) =>
    /^-?[\d'’ .,]+$/.test(text) ? plainNumber(text) : null
  );
  if (plain.some((value) => value === null)) return null;
  const values = plain.map(Number);
  const step = evenStep(values);
  if (step === null) return null;
  const decimals = Math.min(
    12,
    Math.max(...plain.map((value) => value!.split(".")[1]?.length ?? 0))
  );
  const comma = texts.some((text) => /\d,\d{1,2}$/.test(text));
  const grouped = texts.some((text) => /\d['’]\d{3}/.test(text));
  return (n) => {
    const [digits, fraction] = (values[values.length - 1] + step * n)
      .toFixed(decimals)
      .split(".");
    const whole = grouped
      ? digits.replace(/\B(?=(\d{3})+(?!\d))/g, "'")
      : digits;
    return fraction ? `${whole}${comma ? "," : "."}${fraction}` : whole;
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

/** "Batch 1", "Batch 2": the same words around a counting number. */
function labelSeries(texts: string[]): Series | null {
  const parts = texts.map((text) => /^(.*?\D)(\d{1,12})(\D*)$/.exec(text));
  if (parts.some((part) => !part)) return null;
  const [, before, digits, after] = parts[parts.length - 1]!;
  if (parts.some((part) => part![1] !== before || part![3] !== after)) {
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
