import { z } from "zod";

import {
  DAY_FOCUS_MAX_PROJECTS,
  DAY_FOCUS_MAX_RANGE_DAYS,
  PROPOSAL_NOTE_MAX,
  isoWeekday,
} from "@/lib/needt3/day-focus";

/**
 * Pure rules of day focus (openspec add-day-focus-project). No database, no
 * clock: everything takes its inputs, so each rule is tested on its own.
 */

export type DayFocusErrorCode =
  | "invalid_date"
  | "invalid_input"
  | "not_found"
  | "disabled"
  | "too_many"
  | "range_too_large"
  | "agent_proposes_only"
  | "already_planned"
  | "day_full";

/** A refusal the HTTP and MCP layers turn into a status and a body. */
export class DayFocusError extends Error {
  constructor(
    readonly code: DayFocusErrorCode,
    readonly status: number,
    message: string,
    readonly details: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = "DayFocusError";
  }
}

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

export const focusDateSchema = z
  .string()
  .regex(DATE_KEY, "date must be YYYY-MM-DD");

/** `YYYY-MM-DD` to the `@db.Date` value (UTC midnight), or null if invalid. */
export function dateFromKey(key: string): Date | null {
  if (!DATE_KEY.test(key)) return null;
  const parsed = new Date(`${key}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== key
    ? null
    : parsed;
}

export function requireDateKey(key: string): Date {
  const date = dateFromKey(key);
  if (!date) {
    throw new DayFocusError("invalid_date", 400, "date must be YYYY-MM-DD");
  }
  return date;
}

export const keyFromDate = (date: Date): string =>
  date.toISOString().slice(0, 10);

export function addDaysToKey(key: string, days: number): string {
  const date = requireDateKey(key);
  date.setUTCDate(date.getUTCDate() + days);
  return keyFromDate(date);
}

/** Every date key from `from` to `to`, inclusive. */
export function dateRange(from: string, to: string): string[] {
  const start = requireDateKey(from);
  const end = requireDateKey(to);
  const days = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
  if (days < 1) {
    throw new DayFocusError("invalid_input", 400, "to must not be before from");
  }
  if (days > DAY_FOCUS_MAX_RANGE_DAYS) {
    throw new DayFocusError(
      "range_too_large",
      400,
      `A read covers at most ${DAY_FOCUS_MAX_RANGE_DAYS} days`
    );
  }
  return Array.from({ length: days }, (_, i) => addDaysToKey(from, i));
}

/* ---------- input ---------- */

const projectIds = z
  .array(z.string().min(1))
  .max(
    DAY_FOCUS_MAX_PROJECTS,
    `At most ${DAY_FOCUS_MAX_PROJECTS} projects per day`
  )
  .refine((ids) => new Set(ids).size === ids.length, "Projects must differ");

export const focusSetSchema = z
  .object({
    date: focusDateSchema,
    kind: z.enum(["planned", "worked"]),
    projectIds,
  })
  .strict();
export type FocusSetInput = z.infer<typeof focusSetSchema>;

export const rotationSchema = z
  .object({
    rules: z
      .record(z.string(), projectIds)
      .refine(
        (rules) => Object.keys(rules).every((k) => /^[1-7]$/.test(k)),
        "weekdays are 1 (Monday) to 7 (Sunday)"
      ),
  })
  .strict();
export type RotationInput = z.infer<typeof rotationSchema>;

export const proposalSchema = z
  .object({
    date: focusDateSchema,
    projectId: z.string().min(1),
    note: z.string().trim().max(PROPOSAL_NOTE_MAX).optional(),
  })
  .strict();
export type ProposalInput = z.infer<typeof proposalSchema>;

/* ---------- resolve ---------- */

export interface FocusRow {
  id: string;
  date: string;
  kind: string;
  projectId: string;
  position: number;
  note: string | null;
  proposedBy: string | null;
}

export interface RuleRow {
  weekday: number;
  projectId: string;
  position: number;
}

export interface ResolvedDay {
  date: string;
  planned: { projectId: string; source: "manual" | "rotation" }[];
  worked: string[];
  proposed: {
    id: string;
    projectId: string;
    note: string | null;
    by: string | null;
  }[];
}

const byPosition = <T extends { position: number }>(a: T, b: T) =>
  a.position - b.position;

/**
 * The effective focus of each date. `planned` is the stored rows of the date,
 * else the rotation of its weekday (source `rotation`), else none. `worked`
 * never comes from the rotation. `unavailable` project ids (archived, lost)
 * are dropped from every list, so a day whose only project is archived reads
 * empty (and does not fall back to the rotation: the rows still exist).
 */
export function resolveDayFocus(input: {
  dates: string[];
  rows: FocusRow[];
  rules: RuleRow[];
  unavailable?: ReadonlySet<string>;
}): ResolvedDay[] {
  const gone = input.unavailable ?? new Set<string>();
  return input.dates.map((date) => {
    const mine = input.rows.filter((row) => row.date === date);
    const stored = mine
      .filter((row) => row.kind === "planned")
      .sort(byPosition);
    const planned = stored.length
      ? stored.map((row) => ({
          projectId: row.projectId,
          source: "manual" as const,
        }))
      : input.rules
          .filter((rule) => rule.weekday === isoWeekday(date))
          .sort(byPosition)
          .map((rule) => ({
            projectId: rule.projectId,
            source: "rotation" as const,
          }));
    return {
      date,
      planned: planned.filter((p) => !gone.has(p.projectId)),
      worked: mine
        .filter((row) => row.kind === "worked")
        .sort(byPosition)
        .map((row) => row.projectId)
        .filter((id) => !gone.has(id)),
      proposed: mine
        .filter((row) => row.kind === "proposed")
        .filter((row) => !gone.has(row.projectId))
        .map((row) => ({
          id: row.id,
          projectId: row.projectId,
          note: row.note,
          by: row.proposedBy,
        })),
    };
  });
}

/**
 * The planned project ids per date for the scheduler: stored rows else
 * rotation, in position order. `worked` and `proposed` never appear.
 */
export function plannedFocusMap(input: {
  dates: string[];
  rows: FocusRow[];
  rules: RuleRow[];
  unavailable?: ReadonlySet<string>;
}): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const day of resolveDayFocus(input)) {
    if (day.planned.length) {
      map.set(
        day.date,
        day.planned.map((p) => p.projectId)
      );
    }
  }
  return map;
}
