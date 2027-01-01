/**
 * A task with hours of its own ("Evenings") is placed in them even where they
 * pass the end of the working day. Tasks without their own hours are placed
 * exactly as before.
 */
import {
  EnergyProfile,
  SchedulableTask,
  SchedulingPreferences,
  scheduleTasks,
} from "../engine";

const day = (start: string, end: string) =>
  Object.fromEntries(
    ["0", "1", "2", "3", "4", "5", "6"].map((d) => [d, { start, end }])
  );

const prefs: SchedulingPreferences = {
  workHours: day("09:00", "17:00"),
  defaultScheduleId: "work",
  workHoursBySchedule: {
    work: Object.fromEntries(
      Object.entries(day("09:00", "17:00")).map(([d, w]) => [d, [w]])
    ),
    evenings: Object.fromEntries(
      Object.entries(day("18:00", "21:00")).map(([d, w]) => [d, [w]])
    ),
  },
  bufferMinutes: 0,
  maxDeepWorkPerDay: 600,
  minBreakMinutes: 0,
  autoRescheduleOnMiss: true,
  enableBodyDoubling: false,
  enableTaskBatching: false,
  // The end of the working day.
  hardStopTime: "18:00",
  bufferMultiplier: 1,
  timeZone: "UTC",
};

const energyProfile: EnergyProfile = { windows: [] };

function task(id: string, over: Partial<SchedulableTask> = {}) {
  return {
    id,
    title: id,
    assigneeId: "u",
    status: "todo",
    createdAt: new Date("2027-01-01T08:00:00.000Z"),
    estimatedMinutes: 60,
    priority: "MEDIUM",
    energyRequired: "MEDIUM",
    ...over,
  } as SchedulableTask;
}

const now = new Date("2027-01-04T07:00:00.000Z");

const place = (tasks: SchedulableTask[]) =>
  Object.fromEntries(
    scheduleTasks({
      tasks,
      busyBlocks: [],
      energyProfile,
      prefs,
      now,
    }).blocks.map((block) => [
      block.taskId,
      `${block.start.toISOString().slice(8, 16)}-${block.end.toISOString().slice(11, 16)}`,
    ])
  );

describe("hours of a task's own past the end of the day", () => {
  it("places the task in them", () => {
    expect(place([task("e", { scheduleId: "evenings" })])).toEqual({
      e: "04T18:00-19:00",
    });
  });

  it("keeps the end of the day for the working hours, named or not", () => {
    const long = { estimatedMinutes: 480 };
    const placed = place([
      task("unnamed", long),
      task("named", { ...long, scheduleId: "work" }),
    ]);
    for (const slot of Object.values(placed)) {
      expect(slot.slice(-5) <= "18:00").toBe(true);
    }
    expect(Object.keys(placed)).toHaveLength(2);
  });

  it("does not move a task without its own hours by a minute", () => {
    const others = [task("a"), task("b"), task("c")];
    const alone = place(others);
    const beside = place([...others, task("e", { scheduleId: "evenings" })]);
    expect({ a: beside.a, b: beside.b, c: beside.c }).toEqual(alone);
  });
});
