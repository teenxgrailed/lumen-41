"use client";

import { useEffect } from "react";

import type { V3Task } from "@/lib/needt3/map";
import { placementOf } from "@/lib/needt3/placement";

import { type V3Plan, usePlan } from "./plan";

/** What a task without a time is told when the month's planned tasks are used. */
export interface AutoLimit {
  /** One line on the card. */
  line: string;
  /** Beside Placement, with what can be done about it. */
  hint: string;
}

type Waiting = Pick<V3Task, "isFixed" | "auto" | "scheduledStart" | "done">;

const waits = (t: Waiting) =>
  !t.done && !t.scheduledStart && placementOf(t) === "auto";

/** Null unless this task has no time because the plan's allowance is used up. */
export function autoLimitOf(
  t: Waiting,
  plan: Pick<V3Plan, "usage"> | undefined
): AutoLimit | null {
  const auto = plan?.usage?.autoScheduledTasks;
  if (!waits(t) || !auto || auto.limit === null || auto.used < auto.limit)
    return null;
  return {
    line: `Not planned · ${auto.limit} of ${auto.limit} this month`,
    hint: `Your plan places ${auto.limit} tasks a month, and they are used. Set a time yourself, or it waits for next month`,
  };
}

/**
 * The same for an open card. The plan is cached for minutes, and the task that
 * used up the allowance may be the one before this one, so a waiting task asks
 * again.
 */
export function useAutoLimit(t: Waiting | null | undefined): AutoLimit | null {
  const { data: plan, refetch } = usePlan();
  const ask = Boolean(t && waits(t) && plan?.kind === "free");
  useEffect(() => {
    if (ask) void refetch();
  }, [ask, refetch]);
  return t ? autoLimitOf(t, plan) : null;
}
