"use client";

import { type QueryClient, useMutation, useQuery } from "@tanstack/react-query";
// `useQueryClient` is imported lazily below so the helper reads top to bottom.
import { useQueryClient as useQueryClient2 } from "@tanstack/react-query";

import {
  type DayFocusResponse,
  type FocusDay,
  type FocusKind,
  type FocusProject,
  type FocusRotation,
  dayFocusKeys,
} from "@/lib/needt3/day-focus";
import { notify } from "@/lib/notifications";

import { ApiError, fetchJson, sendJson } from "./core";

/**
 * DAY FOCUS (openspec add-day-focus-project): the planned and worked projects
 * of each day, the weekly rotation and the agents' proposals, over
 * `/api/day-focus`. The server answers 404 while the `day_focus` flag is off;
 * the read then resolves to `null` and nothing is drawn.
 */

/** One range: `from`..`to` (at most 62 days), with each day's counts when asked. */
export function useDayFocus(from: string, to: string, counts = true) {
  return useQuery({
    queryKey: dayFocusKeys.range(from, to, counts),
    queryFn: async (): Promise<DayFocusResponse | null> => {
      try {
        return await fetchJson<DayFocusResponse>(
          `/api/day-focus?from=${from}&to=${to}${counts ? "&include=counts" : ""}`
        );
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },
    staleTime: 30_000,
  });
}

type Snapshot = [readonly unknown[], DayFocusResponse | null | undefined][];

/** Rewrites one day in every cached range that holds it. */
function patchDay(
  qc: QueryClient,
  date: string,
  change: (day: FocusDay) => FocusDay
) {
  qc.setQueriesData<DayFocusResponse | null>(
    { queryKey: dayFocusKeys.all },
    (cur) =>
      cur && "days" in cur
        ? {
            ...cur,
            days: cur.days.map((d) => (d.date === date ? change(d) : d)),
          }
        : cur
  );
}

function snapshot(qc: QueryClient): Snapshot {
  return qc.getQueriesData<DayFocusResponse | null>({
    queryKey: dayFocusKeys.all,
  }) as Snapshot;
}

function rollback(qc: QueryClient, snap: Snapshot | undefined) {
  for (const [key, data] of snap ?? []) qc.setQueryData(key, data);
}

const messageOf = (error: unknown, fallback: string) =>
  error instanceof ApiError && error.message && error.status !== 500
    ? error.message
    : fallback;

/** Replaces the day with what the server answered, then refreshes counts. */
function settle(qc: QueryClient, day: FocusDay | undefined) {
  if (day) patchDay(qc, day.date, (cur) => ({ ...day, counts: cur.counts }));
  void qc.invalidateQueries({ queryKey: dayFocusKeys.all });
}

export interface SetFocusVars {
  date: string;
  kind: FocusKind;
  /** The ordered projects (the ids go to the server, the rest paints the cache). */
  projects: FocusProject[];
}

/** Set the planned or worked list of one date (replace-set). */
export function useSetDayFocus() {
  const qc = useQueryClient2();
  return useMutation({
    mutationFn: ({ date, kind, projects }: SetFocusVars) =>
      sendJson<{ day: FocusDay }>("/api/day-focus", "PUT", {
        date,
        kind,
        projectIds: projects.map((p) => p.id),
      }),
    onMutate: async ({ date, kind, projects }) => {
      await qc.cancelQueries({ queryKey: dayFocusKeys.all });
      const snap = snapshot(qc);
      patchDay(qc, date, (day) =>
        kind === "planned"
          ? {
              ...day,
              planned: projects.map((project) => ({
                project,
                source: "manual" as const,
              })),
            }
          : { ...day, worked: projects }
      );
      return { snap };
    },
    onError: (error, _vars, ctx) => {
      rollback(qc, ctx?.snap);
      notify.error(messageOf(error, "Could not save the focus. Try again."));
    },
    onSuccess: (res) => settle(qc, res?.day),
  });
}

/** The weekly rotation: weekday "1".."7" to ordered projects. */
export function useSetRotation() {
  const qc = useQueryClient2();
  return useMutation({
    mutationFn: ({ rules }: { rules: Record<string, FocusProject[]> }) =>
      sendJson<{ rotation: FocusRotation }>("/api/day-focus/rotation", "PUT", {
        rules: Object.fromEntries(
          Object.entries(rules).map(([k, v]) => [k, v.map((p) => p.id)])
        ),
      }),
    onMutate: async ({ rules }) => {
      await qc.cancelQueries({ queryKey: dayFocusKeys.all });
      const snap = snapshot(qc);
      qc.setQueriesData<DayFocusResponse | null>(
        { queryKey: dayFocusKeys.all },
        (cur) =>
          cur && "rotation" in cur
            ? { ...cur, rotation: { ...cur.rotation, ...rules } }
            : cur
      );
      return { snap };
    },
    onError: (error, _vars, ctx) => {
      rollback(qc, ctx?.snap);
      notify.error(messageOf(error, "Could not save the rotation."));
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: dayFocusKeys.all }),
  });
}

/** Accept an agent's proposal: it joins the day's planned list. */
export function useAcceptProposal() {
  const qc = useQueryClient2();
  return useMutation({
    mutationFn: ({ id }: { id: string; date: string }) =>
      sendJson<{ day: FocusDay }>(
        `/api/day-focus/proposals/${id}/accept`,
        "POST"
      ),
    onMutate: async ({ id, date }) => {
      await qc.cancelQueries({ queryKey: dayFocusKeys.all });
      const snap = snapshot(qc);
      patchDay(qc, date, (day) => {
        const p = day.proposed.find((x) => x.id === id);
        return {
          ...day,
          proposed: day.proposed.filter((x) => x.id !== id),
          planned: p
            ? [
                ...day.planned,
                { project: p.project, source: "manual" as const },
              ]
            : day.planned,
        };
      });
      return { snap };
    },
    onError: (error, _vars, ctx) => {
      rollback(qc, ctx?.snap);
      notify.error(messageOf(error, "Could not accept the suggestion."));
    },
    onSuccess: (res) => settle(qc, res?.day),
  });
}

/** Dismiss a proposal: it leaves the day and stays quiet for a week. */
export function useDismissProposal() {
  const qc = useQueryClient2();
  return useMutation({
    mutationFn: ({ id }: { id: string; date: string }) =>
      sendJson<{ day: FocusDay }>(`/api/day-focus/proposals/${id}`, "DELETE"),
    onMutate: async ({ id, date }) => {
      await qc.cancelQueries({ queryKey: dayFocusKeys.all });
      const snap = snapshot(qc);
      patchDay(qc, date, (day) => ({
        ...day,
        proposed: day.proposed.filter((x) => x.id !== id),
      }));
      return { snap };
    },
    onError: (error, _vars, ctx) => {
      rollback(qc, ctx?.snap);
      notify.error(messageOf(error, "Could not dismiss the suggestion."));
    },
    onSuccess: (res) => settle(qc, res?.day),
  });
}
