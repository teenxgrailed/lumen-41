/** How a cell's plain text reads under each column type. Pure. */
import { format, newDateFromYMD } from "@/lib/date-utils";
import { safeUrl } from "@/lib/pages/safe-url";
import { CHECKBOX_OFF, CHECKBOX_ON } from "@/lib/pages/table-columns";

const CURRENCY = "(?:CHF|EUR|USD|GBP|€|\\$|£)";
const NUMBER = new RegExp(
  `^[+-]?\\s?${CURRENCY}?\\s?[+-]?(?:\\d{1,3}(?:[ ,'’\\u00a0]\\d{3})+|\\d+)(?:[.,]\\d+)?\\s?(?:%|${CURRENCY})?$`,
  "i"
);

export const isNumberText = (text: string) => NUMBER.test(text.trim());

/** True, false, or null when the text is not a checkbox value. */
export function checkboxValue(text: string): boolean | null {
  const value = text.trim().toLowerCase();
  if (value === CHECKBOX_ON.toLowerCase()) return true;
  if (value === "" || value === CHECKBOX_OFF.toLowerCase()) return false;
  return null;
}

/** The day a `YYYY-MM-DD` text names, or null when it is not a real day. */
export function parseCellDate(text: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim());
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const date = newDateFromYMD(year, month - 1, day);
  return date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
    ? date
    : null;
}

export const cellDateValue = (date: Date) => format(date, "yyyy-MM-dd");
export const cellDateLabel = (date: Date) => format(date, "d MMM yyyy");

/** The address a url cell opens: absolute http or https only. */
export function cellUrl(text: string): string | null {
  const url = safeUrl(text, { allowMailto: false, paths: [] });
  return url && /^https?:/i.test(url) ? url : null;
}
