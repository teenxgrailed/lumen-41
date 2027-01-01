"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { qk } from "@/lib/needt3/query-keys";
import { notify } from "@/lib/notifications";

import { fetchJson, sendJson } from "./core";
import type { ApiFeed } from "./events";

/*
 * The calendars of the connected accounts and what Needt does with them:
 * each one on or off (`CalendarFeed.enabled`: off is not shown and takes no
 * time in the plan).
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
