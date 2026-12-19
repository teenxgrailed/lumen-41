import { formatInTimeZone } from "date-fns-tz";

import type { DayFocusMap } from "../day-focus-lean";
import {
  CalendarBusyBlock,
  SchedulableTask,
  SchedulingPreferences,
  scheduleTasks,
} from "../engine";

jest.mock("@/lib/prisma", () => ({ prisma: {} }));
jest.mock("@/lib/work-week-server", () => ({ loadWeekHours: jest.fn() }));
jest.mock("@/services/personal-time/service", () => ({
  personalBusyBlocks: jest.fn(),
}));
jest.mock("@/lib/auth/workspace-auth", () => ({
  workspaceDataScopeWhere: jest.fn(),
}));

const ZONE = "Europe/Zurich";
// Monday 2026-12-21 08:00 in Zurich
const NOW = "2026-12-21T07:00:00.000Z";

const prefs = (dayFocus?: DayFocusMap): SchedulingPreferences => ({
  workHours: Object.fromEntries(
    [1, 2, 3, 4, 5].map((d) => [String(d), { start: "09:00", end: "17:00" }])
  ),
  bufferMinutes: 0,
  maxDeepWorkPerDay: 600,
  minBreakMinutes: 0,
  autoRescheduleOnMiss: true,
  enableBodyDoubling: false,
  enableTaskBatching: false,
  hardStopTime: "17:00",
  bufferMultiplier: 1,
  timeZone: ZONE,
  ...(dayFocus ? { dayFocus } : {}),
});

const task = (over: Partial<SchedulableTask> = {}): SchedulableTask => ({
  id: "t",
  title: "Task",
  assigneeId: "u",
  status: "todo",
  createdAt: new Date("2026-12-01T08:00:00.000Z"),
  estimatedMinutes: 60,
  priority: "MEDIUM",
  energyRequired: "MEDIUM",
  projectId: "resale",
  ...over,
});

const day = (
  tasks: SchedulableTask[],
  dayFocus?: DayFocusMap,
  busyBlocks: CalendarBusyBlock[] = []
) =>
  scheduleTasks({
    tasks,
    busyBlocks,
    energyProfile: { windows: [] },
    prefs: prefs(dayFocus),
    now: new Date(NOW),
  }).blocks.map((b) => formatInTimeZone(b.start, ZONE, "yyyy-MM-dd HH:mm"));

const focus: DayFocusMap = new Map([
  ["2026-12-21", ["needt"]],
  ["2026-12-22", ["resale"]],
]);

describe("engine day focus lean", () => {
  it("without focus the task takes the first fit (Monday)", () => {
    expect(day([task()])).toEqual(["2026-12-21 09:00"]);
    expect(day([task()], new Map())).toEqual(["2026-12-21 09:00"]);
  });

  it("leans to the next day that plans its project", () => {
    expect(day([task()], focus)).toEqual(["2026-12-22 09:00"]);
  });

  it("keeps a task whose project the day already plans", () => {
    expect(day([task({ projectId: "needt" })], focus)).toEqual([
      "2026-12-21 09:00",
    ]);
  });

  it("test_never_hard_block: a task with no project, or on a focus-less day, stays", () => {
    expect(day([task({ projectId: null })], focus)).toEqual([
      "2026-12-21 09:00",
    ]);
    const onlyLater: DayFocusMap = new Map([["2026-12-22", ["resale"]]]);
    expect(day([task()], onlyLater)).toEqual(["2026-12-21 09:00"]);
  });

  it("test_never_hard_block: a full target day leaves the first fit", () => {
    const tuesdayFull: CalendarBusyBlock = {
      id: "b",
      title: "Busy",
      start: new Date("2026-12-22T07:00:00.000Z"),
      end: new Date("2026-12-22T17:00:00.000Z"),
      source: "calendar",
    };
    expect(day([task()], focus, [tuesdayFull])).toEqual(["2026-12-21 09:00"]);
  });

  it("test_deadline_beats_focus: a deadline close by or hard stays put", () => {
    expect(
      day([task({ deadline: new Date("2026-12-23T16:00:00.000Z") })], focus)
    ).toEqual(["2026-12-21 09:00"]);
    expect(
      day(
        [
          task({
            deadline: new Date("2027-01-30T16:00:00.000Z"),
            hardDeadline: true,
          }),
        ],
        focus
      )
    ).toEqual(["2026-12-21 09:00"]);
  });

  it("a distant deadline still leans and the block ends before it", () => {
    const deadline = new Date("2026-12-31T16:00:00.000Z");
    const result = scheduleTasks({
      tasks: [task({ deadline })],
      busyBlocks: [],
      energyProfile: { windows: [] },
      prefs: prefs(focus),
      now: new Date(NOW),
    });
    expect(result.blocks).toHaveLength(1);
    expect(
      formatInTimeZone(result.blocks[0].start, ZONE, "yyyy-MM-dd HH:mm")
    ).toBe("2026-12-22 09:00");
    expect(result.blocks[0].end.getTime()).toBeLessThan(deadline.getTime());
  });
});
