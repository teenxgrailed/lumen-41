import {
  type SchedulableTask,
  type SchedulingPreferences,
  scheduleTasks,
} from "../engine";

/**
 * A new account on a Friday morning: the setup wrote two ready-made tasks for
 * "mornings", the person adds one of their own, and a ready-made one left for
 * Monday with the whole afternoon free (found 2027-01-01).
 */
const week = (start: string, end: string) =>
  Object.fromEntries([1, 2, 3, 4, 5].map((d) => [String(d), { start, end }]));
const prefs: SchedulingPreferences = {
  timeZone: "Europe/Zurich",
  workHours: week("09:00", "18:00"),
  defaultScheduleId: "day",
  workHoursBySchedule: {
    day: week("09:00", "18:00"),
    mornings: week("09:00", "12:00"),
  },
  bufferMinutes: 10,
  minBreakMinutes: 10,
  maxDeepWorkPerDay: 180,
  autoRescheduleOnMiss: true,
  enableBodyDoubling: false,
  enableTaskBatching: true,
  hardStopTime: "18:00",
  bufferMultiplier: 1.3,
};
const NOW = new Date("2027-01-01T07:45:00.000Z");

const task = (over: Partial<SchedulableTask>): SchedulableTask => ({
  id: "t",
  title: "t",
  assigneeId: "u",
  status: "todo",
  createdAt: new Date("2027-01-01T07:39:00.000Z"),
  estimatedMinutes: 30,
  priority: "MEDIUM",
  energyRequired: "MEDIUM",
  ...over,
});
const report = task({
  id: "report",
  estimatedMinutes: 60,
  priority: "HIGH",
  scheduleId: "mornings",
});
const emails = task({
  id: "emails",
  priority: "HIGH",
  scheduleId: "mornings",
});
const own = task({
  id: "own",
  deadline: new Date("2026-12-31T23:00:00.000Z"),
});
const starts = (
  tasks: SchedulableTask[],
  hint: string | null,
  lunchUntil = "2027-01-01T12:00:00.000Z"
) => {
  const { blocks } = scheduleTasks({
    tasks: tasks.map((each) =>
      each.scheduleId ? { ...each, wholeDayScheduleId: hint } : each
    ),
    busyBlocks: [
      {
        id: "lunch",
        title: "Lunch",
        start: new Date("2027-01-01T11:00:00.000Z"),
        end: new Date(lunchUntil),
        source: "calendar",
      },
    ],
    energyProfile: { windows: [] },
    prefs,
    now: NOW,
  });
  return Object.fromEntries(
    blocks.map((b) => [b.taskId, b.start.toISOString().slice(0, 16)])
  );
};

describe("a part of the day that is a hint", () => {
  it("keeps every task on Friday when the person adds their own", () => {
    const placed = starts([report, emails, own], "day");
    for (const id of ["report", "emails", "own"])
      expect(placed[id]).toMatch(/^2027-01-01/);
    // The afternoon, after lunch.
    expect([placed.report, placed.emails].sort()[1]).toMatch(/T12:|T13:/);
  });

  it("changes nothing while the part has room", () => {
    expect(starts([report, emails], "day")).toEqual(
      starts([report, emails], null)
    );
  });

  it("hours the person chose still hold: the task waits for the next morning", () => {
    const placed = starts([report, emails, own], null);
    expect(Object.values(placed).some((at) => at > "2027-01-02")).toBe(true);
  });

  it("with the whole day taken it goes to the next working morning", () => {
    expect(
      starts([report, emails, own], "day", "2027-01-01T17:00:00.000Z")
    ).toEqual(starts([report, emails, own], null, "2027-01-01T17:00:00.000Z"));
  });
});
