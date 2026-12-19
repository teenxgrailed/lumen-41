import { z } from "zod";

import { SHOW_AGENT_HUB_TASKS_PREF } from "@/lib/agent-hub-task";
import { newDate } from "@/lib/date-utils";
import { whatsNewFieldsSchema } from "@/lib/whats-new/features";

import { appIconPrefsError } from "./app-icon";
import { parseCityPlace } from "./city";
import { HOME_BLOCKS_PREF, homeBlocksError } from "./home-blocks";
import { PREFS_FORBIDDEN_KEYS } from "./prefs-limits";
import { TASK_VIEW_PREF, taskViewError } from "./task-view";

/**
 * Zod schemas for the fields the design v3 port added (migrations
 * 20261009100000…120000, docs/port/01-data-map.md). Existing routes keep their
 * own hand validation for the old fields and run these over the body, so a
 * new field is either valid or the request is a 400 — never passed through
 * to Prisma unchecked.
 *
 * Every field is optional: absent means "leave it alone"; `null` clears it.
 */

const shortText = (max: number) => z.string().trim().max(max);
const nullableShort = (max: number) => shortText(max).nullable();

/** A JSON object of bounded size (style maps, preferences, sync options). */
export const jsonObjectSchema = z
  .record(z.string(), z.unknown())
  .refine((value) => JSON.stringify(value).length <= 32_000, {
    message: "Object too large",
  });

const isoDateTime = z
  .string()
  .refine((value) => !Number.isNaN(newDate(value).getTime()), {
    message: "Invalid date",
  })
  .transform((value) => newDate(value));

export const ORIGIN_KINDS = ["mail", "doc", "chat"] as const;
export type OriginKind = (typeof ORIGIN_KINDS)[number];

export const taskV3FieldsSchema = z.object({
  trashedAt: isoDateTime.nullable().optional(),
  originKind: z.enum(ORIGIN_KINDS).nullable().optional(),
  originId: nullableShort(200).optional(),
  /** The page the task came from: shorthand for originKind "doc" + originId. */
  originPageId: nullableShort(200).optional(),
  originQuote: nullableShort(2000).optional(),
  splitAllowed: z.boolean().optional(),
  /** "Do for the full time": true/false is a choice, null = auto. */
  fullTime: z.boolean().nullable().optional(),
  /** Step 1 (the entry) ticked or not: stored as `entryDoneAt`. */
  entryDone: z.boolean().optional(),
});

/**
 * A body's `entryDone` as the `entryDoneAt` column Prisma stores, removing the
 * key (it is not a column): true stamps now, false clears it.
 */
export function expandEntryDone<T extends Record<string, unknown>>(
  data: T
): Omit<T, "entryDone"> & { entryDoneAt?: Date | null } {
  const { entryDone, ...rest } = data as T & { entryDone?: boolean };
  if (entryDone === undefined) return rest;
  return { ...rest, entryDoneAt: entryDone ? newDate() : null };
}

export const projectV3FieldsSchema = z.object({
  ground: nullableShort(64).optional(),
  position: z.number().finite().optional(),
  /** Which of the six folder looks (1..6); null is Auto. */
  folderStyle: z.number().int().min(1).max(6).nullable().optional(),
  /** Move to Trash (true) or restore from it (false). */
  trashed: z.boolean().optional(),
});

export const pageV3FieldsSchema = z.object({
  style: jsonObjectSchema.nullable().optional(),
  projectId: z.string().min(1).max(64).nullable().optional(),
});

/** Mail stays read-only at the provider: these only change Needt's copy. */
export const mailV3FieldsSchema = z.object({
  trashed: z.boolean().optional(),
  needsReply: z.boolean().nullable().optional(),
});

export const moodboardV3FieldsSchema = z.object({
  projectId: z.string().min(1).max(64).nullable().optional(),
  linkShare: z.boolean().optional(),
  pinterestBoardId: nullableShort(200).optional(),
  trashed: z.boolean().optional(),
});

export const userSettingsV3FieldsSchema = z.object({
  timeFormat: z.enum(["12h", "24h"]).optional(),
  // Always easy start (typed columns the worker reads): "auto" changes tasks
  // itself and can be undone, "suggest" only proposes, "off" does nothing.
  easyStartMode: z.enum(["auto", "suggest", "off"]).optional(),
  // Projects whose tasks no easy start rule ever touches.
  easyStartExcludedProjectIds: z
    .array(z.string().min(1).max(64))
    .max(200)
    .optional(),
  // Idea cards (typed column the worker reads): off means no card is offered
  // and no task is moved to Ideas; stored ideas stay.
  ideaCardsEnabled: z.boolean().optional(),
  // The occasional feedback prompt: on or off (src/services/feedback).
  feedbackPrompts: z.boolean().optional(),
  // What's new v2: how each kind of news arrives, how often, and the reminder
  // about skipped features (typed columns the popup service reads).
  ...whatsNewFieldsSchema,
  // `prefs.taskView` is the one task-list view setting (task-view.ts); when
  // present it must be a valid one, so a bad write is a 400, not a stored typo
  // A patch: the server merges it into the stored map, and a key sent as
  // null is removed, so null is never checked as a value.
  prefs: jsonObjectSchema
    .superRefine((patch, ctx) => {
      // never a key that could reach an object's prototype
      for (const key of Object.keys(patch))
        if (PREFS_FORBIDDEN_KEYS.includes(key))
          ctx.addIssue({ code: "custom", message: `Invalid key: ${key}` });
      const value = Object.fromEntries(
        Object.entries(patch).filter(([, v]) => v !== null)
      );
      // a picked city is a place with real coordinates, or absent
      if (value.cityPlace != null && !parseCityPlace(value.cityPlace))
        ctx.addIssue({ code: "custom", message: "Invalid city" });
      // the app icon is one of the thirteen; the one-time popup flag a boolean
      const iconError = appIconPrefsError(value);
      if (iconError) ctx.addIssue({ code: "custom", message: iconError });
      // "Show Agent Hub tasks and questions": a boolean, off when absent
      if (
        SHOW_AGENT_HUB_TASKS_PREF in value &&
        typeof value[SHOW_AGENT_HUB_TASKS_PREF] !== "boolean"
      )
        ctx.addIssue({
          code: "custom",
          message: `${SHOW_AGENT_HUB_TASKS_PREF} must be true or false`,
        });
      if (HOME_BLOCKS_PREF in value) {
        const blocks = homeBlocksError(value[HOME_BLOCKS_PREF]);
        if (blocks) ctx.addIssue({ code: "custom", message: blocks });
      }
      if (!(TASK_VIEW_PREF in value)) return;
      const message = taskViewError(value[TASK_VIEW_PREF]);
      if (message) ctx.addIssue({ code: "custom", message });
    })
    .optional(),
});

export const notificationSettingsV3FieldsSchema = z.object({
  dailyPlan: z.boolean().optional(),
  dailyPlanTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
  mailPlan: z.boolean().optional(),
  nudges: z.boolean().optional(),
  weeklyReview: z.boolean().optional(),
  focusEnded: z.boolean().optional(),
  reminders: z.boolean().optional(),
  mentions: z.boolean().optional(),
  system: z.boolean().optional(),
  channelInApp: z.boolean().optional(),
  channelPush: z.boolean().optional(),
  channelMac: z.boolean().optional(),
  quietHours: z.boolean().optional(),
  quietStart: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
  quietEnd: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
  digest: z.boolean().optional(),
  digestTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
  // Habit presence (behind habits_quit).
  habitReminders: z.boolean().optional(),
  habitCheckin: z.boolean().optional(),
  habitCheckinTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
  habitMilestones: z.boolean().optional(),
  habitReengage: z.boolean().optional(),
});

type Parsed<S extends z.ZodTypeAny> =
  | { ok: true; data: z.output<S> }
  | { ok: false; error: string };

/**
 * Parse only the keys a schema knows, from any request body. Unknown keys
 * are ignored (the route's own validation owns them); keys that are present
 * but `undefined` are dropped from the result.
 */
export function parseV3Fields<S extends z.ZodObject>(
  schema: S,
  body: unknown
): Parsed<S> {
  const source =
    body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const picked: Record<string, unknown> = {};
  for (const key of Object.keys(schema.shape)) {
    if (key in source && source[key] !== undefined) picked[key] = source[key];
  }
  const result = schema.safeParse(picked);
  if (!result.success) {
    const issue = result.error.issues[0];
    return {
      ok: false,
      error: `Invalid ${issue?.path.join(".") || "field"}: ${issue?.message ?? "invalid"}`,
    };
  }
  const data = Object.fromEntries(
    Object.entries(result.data as Record<string, unknown>).filter(
      ([, value]) => value !== undefined
    )
  );
  return { ok: true, data: data as z.output<S> };
}

/** `{ trashed: boolean }` → the `trashedAt` column value, or undefined. */
export function trashedAtFrom(trashed: boolean | undefined) {
  if (trashed === undefined) return undefined;
  return trashed ? newDate() : null;
}
