"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { RoadmapSource, RoadmapStage } from "@/lib/needt3/roadmap-stages";
import { qk } from "@/lib/needt3/query-keys";
import { notify } from "@/lib/notifications";

import { fetchJson, sendJson } from "./core";

/** The answer of `GET /api/roadmap` (see `services/roadmap/service.ts`). */
export interface RoadmapData {
  source: RoadmapSource;
  projectId: string | null;
  title: string | null;
  currentId: string | null;
  stages: RoadmapStage[];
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
