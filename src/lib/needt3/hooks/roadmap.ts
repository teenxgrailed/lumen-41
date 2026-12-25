"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { qk } from "@/lib/needt3/query-keys";
import type {
  RoadmapLane,
  RoadmapSource,
  RoadmapStage,
} from "@/lib/needt3/roadmap-stages";
import { notify } from "@/lib/notifications";

import { ApiError, fetchJson, sendJson } from "./core";

/** The answer of `GET /api/roadmap` (see `services/roadmap/service.ts`). */
export interface RoadmapData {
  source: RoadmapSource;
  projectId: string | null;
  title: string | null;
  currentId: string | null;
  stages: RoadmapStage[];
  /** Source projects: one row per active project. */
  lanes: RoadmapLane[];
  /** Source project: where the project is, from its plan board. */
  whereWeAre: string | null;
  /** Source project: the plan board page. */
  planPageId: string | null;
}

/** Whether the Roadmap exists for this person (`GET /api/roadmap/nav`). */
export function useRoadmapNav(): { enabled: boolean } {
  const query = useQuery({
    queryKey: qk.roadmapNav(),
    queryFn: () => fetchJson<{ enabled: boolean }>("/api/roadmap/nav"),
    staleTime: 5 * 60_000,
    // A failed read hides the item rather than guessing it into view.
    retry: false,
  });
  return query.data ?? { enabled: false };
}

export function useRoadmap(source: RoadmapSource, projectId?: string | null) {
  const waiting = source === "project" && !projectId;
  return useQuery({
    queryKey: qk.roadmap(source, projectId),
    queryFn: () =>
      fetchJson<RoadmapData>(
        `/api/roadmap?source=${source}${projectId ? `&projectId=${encodeURIComponent(projectId)}` : ""}`
      ),
    enabled: !waiting,
    staleTime: 15_000,
  });
}

export interface RoadmapChange {
  pin?: string | null;
  styles?: Record<string, number | null>;
  order?: string[];
}

/** Pin, set a look or reorder; the answer is the new roadmap. */
export function useSetRoadmap(
  source: RoadmapSource,
  projectId?: string | null
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change: RoadmapChange) =>
      sendJson<RoadmapData>("/api/roadmap", "PATCH", {
        source,
        projectId: projectId ?? undefined,
        ...change,
      }),
    onSuccess: (data) => {
      client.setQueryData(qk.roadmap(source, projectId), data);
    },
    onError: () => notify.error("Could not change the roadmap"),
  });
}

/** A new stage and the tasks that become its steps. */
export interface StageGroup {
  title: string;
  taskIds: string[];
}

/**
 * The one toast for a failed "make stages" save, or null when the screen says it
 * itself: a 409 is "changed under you"; anything else is one plain error.
 */
export function makeStagesFailure(
  error: unknown,
  screenSaysChanged: boolean
): string | null {
  const changed = error instanceof ApiError && error.status === 409;
  if (changed && screenSaysChanged) return null;
  return changed
    ? "The roadmap changed while you were working. Nothing was saved."
    : "Could not make those stages. Nothing was saved.";
}

/**
 * Make tasks stages in one request: the listed tasks, or (no ids) the plan
 * board's chained tasks, or new stages from groups of tasks (each group a new
 * stage, its tasks linked to it). The answer carries the new roadmap.
 */
export function useMakeStages(
  projectId?: string | null,
  opts: { saysChanged?: boolean } = {}
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (what?: string[] | { groups: StageGroup[] }) =>
      sendJson<{
        marked: number;
        created?: number;
        linked?: number;
        from: "board" | "picked" | "groups";
        roadmap: RoadmapData;
      }>("/api/roadmap/stages", "POST", {
        projectId,
        ...(Array.isArray(what) ? { taskIds: what } : {}),
        ...(what && !Array.isArray(what) ? { groups: what.groups } : {}),
      }),
    onSuccess: async (data) => {
      client.setQueryData(qk.roadmap("project", projectId), data.roadmap);
      await Promise.all([
        client.invalidateQueries({ queryKey: ["v3", "roadmap"] }),
        client.invalidateQueries({ queryKey: ["v3", "tasks"] }),
      ]);
    },
    // One message per failure. A 409 means the list changed under the person
    // (`changed`); a screen that shows what changed itself passes `saysChanged`
    // and gets no toast for it. Any other failure is one plain error.
    onError: (error) => {
      const text = makeStagesFailure(error, opts.saysChanged === true);
      if (text) notify.error(text);
    },
  });
}
