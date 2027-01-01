"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { isReadOnlyFeed } from "@/lib/needt3/calendars";
import { qk } from "@/lib/needt3/query-keys";
import { notify } from "@/lib/notifications";

import { fetchJson, sendJson } from "./core";
import type { ApiFeed } from "./events";

/*
 * The calendars of the connected accounts and what Needt does with them:
 * each one on or off (`CalendarFeed.enabled`: off is not shown and takes no
 * time in the plan), and whether scheduled tasks are written back to a Google
 * calendar (`pushTasksToCalendar` / `pushTasksFeedId`).
 */

/** Under `qk.events()`, so anything that re-reads events re-reads these. */
export const calendarSourcesKey = () => [...qk.events(), "sources"] as const;

export function useCalendarSources() {
  return useQuery({
    queryKey: calendarSourcesKey(),
    queryFn: () => fetchJson<ApiFeed[]>("/api/feeds"),
    staleTime: 30_000,
  });
}

export function useSetCalendarEnabled() {
  const qc = useQueryClient();
  return async (id: string, enabled: boolean) => {
    const key = calendarSourcesKey();
    await qc.cancelQueries({ queryKey: key });
    const put = (on: boolean) =>
      qc.setQueryData<ApiFeed[]>(key, (cur) =>
        cur?.map((f) => (f.id === id ? { ...f, enabled: on } : f))
      );
    put(enabled);
    try {
      await sendJson(`/api/feeds/${encodeURIComponent(id)}`, "PATCH", {
        enabled,
      });
    } catch {
      put(!enabled);
      notify.error("Couldn't change the calendar. Try again.");
      return;
    }
    // The calendar's events appear or go, and so may the room for tasks.
    void qc.invalidateQueries({ queryKey: qk.events() });
    void qc.invalidateQueries({ queryKey: qk.tasks() });
  };
}

export interface V3TaskBlocks {
  on: boolean;
  feedId: string | null;
}

const taskBlocksKey = () => [...qk.settings(), "task-blocks"] as const;

export function useTaskBlocks() {
  return useQuery({
    queryKey: taskBlocksKey(),
    queryFn: async (): Promise<V3TaskBlocks> => {
      const row = await fetchJson<{
        pushTasksToCalendar?: boolean;
        pushTasksFeedId?: string | null;
      }>("/api/auto-schedule-settings");
      return {
        on: Boolean(row.pushTasksToCalendar),
        feedId: row.pushTasksFeedId ?? null,
      };
    },
    staleTime: 30_000,
  });
}

export function useSetTaskBlocks() {
  const qc = useQueryClient();
  return async (next: V3TaskBlocks) => {
    const key = taskBlocksKey();
    await qc.cancelQueries({ queryKey: key });
    const before = qc.getQueryData<V3TaskBlocks>(key);
    qc.setQueryData<V3TaskBlocks>(key, next);
    try {
      await sendJson("/api/auto-schedule-settings", "PATCH", {
        pushTasksToCalendar: next.on,
        pushTasksFeedId: next.feedId,
      });
    } catch {
      qc.setQueryData<V3TaskBlocks>(key, before);
      notify.error("Couldn't change the setting. Try again.");
    }
  };
}

/** Google calendars Needt can write a task into. A hidden one still counts. */
export function taskBlockTargets(feeds: readonly ApiFeed[]): ApiFeed[] {
  return feeds.filter((f) => f.type === "GOOGLE" && !isReadOnlyFeed(f));
}

/**
 * Where blocks go when the switch turns on: the calendar picked before, else
 * the account's own (its id is the account's email), else the first one.
 */
export function defaultTaskBlockTarget(
  feeds: readonly ApiFeed[],
  accountId: string,
  feedId: string | null
): ApiFeed | null {
  const all = taskBlockTargets(feeds);
  const own = all.filter((f) => f.account?.id === accountId);
  return (
    all.find((f) => f.id === feedId) ??
    own.find((f) => f.url === f.account?.email) ??
    own[0] ??
    null
  );
}
