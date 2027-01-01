import { create } from "zustand";
import { persist } from "zustand/middleware";

import { logger } from "@/lib/logger";
import { notify } from "@/lib/notifications";
import {
  beginTaskMutation,
  buildOptimisticTask,
  createOptimisticTaskId,
  enqueueTaskMutation,
  insertOptimisticTask,
  isLatestTaskMutation,
  reconcileOptimisticTask,
  removeOptimisticTask,
  updateOptimisticTask,
} from "@/lib/optimistic-tasks";
import type { UnscheduledReasonItem } from "@/lib/scheduling-reasons";
import {
  createTaskRequest,
  deleteTaskRequest,
  updateTaskRequest,
} from "@/lib/task-api";

import { useDurationMemoryStore } from "@/store/durationMemory";

import {
  NewTag,
  NewTask,
  Tag,
  Task,
  TaskFilters,
  UpdateTask,
} from "@/types/task";

const LOG_SOURCE = "TaskStore";
const SCHEDULE_RUN_POLL_MS = 500;
const SCHEDULE_RUN_TIMEOUT_MS = 60_000;

interface SchedulingRunResponse {
  runId?: string;
  id?: string;
  status: "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED";
  changedTaskCount?: number;
  unscheduled?: UnscheduledReasonItem[];
  errorMessage?: string | null;
}

export interface SchedulingSummary {
  changedTaskCount: number;
  unscheduled: UnscheduledReasonItem[];
}

async function waitForSchedulingRun(
  initial: SchedulingRunResponse
): Promise<SchedulingRunResponse> {
  if (initial.status === "SUCCEEDED" || initial.status === "FAILED") {
    return initial;
  }
  const runId = initial.runId ?? initial.id;
  if (!runId) throw new Error("Scheduling run did not return an ID.");
  const deadline = Date.now() + SCHEDULE_RUN_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, SCHEDULE_RUN_POLL_MS));
    const response = await fetch(`/api/tasks/schedule-runs/${runId}`, {
      cache: "no-store",
    });
    if (!response.ok) throw new Error("Could not read scheduling progress.");
    const run = (await response.json()) as SchedulingRunResponse;
    if (run.status === "SUCCEEDED") return run;
    if (run.status === "FAILED") {
      throw new Error(run.errorMessage || "Scheduling failed.");
    }
  }
  throw new Error("Scheduling is still running. Check Operations for status.");
}

interface TaskState {
  tasks: Task[];
  tags: Tag[];
  filters: TaskFilters;
  loading: boolean;
  error: Error | null;
  scheduleAnimationRevision: number;

  // Task actions
  fetchTasks: (options?: { archived?: boolean }) => Promise<void>;
  createTask: (task: NewTask) => Promise<Task>;
  updateTask: (id: string, updates: UpdateTask) => Promise<Task>;
  deleteTask: (id: string) => Promise<void>;
  setFilters: (filters: Partial<TaskFilters>) => void;

  // Tag actions
  fetchTags: () => Promise<void>;
  createTag: (tag: NewTag) => Promise<Tag>;
  updateTag: (id: string, updates: Partial<NewTag>) => Promise<Tag>;
  deleteTag: (id: string) => Promise<void>;

  // Project actions
  assignToProject: (taskId: string, projectId: string | null) => Promise<Task>;
  bulkAssignToProject: (
    taskIds: string[],
    projectId: string | null
  ) => Promise<void>;

  // Auto-scheduling actions
  /** `auto`: run after an edit, which keeps the places that still hold. */
  scheduleAllTasks: (options?: {
    auto?: boolean;
  }) => Promise<SchedulingSummary>;
  triggerScheduleAllTasks: () => Promise<void>;
  notifyScheduleAnimation: () => void;
}

export const useTaskStore = create<TaskState>()(
  persist(
    (set, get) => ({
      tasks: [],
      tags: [],
      filters: {},
      loading: false,
      error: null,
      scheduleAnimationRevision: 0,

      notifyScheduleAnimation: () =>
        set((state) => ({
          scheduleAnimationRevision: state.scheduleAnimationRevision + 1,
        })),

      // Task actions
      fetchTasks: async (options) => {
        set({ loading: true, error: null });
        try {
          const { filters } = get();
          const params = new URLSearchParams();
          if (options?.archived) params.set("archived", "true");

          if (filters.status?.length) {
            filters.status.forEach((s) => params.append("status", s));
          }
          if (filters.tagIds?.length) {
            filters.tagIds.forEach((id) => params.append("tagIds", id));
          }
          if (filters.projectId) {
            params.append("projectId", filters.projectId);
          }
          if (filters.search) {
            params.append("search", filters.search);
          }
          if (filters.energyLevel?.length) {
            filters.energyLevel.forEach((level) =>
              params.append("energyLevel", level)
            );
          }
          if (filters.timePreference?.length) {
            filters.timePreference.forEach((pref) =>
              params.append("timePreference", pref)
            );
          }

          const response = await fetch(`/api/tasks?${params.toString()}`);
          if (!response.ok) throw new Error("Failed to fetch tasks");
          const tasks = await response.json();
          set({ tasks });
        } catch (error) {
          set({ error: error as Error });
        } finally {
          set({ loading: false });
        }
      },

      createTask: async (task: NewTask) => {
        set({ loading: true, error: null });
        const previousTasks = get().tasks;
        const optimisticId = createOptimisticTaskId();
        const version = beginTaskMutation(optimisticId);
        try {
          // Prefill a learned duration for similar tasks when none was set,
          // so new tasks are auto-created with a familiar time budget.
          if (task.duration == null && task.title) {
            const learned = useDurationMemoryStore
              .getState()
              .recall(task.title);
            if (learned) {
              task = { ...task, duration: learned };
            }
          }

          const optimisticTask = buildOptimisticTask(
            task,
            get().tags,
            optimisticId
          );
          set({ tasks: insertOptimisticTask(previousTasks, optimisticTask) });

          const newTask = await enqueueTaskMutation(optimisticId, () =>
            createTaskRequest(task)
          );
          if (isLatestTaskMutation(optimisticId, version)) {
            set((state) => ({
              tasks: reconcileOptimisticTask(
                state.tasks,
                newTask,
                optimisticId
              ),
            }));
          }
          // Reschedule in the background with a status toast so the modal can
          // close immediately and a scheduling failure never blocks (or
          // duplicates) task creation.
          void (async () => {
            const toastId = notify.loading("Recalculating tasks...", {
              className: "recalc-toast",
              closeButton: true,
            });
            try {
              await get().triggerScheduleAllTasks();
            } catch (scheduleError) {
              void logger.error(
                "Background rescheduling failed",
                {
                  error:
                    scheduleError instanceof Error
                      ? scheduleError.message
                      : String(scheduleError),
                },
                LOG_SOURCE
              );
            } finally {
              notify.dismiss(toastId);
            }
          })();
          return newTask;
        } catch (error) {
          if (isLatestTaskMutation(optimisticId, version)) {
            set({ tasks: previousTasks });
          }
          set({ error: error as Error });
          notify.error("Could not create task. Your changes were reverted.");
          throw error;
        } finally {
          set({ loading: false });
        }
      },

      updateTask: async (id: string, updates: UpdateTask) => {
        set({ loading: true, error: null });
        const previousTasks = get().tasks;
        const baseRevision = previousTasks.find(
          (task) => task.id === id
        )?.updatedAt;
        const version = beginTaskMutation(id);
        set({
          tasks: updateOptimisticTask(previousTasks, id, updates, get().tags),
        });
        try {
          const updatedTask = await enqueueTaskMutation(id, () =>
            updateTaskRequest(id, updates, baseRevision)
          );
          if (updatedTask && isLatestTaskMutation(id, version)) {
            set((state) => ({
              tasks:
                updates.isArchived !== undefined
                  ? removeOptimisticTask(state.tasks, id)
                  : reconcileOptimisticTask(state.tasks, updatedTask),
            }));
          }
          if (updatedTask) {
            void get()
              .triggerScheduleAllTasks()
              .catch((scheduleError: unknown) => {
                void logger.error(
                  "Background rescheduling failed",
                  {
                    taskId: id,
                    error:
                      scheduleError instanceof Error
                        ? scheduleError.message
                        : String(scheduleError),
                  },
                  LOG_SOURCE
                );
              });
          }
          return (
            updatedTask ??
            get().tasks.find((task) => task.id === id) ??
            previousTasks.find((task) => task.id === id)!
          );
        } catch (error) {
          if (isLatestTaskMutation(id, version)) {
            set({ tasks: previousTasks });
          }
          set({ error: error as Error });
          notify.error("Could not update task. Your changes were reverted.");
          throw error;
        } finally {
          set({ loading: false });
        }
      },

      deleteTask: async (id: string) => {
        set({ loading: true, error: null });
        const previousTasks = get().tasks;
        const baseRevision = previousTasks.find(
          (task) => task.id === id
        )?.updatedAt;
        const version = beginTaskMutation(id);
        set({ tasks: removeOptimisticTask(previousTasks, id) });
        try {
          const queued = await enqueueTaskMutation(id, () =>
            deleteTaskRequest(id, baseRevision)
          );
          if (!queued) {
            void get()
              .triggerScheduleAllTasks()
              .catch((scheduleError: unknown) => {
                void logger.error(
                  "Background rescheduling failed",
                  {
                    taskId: id,
                    error:
                      scheduleError instanceof Error
                        ? scheduleError.message
                        : String(scheduleError),
                  },
                  LOG_SOURCE
                );
              });
          }
        } catch (error) {
          if (isLatestTaskMutation(id, version)) {
            set({ tasks: previousTasks });
          }
          set({ error: error as Error });
          notify.error("Could not archive task. Your changes were reverted.");
          throw error;
        } finally {
          set({ loading: false });
        }
      },

      setFilters: (filters: Partial<TaskFilters>) => {
        set((state) => ({
          filters: { ...state.filters, ...filters },
        }));
      },

      // Tag actions
      fetchTags: async () => {
        set({ loading: true, error: null });
        try {
          const response = await fetch("/api/tags");
          if (!response.ok) throw new Error("Failed to fetch tags");
          const tags = await response.json();
          set({ tags });
        } catch (error) {
          set({ error: error as Error });
        } finally {
          set({ loading: false });
        }
      },

      createTag: async (tag: NewTag) => {
        set({ loading: true, error: null });
        try {
          const response = await fetch("/api/tags", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(tag),
          });
          if (!response.ok) throw new Error("Failed to create tag");
          const newTag = await response.json();
          set((state) => ({ tags: [...state.tags, newTag] }));
          return newTag;
        } catch (error) {
          set({ error: error as Error });
          throw error;
        } finally {
          set({ loading: false });
        }
      },

      updateTag: async (id: string, updates: Partial<NewTag>) => {
        set({ loading: true, error: null });
        try {
          const response = await fetch(`/api/tags/${id}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(updates),
          });
          if (!response.ok) throw new Error("Failed to update tag");
          const updatedTag = await response.json();
          set((state) => ({
            tags: state.tags.map((tag) => (tag.id === id ? updatedTag : tag)),
          }));
          return updatedTag;
        } catch (error) {
          set({ error: error as Error });
          throw error;
        } finally {
          set({ loading: false });
        }
      },

      deleteTag: async (id: string) => {
        set({ loading: true, error: null });
        try {
          const response = await fetch(`/api/tags/${id}`, {
            method: "DELETE",
          });
          if (!response.ok) throw new Error("Failed to delete tag");
          set((state) => ({
            tags: state.tags.filter((tag) => tag.id !== id),
          }));
        } catch (error) {
          set({ error: error as Error });
          throw error;
        } finally {
          set({ loading: false });
        }
      },

      assignToProject: async (taskId: string, projectId: string | null) => {
        return get().updateTask(taskId, { projectId });
      },

      bulkAssignToProject: async (
        taskIds: string[],
        projectId: string | null
      ) => {
        set({ loading: true, error: null });
        const previousTasks = get().tasks;
        set({
          tasks: taskIds.reduce(
            (tasks, taskId) =>
              updateOptimisticTask(tasks, taskId, { projectId }, get().tags),
            previousTasks
          ),
        });
        try {
          const results = await Promise.all(
            taskIds.map((taskId) => {
              const baseRevision = previousTasks.find(
                (task) => task.id === taskId
              )?.updatedAt;
              return updateTaskRequest(taskId, { projectId }, baseRevision);
            })
          );
          if (results.some((task) => task === null)) return;
          await get().fetchTasks(); // Refresh task list
          await get().triggerScheduleAllTasks();
        } catch (error) {
          set({ tasks: previousTasks });
          set({ error: error as Error });
          throw error;
        } finally {
          set({ loading: false });
        }
      },

      triggerScheduleAllTasks: async () => {
        set({ loading: true, error: null });
        try {
          await get().scheduleAllTasks({ auto: true });
        } catch (error) {
          set({ error: error as Error });
          throw error;
        } finally {
          set({ loading: false });
        }
      },

      // Auto-scheduling actions
      scheduleAllTasks: async (options) => {
        set({ loading: true, error: null });
        try {
          const response = await fetch(
            `/api/tasks/schedule-all${options?.auto ? "?auto=1" : ""}`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "Idempotency-Key": crypto.randomUUID(),
              },
            }
          );
          if (!response.ok) throw new Error("Failed to schedule tasks");
          const initial = (await response.json()) as SchedulingRunResponse;
          const completed = await waitForSchedulingRun(initial);
          await get().fetchTasks();
          get().notifyScheduleAnimation();
          return {
            changedTaskCount: completed.changedTaskCount ?? 0,
            unscheduled: completed.unscheduled ?? [],
          };
        } catch (error) {
          set({ error: error as Error });
          throw error;
        } finally {
          set({ loading: false });
        }
      },
    }),
    {
      name: "task-data-storage",
      partialize: (state) => ({
        tasks: state.tasks,
        tags: state.tags,
      }),
    }
  )
);
