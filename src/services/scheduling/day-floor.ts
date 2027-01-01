import { fromZonedTime } from "@/lib/date-utils";

import { wholeDay } from "./engine";

/**
 * A day picked in the app is the day to do the task on: never before it. The
 * app stores that day twice, in `dueDate` and as its start in `availableFrom`.
 * A date from a connected AI or the API is a limit ("by Friday") and has no
 * `availableFrom`, so the scheduler may use the days before it.
 */
export function dayFloor(
  task: {
    dueDate: Date | null;
    deadline: Date | null;
    availableFrom: Date | null;
  },
  timeZone: string
): { availableFrom: Date | null; plannedDay: boolean } {
  const { availableFrom, dueDate } = task;
  const as = { availableFrom, plannedDay: false };
  if (!availableFrom || !dueDate) return as;
  const from = wholeDay(availableFrom, timeZone);
  const due = wholeDay(dueDate, timeZone);
  if (!from || !due || from < due) return as;
  return {
    // Also when something moved the day earlier and left the floor behind.
    availableFrom: fromZonedTime(`${due}T00:00:00`, timeZone),
    // A deadline of its own is still a limit.
    plannedDay: !task.deadline,
  };
}
