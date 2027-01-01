import { NextRequest, NextResponse } from "next/server";

import { z } from "zod";

import { type ApiTask, type V3Task, taskFromApi } from "@/lib/needt3/map";
import { HABIT_TASK_SOURCE } from "@/lib/plan-limits";

import {
  isStampedByWorker,
  offlineRevisionConflict,
  revisionConflictResponse,
} from "./offline-mutation";

/** What the person saw when they made the change (`seenBefore`). */
const seenSchema = z.object({
  zone: z.string(),
  fields: z.record(z.string(), z.unknown()),
  still: z.record(z.string(), z.unknown()).default({}),
});

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const comparable = (task: V3Task, key: string) =>
  key === "labels"
    ? task.labels.map((label) => label.id).sort()
    : task[key as keyof V3Task];

/** A place the planner gave, or the lists' flag it keeps for a habit's day. */
const isPlanners = (task: V3Task, key: string, source: string | null) =>
  ((key === "scheduledStart" || key === "scheduledEnd") && !task.isFixed) ||
  (key === "noSlot" && source === HABIT_TASK_SOURCE);

/**
 * Whether a change to a task made on a device clashes with what somebody, or
 * another device, did since. Only the fields the change is about count: the
 * planner, a sync and other edits write the row all the time, and a tick must
 * not be lost to them. A field that already has the new value is no clash.
 *
 * A caller that does not say what it saw (`seen` in the body) keeps the strict
 * rule by revision, apart from a plain tick, or its Undo, of a task that does
 * not repeat.
 */
export function offlineTaskConflict(
  request: NextRequest,
  task: { source: string | null; updatedAt: Date; isRecurring: boolean },
  seenInBody: unknown,
  body: Record<string, unknown>
): NextResponse | null {
  if (!isStampedByWorker(request)) return null;
  const seen = seenSchema.safeParse(seenInBody);
  if (!seen.success) {
    const onlyTicks =
      ["completed", "todo"].includes(String(body.status)) &&
      Object.keys(body).length === 1;
    return onlyTicks && !task.isRecurring
      ? null
      : offlineRevisionConflict(request, task.updatedAt);
  }
  const { zone, fields, still } = seen.data;
  const row = JSON.parse(JSON.stringify(task)) as ApiTask;
  let now: V3Task, next: V3Task;
  try {
    now = taskFromApi(row, zone);
    next = taskFromApi({ ...row, ...body } as ApiTask, zone);
  } catch {
    // A zone or a date that cannot be read: nothing to compare with.
    return offlineRevisionConflict(request, task.updatedAt);
  }
  const clashes =
    Object.keys(still).some((key) => !same(comparable(now, key), still[key])) ||
    Object.keys(fields).some((key) => {
      const value = comparable(now, key);
      return (
        !same(value, fields[key]) &&
        !same(value, comparable(next, key)) &&
        !isPlanners(now, key, task.source)
      );
    });
  return clashes ? revisionConflictResponse() : null;
}
