import { formatInTimeZone } from "date-fns-tz";

import type { Chronotype } from "@/lib/needt3/chronotype";

import {
  CalendarBusyBlock,
  SchedulableTask,
  SchedulingPreferences,
  scheduleTasks,
} from "../engine";

jest.mock("@/lib/prisma", () => ({ prisma: {} }));

const ZONE = "Europe/Zurich";
// Monday 2026-12-21 08:00 in Zurich
const NOW = "2026-12-21T07:00:00.000Z";

const prefs = (chronotype?: Chronotype): SchedulingPreferences => ({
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
  ...(chronotype ? { chronotype } : {}),
});

const task = (over: Partial<SchedulableTask> = {}): SchedulableTask => ({
  id: "t",
  title: "Task",
  assigneeId: "u",
  status: "todo",
  createdAt: new Date("2026-12-01T08:00:00.000Z"),
  estimatedMinutes: 60,
  priority: "MEDIUM",
  energyRequired: "HIGH",
  ...over,
});

const run = (
  tasks: SchedulableTask[],
  chronotype?: Chronotype,
  busyBlocks: CalendarBusyBlock[] = []
) =>
  Object.fromEntries(
    scheduleTasks({
      tasks,
      busyBlocks,
      energyProfile: { windows: [] },
      prefs: prefs(chronotype),
      now: new Date(NOW),
    }).blocks.map((b) => [
      `${b.taskId}${b.chunkCount > 1 ? `:${b.chunkIndex}` : ""}`,
      formatInTimeZone(b.start, ZONE, "dd HH:mm"),
    ])
  );

const busy = (from: string, to: string): CalendarBusyBlock => ({
  id: "b",
  title: "Busy",
  start: new Date(`2026-12-21T${from}:00+01:00`),
  end: new Date(`2026-12-21T${to}:00+01:00`),
  source: "calendar",
});

describe("engine energy lean", () => {
  it("changes where a heavy and a light task land, by chronotype", () => {
    const heavy = [task()];
    const light = [task({ energyRequired: "LOW" })];
    expect(run(heavy)).toEqual({ t: "21 09:00" });
    expect(run(heavy, "owl")).toEqual({ t: "21 15:00" });
    expect(run(heavy, "lark")).toEqual({ t: "21 09:00" });
    expect(run(heavy, "neutral")).toEqual({ t: "21 09:00" });
    expect(run(light)).toEqual({ t: "21 09:00" });
    expect(run(light, "owl")).toEqual({ t: "21 13:00" });
    expect(run(light, "lark")).toEqual({ t: "21 12:00" });
    expect(run(light, "neutral")).toEqual({ t: "21 13:00" });
  });

  it("leaves a task with the default energy alone", () => {
    expect(run([task({ energyRequired: "MEDIUM" })], "owl")).toEqual({
      t: "21 09:00",
    });
  });

  it("never moves a task to another day", () => {
    // Today's evening is taken: the heavy task stays at its first fit.
    expect(run([task()], "owl", [busy("15:00", "17:00")])).toEqual({
      t: "21 09:00",
    });
    // Two good hours in the working day: the third heavy task keeps today.
    const three = ["a", "b", "c"].map((id) => task({ id }));
    expect(run(three, "owl")).toEqual({
      a: "21 15:00",
      b: "21 16:00",
      c: "21 09:00",
    });
  });

  it("leaves hard deadlines, split tasks and blockers where they were", () => {
    const hard = task({
      hardDeadline: true,
      deadline: new Date("2026-12-30T16:00:00.000Z"),
    });
    expect(run([hard], "owl")).toEqual({ t: "21 09:00" });
    const split = task({ estimatedMinutes: 120, maxChunkMinutes: 60 });
    expect(run([split], "owl")).toEqual(run([split]));
    const chain = [
      task({ id: "first" }),
      task({
        id: "second",
        energyRequired: "MEDIUM",
        dependencyIds: ["first"],
      }),
    ];
    expect(run(chain, "owl")).toEqual(run(chain));
  });

  it("keeps a due date: the later hour is still before it", () => {
    const due = task({ deadline: new Date("2026-12-21T13:00:00+01:00") });
    expect(run([due], "owl")).toEqual({ t: "21 09:00" });
  });
});
