"use client";

/**
 * The person's schedules beside the default one ("Evenings"), edited as a week,
 * and their archived projects, which can be brought back.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { qk } from "@/lib/needt3/query-keys";
import { notify } from "@/lib/notifications";
import { type WeekHours, weekToWindows, windowsToWeek } from "@/lib/work-week";

import { fetchJson, sendJson } from "./core";

export interface OtherHours {
  id: string;
  name: string;
  timeZone: string;
  week: WeekHours;
}

const HOURS_KEY = [...qk.workSchedules(), "other"] as const;
const ARCHIVED_KEY = [...qk.projects(), "archived"] as const;

export function useOtherHours() {
  return useQuery({
    queryKey: HOURS_KEY,
    queryFn: async (): Promise<OtherHours[]> => {
      const body = await fetchJson<{
        schedules?: {
          id: string;
          name: string;
          timeZone: string;
          isDefault?: boolean;
          windows: Parameters<typeof windowsToWeek>[0];
        }[];
      }>("/api/work-schedules");
      return (body.schedules ?? [])
        .filter((s) => !s.isDefault)
        .map((s) => ({
          id: s.id,
          name: s.name,
          timeZone: s.timeZone,
          week: windowsToWeek(s.windows),
        }));
    },
  });
}

export function useSaveOtherHours() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, name, timeZone, week }: OtherHours) =>
      sendJson(`/api/work-schedules/${id}`, "PATCH", {
        name,
        timeZone,
        windows: weekToWindows(week),
      }),
    onMutate: (next) =>
      qc.setQueryData<OtherHours[]>(HOURS_KEY, (list) =>
        list?.map((s) => (s.id === next.id ? next : s))
      ),
    onError: () => notify.error("Couldn't save the hours. Try again."),
    onSettled: () => void qc.invalidateQueries({ queryKey: HOURS_KEY }),
  });
}

export interface ArchivedProject {
  id: string;
  name: string;
}

export function useArchivedProjects() {
  return useQuery({
    queryKey: ARCHIVED_KEY,
    queryFn: async (): Promise<ArchivedProject[]> => {
      const rows = await fetchJson<ArchivedProject[]>(
        "/api/projects?status=archived"
      );
      return rows.map(({ id, name }) => ({ id, name }));
    },
  });
}

export function useRestoreProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (project: ArchivedProject) =>
      sendJson(`/api/projects/${project.id}`, "PUT", { status: "active" }),
    onSuccess: (_result, project) => {
      notify.success(`${project.name} is back`);
      void qc.invalidateQueries({ queryKey: qk.projects() });
      void qc.invalidateQueries({ queryKey: qk.tasks() });
    },
    onError: () => notify.error("Couldn't restore the project. Try again."),
  });
}
