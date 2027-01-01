import { formatInTimeZone, fromZonedTime } from "@/lib/date-utils";

interface Dates {
  dueDate: Date | null;
  availableFrom: Date | null;
}

/**
 * A day typed or picked in the app is stored twice: in `dueDate`, and as the
 * same instant in `availableFrom`. Nothing else writes that pair: a connected
 * AI's date is a limit and has no `availableFrom`, a habit or a task from the
 * setup has no `dueDate`, and a task made before 2027-01 has the date alone.
 */
export function hasChosenDay(task: Dates): boolean {
  return (
    task.dueDate !== null &&
    task.dueDate !== undefined &&
    task.availableFrom?.getTime() === task.dueDate.getTime()
  );
}

/** That day in the person's zone, or null for every other task. */
export function chosenDay(task: Dates, timeZone: string): string | null {
  if (!hasChosenDay(task)) return null;
  const day = formatInTimeZone(task.dueDate!, timeZone, "yyyy-MM-dd");
  // Midnight where they are: after a move to another zone it is no day's start.
  return fromZonedTime(`${day}T00:00:00`, timeZone).getTime() ===
    task.dueDate!.getTime()
    ? day
    : null;
}

/**
 * What a changed due date does to the pair, for writers that send the due date
 * alone: a move to another day takes it along, a new limit ends it. Undefined
 * leaves the column as it is, which is always so for a task without the pair.
 */
export function pairForPatch(
  current: Dates,
  dueDate: Date | null | undefined,
  as: "day" | "limit"
): Date | null | undefined {
  if (dueDate === undefined || !hasChosenDay(current)) return undefined;
  return as === "day" ? dueDate : null;
}
