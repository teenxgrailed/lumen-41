import { ONBOARDING_SOURCE, scheduleName } from "@/lib/onboarding/plan";

/**
 * The setup's ready-made work tasks come with a part of the day ("Work
 * mornings") the person was never asked about: a hint, so the rest of the
 * working day is open to them too. Hours are matched by the name the setup
 * gives them; renamed ones are the person's own and stay as they are.
 */
export function wholeDayOfHints(
  schedules: ReadonlyArray<{ id: string; name: string; isDefault: boolean }>
): (task: {
  source: string | null;
  scheduleId: string | null;
}) => string | null {
  const whole = schedules.find((schedule) => schedule.isDefault)?.id ?? null;
  const parts = new Set<string>(
    (["m", "a", "e"] as const).map((part) => scheduleName("work", part))
  );
  const hints = new Set(
    schedules
      .filter((schedule) => parts.has(schedule.name))
      .map((schedule) => schedule.id)
  );
  return (task) =>
    task.source === ONBOARDING_SOURCE &&
    task.scheduleId &&
    hints.has(task.scheduleId)
      ? whole
      : null;
}
