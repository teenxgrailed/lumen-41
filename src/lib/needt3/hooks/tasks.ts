"use client";

import { useCallback } from "react";

import {
  type QueryClient,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import {
  SHOW_AGENT_HUB_TASKS_PREF,
  withoutAgentHubTasks,
} from "@/lib/agent-hub-task";
import { newDate } from "@/lib/date-utils";
import { liveTasks, trashedTasks } from "@/lib/needt3/derive";
import {
  type ApiTask,
  type ApiTaskPart,
  type ApiTaskWait,
  type V3Task,
  type V3TaskPart,
  type V3TaskPatch,
  taskFromApi,
  taskPatchToApi,
} from "@/lib/needt3/map";
import {
  changeMade,
  changeSettled,
  changesWaiting,
  seenWhenSent,
} from "@/lib/needt3/own-changes";
import {
  withChosenDay,
  withPlacement,
  withoutPlacement,
} from "@/lib/needt3/placement";
import { type TaskFilter, qk } from "@/lib/needt3/query-keys";
import { type SeenBefore, seenBefore } from "@/lib/needt3/seen-before";
import { serialByKey } from "@/lib/needt3/serial";
import { tickClosesTask } from "@/lib/needt3/steps";
import {
  type RecurringAlreadyDoneBody,
  noticeRecurringAlreadyDone,
} from "@/lib/recurring-already-done";

import {
  SavedOffline,
  dropListItem,
  fetchJson,
  findListItem,
  offlineWorkerRuns,
  patchListItem,
  previousFields,
  revisionHeader,
  sendJson,
  useUndoableMutation,
} from "./core";
import { useSettings, useTimeZone } from "./settings";

const TASKS = qk.tasks();

/**
 * Tasks from `GET /api/tasks`, in the prototype's words. Trash is a filter
 * here: `scope: "live"` (default) hides trashed tasks, `"trash"` shows only
 * them.
 */
function tasksOptions(tz: string, filter: TaskFilter) {
  return {
    queryKey: qk.tasks(filter),
    queryFn: async () => {
      const rows = await fetchJson<ApiTask[]>("/api/tasks");
      //todo: GET /api/tasks has no trash/project filter yet; filtered here.
      let list = rows.map((r) => taskFromApi(r, tz));
      if (filter.projectId)
        list = list.filter((t) => t.projectId === filter.projectId);
      const scope = filter.scope ?? "live";
      return scope === "live"
        ? liveTasks(list)
        : scope === "trash"
          ? trashedTasks(list)
          : list;
    },
  };
}

export function useTasks(filter: TaskFilter = {}) {
  const tz = useTimeZone();
  return useQuery(tasksOptions(tz, filter));
}

/**
 * The person's own tasks: `useTasks` without the ones handed to bots through
 * Agent Hub (a title starting `[grok:...]`), unless "Show Agent Hub tasks and
 * questions" is on (`prefs.showAgentHubTasks`, off by default). Same query,
 * same cache entry; only the list this screen reads is cut. Home, Tasks and
 * Calendar read this one.
 */
export function usePersonTasks(filter: TaskFilter = {}) {
  const tz = useTimeZone();
  const show = useSettings().data?.prefs?.[SHOW_AGENT_HUB_TASKS_PREF] === true;
  const select = useCallback(
    (list: V3Task[]) => (show ? list : withoutAgentHubTasks(list)),
    [show]
  );
  return useQuery({ ...tasksOptions(tz, filter), select });
}

export function useTask(id: string | null | undefined) {
  const tz = useTimeZone();
  return useQuery({
    queryKey: qk.task(id ?? ""),
    enabled: !!id,
    queryFn: async () =>
      taskFromApi(await fetchJson<ApiTask>(`/api/tasks/${id}`), tz),
  });
}

interface UpdateVars {
  id: string;
  patch: V3TaskPatch;
  /** Filled in by the hook: the fields of `patch` as they were on screen. */
  seen?: SeenBefore;
}

/**
 * The server left a repeating task alone: it was already done today. Thrown
 * from the write so the optimistic tick is put back and the callers' "Done"
 * line never shows; the person has already been told why.
 */
class RecurringAlreadyDoneError extends Error {
  constructor() {
    super("Recurring task already completed today");
    this.name = "RecurringAlreadyDoneError";
  }
}

function applyLocal(t: V3Task, patch: V3TaskPatch): V3Task {
  const next = { ...t, ...patch } as V3Task;
  if ("done" in patch) {
    next.status = patch.done ? "completed" : "todo";
    // the server's stamp arrives with its answer; until then "closed just now"
    next.completedAt = null;
  }
  // The toggle's effective value follows an explicit choice at once; "auto"
  // (null) waits for the server's answer, which knows habits and repeats.
  if (typeof patch.fullTime === "boolean")
    next.fullTimeOn = patch.fullTime || !!next.fullTimeAuto;
  return next;
}

/** Writes a change into every cached copy of the task. */
function showPatch(qc: QueryClient, id: string, patch: V3TaskPatch) {
  patchListItem<V3Task>(qc, TASKS, id, (t) => applyLocal(t, patch));
  qc.setQueryData<V3Task>(qk.task(id), (t) => (t ? applyLocal(t, patch) : t));
}

/** Fields whose change can move the Roadmap (a stage, its steps, what it waits on). */
const ROADMAP_FIELDS = [
  "done",
  "isMilestone",
  "roadmapStageId",
  "blockedBy",
  "projectId",
  "trashedAt",
  "title",
] as const;
const touchesRoadmap = (patch: V3TaskPatch) =>
  ROADMAP_FIELDS.some((k) => k in patch);

/** A tick, another day, a time, a length: what may wait on the device. */
const OFFLINE_FIELDS: ReadonlySet<string> = new Set<keyof V3TaskPatch>([
  "done",
  "dueDate",
  "notBefore",
  "scheduledStart",
  "scheduledEnd",
  "estimatedMinutes",
  "isFixed",
  "auto",
  "noSlot",
]);

/**
 * Not for a repeating task or a habit: its tick moves it to the next date on the server,
 * which would overwrite a day chosen offline.
 */
function keepsOffline(qc: QueryClient, { id, patch }: UpdateVars) {
  const task = cachedTask(qc, id);
  return (
    !!task?.updatedAt &&
    !task.repeat &&
    !task.fullTimeAuto &&
    Object.keys(patch).every((key) => OFFLINE_FIELDS.has(key))
  );
}

/** Patch a task. Resolves to `{ result, undo }`; undo writes the old fields back. */
export function useUpdateTask() {
  const tz = useTimeZone();
  const qc = useQueryClient();
  const write = useUndoableMutation<UpdateVars, V3Task>({
    scope: [TASKS, [...qk.task("")].slice(0, 2)],
    label: "update the task",
    quiet: (error) => error instanceof RecurringAlreadyDoneError,
    offline: {
      keeps: keepsOffline,
      result: (qc, { id }) => cachedTask(qc, id)!,
    },
    prepare: (qc, vars) => {
      // The row read last: the other may be left from an earlier visit.
      const [task] = [
        findListItem<V3Task>(qc, TASKS, vars.id),
        qc.getQueryData<V3Task>(qk.task(vars.id)),
      ]
        .filter((row) => row !== undefined)
        .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
      if (!task) return vars;
      const seen = seenBefore(task, vars.patch, tz);
      changeMade(qc, vars.id, vars.patch, seen);
      return { ...vars, seen };
    },
    following: (qc, { id }) => {
      const waiting = changesWaiting(qc, id);
      waiting.forEach((patch) => showPatch(qc, id, patch));
      return waiting.length > 0;
    },
    inverse: (qc, { id, patch }) => {
      const cur = findListItem<V3Task>(qc, TASKS, id);
      return cur ? { id, patch: previousFields(cur, patch) } : null;
    },
    optimistic: (qc, { id, patch }) => showPatch(qc, id, patch),
    /* Writes to one task go one at a time, and each reads the revision
       only after the previous PUT has stored its own — two in flight would
       send the same If-Match and the second would 409. */
    request: ({ id, patch, seen }) =>
      serialByKey(`task:${id}`, async () => {
        const held =
          findListItem<V3Task>(qc, TASKS, id) ??
          qc.getQueryData<V3Task>(qk.task(id));
        const raw = await sendJson<ApiTask & RecurringAlreadyDoneBody>(
          `/api/tasks/${id}`,
          "PUT",
          {
            ...taskPatchToApi(patch, tz),
            // Read only for writes the offline worker stamps.
            ...(offlineWorkerRuns() && seen
              ? { seen: seenWhenSent(qc, id, seen) }
              : {}),
          },
          {
            ...revisionHeader(held?.updatedAt),
            ...(offlineWorkerRuns() && keepsOffline(qc, { id, patch })
              ? {
                  "x-needt-keep-offline": encodeURIComponent(held?.title ?? ""),
                }
              : {}),
          }
        ).catch((error: unknown) => {
          // Kept on the device, it still goes out before the next one.
          const kept = error instanceof SavedOffline && held;
          if (seen)
            changeSettled(qc, id, seen, kept ? applyLocal(held, patch) : null);
          throw error;
        });
        const saved = taskFromApi(raw, tz);
        if (seen) changeSettled(qc, id, seen, saved);
        if (noticeRecurringAlreadyDone(raw)) {
          // The failed write restores the list as it was before the tick;
          // refetch so it also gets the revision the server just stored.
          await Promise.all(
            [TASKS, qk.task(id)].map((key) =>
              qc.invalidateQueries({ queryKey: key })
            )
          );
          throw new RecurringAlreadyDoneError();
        }
        // The server's row carries the new revision; the next edit sends it.
        // What the person has changed since stays on screen over it.
        const shown = changesWaiting(qc, id).reduce(applyLocal, saved);
        patchListItem<V3Task>(qc, TASKS, id, () => shown);
        qc.setQueryData<V3Task>(qk.task(id), (t) => (t ? shown : t));
        // A closed, moved or re-linked task can change which stage is current:
        // the Roadmap re-reads at once instead of waiting out its cache.
        if (touchesRoadmap(patch))
          void qc.invalidateQueries({ queryKey: ["v3", "roadmap"] });
        return saved;
      }),
  });
  /* Here and not in `request`: Undo then knows what planning and the day were
     before, and its own write goes out as it is. */
  const { mutateAsync } = write;
  return {
    ...write,
    mutateAsync: useCallback(
      (vars: UpdateVars) =>
        mutateAsync({
          ...vars,
          patch: withoutPlacement(withChosenDay(vars.patch)),
        }),
      [mutateAsync]
    ),
  };
}

/** Close or reopen a task. */
export function useToggleTask() {
  const update = useUpdateTask();
  return {
    ...update,
    toggle: (task: Pick<V3Task, "id" | "done">) =>
      update.mutateAsync({ id: task.id, patch: { done: !task.done } }),
  };
}

/** Move a task to Trash (restorable); undo restores it. */
export function useTrashTask() {
  const update = useUpdateTask();
  return {
    ...update,
    trash: (id: string) =>
      update.mutateAsync({
        id,
        patch: { trashedAt: newDate().toISOString() },
      }),
    restore: (id: string) =>
      update.mutateAsync({ id, patch: { trashedAt: null } }),
  };
}

/**
 * Delete a task that is in Trash for good (`?permanent=true`). No Undo: the
 * confirm says so.
 */
export function useDeleteTaskForever() {
  return useUndoableMutation<{ id: string }, unknown>({
    scope: TASKS,
    label: "delete the task",
    neverLater: true,
    optimistic: (qc, { id }) => dropListItem<V3Task>(qc, TASKS, id),
    request: ({ id }) => sendJson(`/api/tasks/${id}?permanent=true`, "DELETE"),
  });
}

interface CreateVars {
  draft: V3TaskPatch & { title: string };
}

/** Create a task. Undo removes the task it created. */
export function useCreateTask() {
  const tz = useTimeZone();
  return useUndoableMutation<
    CreateVars | { deleteId: string; revision: string | null },
    V3Task | null
  >({
    scope: TASKS,
    label: "create the task",
    inverseFromResult: true,
    inverse: (_qc, vars, result) =>
      "draft" in vars && result
        ? { deleteId: result.id, revision: result.updatedAt }
        : null,
    optimistic: (qc, vars) => {
      if ("deleteId" in vars) dropListItem<V3Task>(qc, TASKS, vars.deleteId);
    },
    request: async (vars) => {
      if ("deleteId" in vars) {
        await sendJson(
          `/api/tasks/${vars.deleteId}`,
          "DELETE",
          undefined,
          revisionHeader(vars.revision)
        );
        return null;
      }
      return taskFromApi(
        await sendJson<ApiTask>("/api/tasks", "POST", {
          // No hidden defaults: a task has no priority and no reminder until
          // the person (or the quick-add line) sets one. The API itself keeps
          // MEDIUM and the plan's default reminders for other clients.
          priority: "none",
          ...taskPatchToApi(withPlacement(withChosenDay(vars.draft)), tz),
          defaultReminders: false,
        }),
        tz
      );
    },
  });
}

/* ---------- parts and waits (card T06b) ---------- */

const TASK_ONE = [...qk.task("")].slice(0, 2);

/** Rewrite one task in every cached list and in its own entry. */
function patchTaskCaches(
  qc: QueryClient,
  taskId: string,
  fn: (t: V3Task) => V3Task
) {
  patchListItem<V3Task>(qc, TASKS, taskId, fn);
  qc.setQueryData<V3Task>(qk.task(taskId), (t) => (t ? fn(t) : t));
}

function cachedTask(qc: QueryClient, taskId: string) {
  return (
    qc.getQueryData<V3Task>(qk.task(taskId)) ??
    findListItem<V3Task>(qc, TASKS, taskId)
  );
}

type PartFields = Partial<Pick<V3TaskPart, "title" | "done">> & {
  position?: number;
};

type PartVars =
  | {
      op: "add";
      taskId: string;
      title: string;
      done?: boolean;
      position?: number;
    }
  | {
      op: "update";
      taskId: string;
      partId: string;
      patch: PartFields;
      prev: PartFields;
    }
  | { op: "remove"; taskId: string; partId: string };

let tempIds = 0;
const tempId = (kind: string) => `${kind}-pending-${++tempIds}`;

/**
 * Add, change and delete a task's parts. Each call resolves to
 * `{ result, undo }`: undo deletes an added part, writes the old fields back,
 * or re-creates a deleted part at its old position.
 */
export function useTaskParts() {
  const qc = useQueryClient();
  const m = useUndoableMutation<PartVars, ApiTaskPart>({
    scope: [TASKS, TASK_ONE],
    label: "change the parts",
    inverseFromResult: true,
    inverse: (_qc, vars, result) => {
      if (!result) return null;
      if (vars.op === "add")
        return { op: "remove", taskId: vars.taskId, partId: result.id };
      if (vars.op === "update")
        return { ...vars, patch: vars.prev, prev: vars.patch };
      return {
        op: "add",
        taskId: vars.taskId,
        title: result.title,
        done: result.done,
        position: result.position,
      };
    },
    optimistic: (qc, vars) =>
      patchTaskCaches(qc, vars.taskId, (t) => {
        const parts = t.parts ?? [];
        if (vars.op === "add")
          return {
            ...t,
            parts: [
              ...parts,
              { id: tempId("part"), title: vars.title, done: !!vars.done },
            ],
          };
        if (vars.op === "update") {
          const fields: Partial<V3TaskPart> = {};
          if (vars.patch.title !== undefined) fields.title = vars.patch.title;
          if (vars.patch.done !== undefined) fields.done = vars.patch.done;
          return {
            ...t,
            parts: parts.map((p) =>
              p.id === vars.partId ? { ...p, ...fields } : p
            ),
          };
        }
        return { ...t, parts: parts.filter((p) => p.id !== vars.partId) };
      }),
    request: async (vars) => {
      const base = `/api/tasks/${vars.taskId}/parts`;
      if (vars.op === "add") {
        const { title, done, position } = vars;
        return sendJson<ApiTaskPart>(base, "POST", { title, done, position });
      }
      if (vars.op === "update")
        return sendJson<ApiTaskPart>(
          `${base}/${vars.partId}`,
          "PATCH",
          vars.patch
        );
      return sendJson<ApiTaskPart>(`${base}/${vars.partId}`, "DELETE");
    },
  });
  return {
    ...m,
    add: (taskId: string, title: string, position?: number) =>
      m.mutateAsync({ op: "add", taskId, title, position }),
    update: (taskId: string, partId: string, patch: PartFields) => {
      const cur = cachedTask(qc, taskId)?.parts.find((p) => p.id === partId);
      const prev: PartFields = {};
      if (cur && patch.title !== undefined) prev.title = cur.title;
      if (cur && patch.done !== undefined) prev.done = cur.done;
      return m.mutateAsync({ op: "update", taskId, partId, patch, prev });
    },
    toggle: (taskId: string, part: Pick<V3TaskPart, "id" | "done">) =>
      m.mutateAsync({
        op: "update",
        taskId,
        partId: part.id,
        patch: { done: !part.done },
        prev: { done: part.done },
      }),
    remove: (taskId: string, partId: string) =>
      m.mutateAsync({ op: "remove", taskId, partId }),
  };
}

/**
 * Tick (or untick) one step of a task. When it was the last open step of an
 * open task, the task itself is the final step and closes with it
 * (PORT.md: parts toggle inside the parent; SCREENS.md: the last part ticked
 * closes the parent). Resolves to `{ closed, undo }`: one undo puts the task
 * and the step back together. If closing the task fails, the step stays
 * ticked and `closed` is false (the mutation has already told the person).
 * Reopening a step never reopens or closes anything.
 */
export function useTickStep() {
  const partsApi = useTaskParts();
  const update = useUpdateTask();
  return {
    tick: async (
      task: Pick<V3Task, "id" | "done" | "parts">,
      part: Pick<V3TaskPart, "id" | "done">
    ): Promise<{ closed: boolean; undo: () => Promise<void> }> => {
      const closes = tickClosesTask(task, part.id);
      const ticked = await partsApi.toggle(task.id, part);
      if (!closes) return { closed: false, undo: ticked.undo };
      try {
        const closed = await update.mutateAsync({
          id: task.id,
          patch: { done: true },
        });
        return {
          closed: true,
          undo: async () => {
            await closed.undo();
            await ticked.undo();
          },
        };
      } catch {
        return { closed: false, undo: ticked.undo };
      }
    },
  };
}

type WaitVars =
  | {
      op: "open";
      taskId: string;
      on: string;
      for: string;
      prev: string | null;
    }
  | { op: "resolve"; taskId: string; waitId: string; reopen: string | null }
  | { op: "reopen"; taskId: string; waitId: string };

/**
 * Open and resolve a task's waits. A task waits on one person at a time:
 * opening a wait resolves the open one, and its undo reopens it.
 */
export function useTaskWaits() {
  const qc = useQueryClient();
  const m = useUndoableMutation<WaitVars, ApiTaskWait>({
    scope: [TASKS, TASK_ONE],
    label: "change what the task waits on",
    inverseFromResult: true,
    inverse: (_qc, vars, result) => {
      if (!result) return null;
      if (vars.op === "open")
        return {
          op: "resolve",
          taskId: vars.taskId,
          waitId: result.id,
          reopen: vars.prev,
        };
      // Reopening resolves any other open wait on the server.
      if (vars.op === "resolve")
        return { op: "reopen", taskId: vars.taskId, waitId: vars.waitId };
      return {
        op: "resolve",
        taskId: vars.taskId,
        waitId: vars.waitId,
        reopen: null,
      };
    },
    optimistic: (qc, vars) => {
      if (vars.op === "reopen") return; // the reopened row's text is not cached
      patchTaskCaches(qc, vars.taskId, (t) =>
        vars.op === "open"
          ? {
              ...t,
              waits: [
                {
                  id: tempId("wait"),
                  on: vars.on,
                  onName: null,
                  for: vars.for,
                },
              ],
            }
          : { ...t, waits: (t.waits ?? []).filter((w) => w.id !== vars.waitId) }
      );
    },
    request: async (vars) => {
      const base = `/api/tasks/${vars.taskId}/waits`;
      if (vars.op === "open")
        return sendJson<ApiTaskWait>(base, "POST", {
          on: vars.on,
          for: vars.for,
        });
      const wait = await sendJson<ApiTaskWait>(
        `${base}/${vars.waitId}`,
        "PATCH",
        { resolved: vars.op === "resolve" }
      );
      if (vars.op === "resolve" && vars.reopen)
        await sendJson(`${base}/${vars.reopen}`, "PATCH", { resolved: false });
      return wait;
    },
  });
  return {
    ...m,
    wait: (taskId: string, on: string, reason: string) =>
      m.mutateAsync({
        op: "open",
        taskId,
        on,
        for: reason,
        prev: cachedTask(qc, taskId)?.waits[0]?.id ?? null,
      }),
    resolve: (taskId: string, waitId: string) =>
      m.mutateAsync({ op: "resolve", taskId, waitId, reopen: null }),
  };
}
