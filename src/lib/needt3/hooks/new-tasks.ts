"use client";

import { NEW_TASKS_PREF, type NewTasksMode, newTasksMode } from "../new-tasks";
import { useSetPref, useSettings } from "./settings";

/**
 * The person's "New tasks" choice. `set` writes it (`PATCH /api/user-settings`
 * with `{ prefs: { newTasks } }`); it changes new tasks only.
 */
export function useNewTasksMode() {
  const settings = useSettings();
  const setPref = useSetPref();
  return {
    loaded: Boolean(settings.data),
    mode: newTasksMode(settings.data?.prefs),
    set: (mode: NewTasksMode) => setPref(NEW_TASKS_PREF, mode),
  };
}
