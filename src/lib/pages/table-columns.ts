/**
 * Column types for a table inside a page. The table stays an ordinary Tiptap
 * table: a cell always holds its value as plain text, and the type lives in the
 * attributes of the first row's cells. So Markdown export, search, previews and
 * a client that does not know about types still show the right words.
 */
import { MARK_COLORS } from "@/components/pages/marks";

export const TABLE_COLUMN_TYPES = [
  "text",
  "number",
  "select",
  "checkbox",
  "date",
  "url",
] as const;

export type TableColumnType = (typeof TABLE_COLUMN_TYPES)[number];

/** A coloured label a `select` cell can hold. `color` is a page palette id. */
export interface TableColumnOption {
  label: string;
  color: string;
}

export interface TableColumnSpec {
  type: TableColumnType;
  /** `select` only. */
  options: TableColumnOption[];
}

/** Cell attribute names, on `tableHeader` and `tableCell` alike. */
export const COLUMN_TYPE_ATTR = "colType";
export const COLUMN_OPTIONS_ATTR = "colOptions";

export const TABLE_MAX_OPTIONS = 50;
export const TABLE_MAX_OPTION_LENGTH = 120;

/** What a ticked and an unticked checkbox cell hold as text. */
export const CHECKBOX_ON = "Yes";
export const CHECKBOX_OFF = "No";

const COLOR_IDS: ReadonlySet<string> = new Set(MARK_COLORS.map((c) => c.id));

/** The colour a new label gets when none is given: the palette, in turn. */
export function optionColor(index: number): string {
  return MARK_COLORS[index % MARK_COLORS.length].id;
}

/** Reads a type back from stored JSON or HTML; anything unknown is text. */
export function parseColumnType(value: unknown): TableColumnType {
  return (TABLE_COLUMN_TYPES as readonly unknown[]).includes(value)
    ? (value as TableColumnType)
    : "text";
}

/** Reads options back from stored JSON, dropping malformed and repeated ones. */
export function parseColumnOptions(value: unknown): TableColumnOption[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const options: TableColumnOption[] = [];
  for (const raw of value) {
    const label =
      typeof raw === "string"
        ? raw
        : raw && typeof raw === "object" && "label" in raw
          ? raw.label
          : null;
    if (typeof label !== "string") continue;
    const text = label.trim().slice(0, TABLE_MAX_OPTION_LENGTH);
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    const color =
      raw && typeof raw === "object" && "color" in raw ? raw.color : null;
    options.push({
      label: text,
      color:
        typeof color === "string" && COLOR_IDS.has(color)
          ? color
          : optionColor(options.length),
    });
    if (options.length === TABLE_MAX_OPTIONS) break;
  }
  return options;
}

/** The column spec held by a first-row cell's attributes. */
export function columnSpec(
  attrs: Record<string, unknown> | null | undefined
): TableColumnSpec {
  const type = parseColumnType(attrs?.[COLUMN_TYPE_ATTR]);
  return {
    type,
    options:
      type === "select" ? parseColumnOptions(attrs?.[COLUMN_OPTIONS_ATTR]) : [],
  };
}

/** The option a select cell's text names, whatever its letter case. */
export function matchOption(
  spec: TableColumnSpec,
  text: string
): TableColumnOption | null {
  const key = text.trim().toLowerCase();
  if (!key) return null;
  return spec.options.find((o) => o.label.toLowerCase() === key) ?? null;
}
