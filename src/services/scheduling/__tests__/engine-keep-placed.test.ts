/**
 * `keepPlaced`, the mode of every run nobody asked for: future places that
 * still hold stay, everything else is laid out around them.
 */
import { fromZonedTime } from "@/lib/date-utils";

import {
  type CalendarBusyBlock,
  type SchedulableTask,
  type ScheduleResult,
  type SchedulingPreferences,
  scheduleTasks,
} from "../engine";

jest.mock("@/lib/logger", () => ({
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

const HOUR = 3_600_000;

describe.each(["UTC", "Asia/Tokyo", "America/Los_Angeles", "Europe/Zurich"])(
  "keepPlaced in %s",
  (timeZone) => {
    const at = (day: string, time: string) =>
      fromZonedTime(`${day}T${time}:00`, timeZone);
    const now = at("2027-01-04", "10:00");
    const later = new Date(now.getTime() + HOUR);

    const prefs: SchedulingPreferences = {
      workHours: Object.fromEntries(
        [0, 1, 2, 3, 4, 5, 6].map((day) => [
          String(day),
          { start: "09:00", end: "17:00" },
        ])
      ),
      bufferMinutes: 15,
      maxDeepWorkPerDay: 480,
      minBreakMinutes: 15,
      autoRescheduleOnMiss: true,
      enableBodyDoubling: false,
      enableTaskBatching: true,
      hardStopTime: "17:00",
      bufferMultiplier: 1,
      timeZone,
    };

    const task = (
      id: string,
      extra: Partial<SchedulableTask> = {}
    ): SchedulableTask => ({
      id,
      title: id,
      assigneeId: "u",
      status: "todo",
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, Number(id.slice(1)) || 0)),
      durationMinutes: 60,
      priority: "MEDIUM",
      energyRequired: "MEDIUM",
      ...extra,
    });
    const tasks = Array.from({ length: 12 }, (_, i) => task(`t${i}`));

    const run = (
      list: SchedulableTask[],
      when: Date,
      keepPlaced: boolean,
      busyBlocks: CalendarBusyBlock[] = []
    ) =>
      scheduleTasks({
        tasks: list,
        busyBlocks,
        energyProfile: { windows: [] },
        prefs,
        now: when,
        keepPlaced,
      });

    /** The rows as a written run leaves them. */
    const written = (
      list: SchedulableTask[],
      result: ScheduleResult
    ): SchedulableTask[] =>
      list.map((row) => {
        if (result.keptIds?.includes(row.id)) return row;
        const placed = result.blocks.filter((block) => block.taskId === row.id);
        return {
          ...row,
          placed,
          placedEstimate: row.durationMinutes,
          scheduledStart: placed[0]?.start ?? null,
          scheduledEnd: placed[0]?.end ?? null,
        };
      });

    const startOf = (rows: SchedulableTask[]) =>
      new Map(rows.map((row) => [row.id, row.scheduledStart?.getTime()]));
    const movedBetween = (a: SchedulableTask[], b: SchedulableTask[]) => {
      const after = startOf(b);
      return [...startOf(a)]
        .filter(([id, start]) => after.get(id) !== start)
        .map(([id]) => id);
    };

    const first = written(tasks, run(tasks, now, false));

    it("moves nothing at once, and only what was missed an hour later", () => {
      const again = run(first, now, true);
      expect(again.blocks).toEqual([]);
      expect(again.keptIds).toHaveLength(12);

      // t0 began at 10:00 and was over by 11:00: it was missed.
      const result = run(first, later, true);
      expect(result.blocks.map((block) => block.taskId)).toEqual(["t0"]);
      expect(movedBetween(first, written(first, result))).toEqual(["t0"]);
    });

    it("leaves the task going on now alone", () => {
      const half = new Date(now.getTime() + HOUR / 2);
      expect(run(first, half, true).keptIds).toContain("t0");
    });

    it("a new meeting moves only what is under it", () => {
      const under = first[3];
      const meeting: CalendarBusyBlock = {
        id: "m",
        title: "m",
        start: under.scheduledStart!,
        end: under.scheduledEnd!,
        source: "calendar",
      };
      const next = written(first, run(first, now, true, [meeting]));
      expect(movedBetween(first, next)).toEqual(["t3"]);
    });

    it("a new task moves no other", () => {
      const list = [...first, task("t99")];
      const result = run(list, now, true);
      expect(result.blocks.map((block) => block.taskId)).toEqual(["t99"]);
    });

    it("a task that would miss its Deadline moves as few as it takes", () => {
      // Due tonight, and today is full.
      const urgent = task("t50", {
        deadline: at("2027-01-04", "17:00"),
        durationMinutes: 60,
      });
      const result = run([...first, urgent], now, true);
      const next = written([...first, urgent], result);
      const mine = result.blocks.find((block) => block.taskId === "t50")!;
      expect(mine.end.getTime()).toBeLessThanOrEqual(
        urgent.deadline!.getTime()
      );
      expect(result.atRisk).toEqual([]);
      expect(movedBetween(first, next)).toHaveLength(1);
    });

    it("does not move a task that has a Deadline of its own", () => {
      const dated = first.map((row) => ({
        ...row,
        deadline: at("2027-01-30", "17:00"),
      }));
      const urgent = task("t50", { deadline: at("2027-01-04", "17:00") });
      const result = run([...dated, urgent], now, true);
      expect(result.keptIds).toHaveLength(12);
      expect(result.atRisk?.map((row) => row.taskId)).toEqual(["t50"]);
    });

    it("keeps a split task whole, or lays it out again whole", () => {
      const list = [task("t1", { durationMinutes: 120, maxChunkMinutes: 60 })];
      // Before it starts: a task going on now is left alone whatever comes.
      const early = at("2027-01-04", "09:00");
      const split = written(list, run(list, now, false));
      expect(split[0].placed).toHaveLength(2);
      expect(run(split, early, true).keptIds).toEqual(["t1"]);
      const second = split[0].placed![1];
      const result = run(split, early, true, [
        {
          id: "m",
          title: "m",
          start: second.start,
          end: second.end,
          source: "calendar",
        },
      ]);
      expect(result.keptIds).toEqual([]);
      expect(result.blocks).toHaveLength(2);
    });

    it("gives up a place that no longer holds", () => {
      const replaced = (change: Partial<SchedulableTask>) =>
        !run(
          first.map((row) => (row.id === "t2" ? { ...row, ...change } : row)),
          now,
          true
        ).keptIds!.includes("t2");
      expect(replaced({ durationMinutes: 90 })).toBe(true);
      expect(replaced({ availableFrom: at("2027-01-06", "09:00") })).toBe(true);
      // No place can end by then: moving would gain nothing.
      expect(replaced({ deadline: at("2027-01-04", "10:30") })).toBe(false);
      expect(replaced({ chosenDay: "2027-01-06" })).toBe(true);
      expect(replaced({ dependsOnId: "t11" })).toBe(true);
      expect(replaced({ dependsOnId: "t0" })).toBe(false);
    });

    it("gives up a place outside changed hours", () => {
      const result = scheduleTasks({
        tasks: first,
        busyBlocks: [],
        energyProfile: { windows: [] },
        prefs: {
          ...prefs,
          flexibleHoursOverrides: [
            { date: "2027-01-04", kind: "STOP_EARLY", endTime: "12:00" },
          ],
        },
        now,
        keepPlaced: true,
      });
      for (const row of first) {
        const stays = result.keptIds!.includes(row.id);
        const today =
          row.scheduledStart! < at("2027-01-05", "00:00") &&
          row.scheduledEnd! > at("2027-01-04", "12:00");
        expect(stays).toBe(!today);
      }
    });

    it("a change of the learned ratio moves nothing", () => {
      for (const learnedDurationRatio of [0.5, 1.2, 2]) {
        const result = scheduleTasks({
          tasks: first,
          busyBlocks: [],
          energyProfile: { windows: [] },
          prefs: { ...prefs, learnedDurationRatio },
          now,
          keepPlaced: true,
        });
        expect(result.blocks).toEqual([]);
      }
    });

    it("a changed estimate moves that task alone", () => {
      const edited = first.map((row) =>
        row.id === "t4" ? { ...row, durationMinutes: 45 } : row
      );
      const result = run(edited, now, true);
      expect(result.blocks.map((block) => block.taskId)).toEqual(["t4"]);
    });

    it("looks no further for a task that nothing could save", () => {
      const hopeless = task("t50", {
        deadline: at("2027-01-04", "10:30"),
        durationMinutes: 60,
      });
      const result = run([...first, hopeless], now, true);
      expect(result.keptIds).toHaveLength(12);
      expect(result.atRisk?.map((row) => row.taskId)).toEqual(["t50"]);
    });

    it("does not save one task by making another late", () => {
      // t1 is gone, so there is one gap, at 11:15. t60 takes it, on time.
      // t61 could have the place of t2 if t2, marked ASAP, moved: but it
      // would move into that gap. t3 moves instead.
      const rows = first
        .filter((row) => row.id !== "t1")
        .map((row) =>
          row.id === "t2" ? { ...row, priority: "URGENT" as const } : row
        );
      const early = task("t60", {
        deadline: at("2027-01-04", "12:30"),
        hardDeadline: true,
      });
      const other = task("t61", { deadline: at("2027-01-04", "17:00") });
      const result = run([...rows, early, other], now, true);
      expect(result.atRisk).toEqual([]);
      expect(result.unscheduled).toEqual([]);
      expect(result.keptIds).toContain("t2");
      expect(result.keptIds).not.toContain("t3");
    });

    it("lays everything out again when the person asks", () => {
      const result = run(first, later, false);
      expect(result.keptIds).toBeUndefined();
      expect(
        movedBetween(first, written(first, result)).length
      ).toBeGreaterThan(1);
    });
  }
);

describe.each(["UTC", "Asia/Tokyo", "America/Los_Angeles", "Europe/Zurich"])(
  "keepPlaced with deadlines that cannot be met, in %s",
  (timeZone) => {
    const at = (day: string, time: string) =>
      fromZonedTime(`${day}T${time}:00`, timeZone);
    const prefs: SchedulingPreferences = {
      workHours: Object.fromEntries(
        [0, 1, 2, 3, 4, 5, 6].map((day) => [
          String(day),
          { start: "09:00", end: "17:00" },
        ])
      ),
      bufferMinutes: 15,
      maxDeepWorkPerDay: 480,
      minBreakMinutes: 15,
      autoRescheduleOnMiss: true,
      enableBodyDoubling: false,
      enableTaskBatching: true,
      hardStopTime: "17:00",
      bufferMultiplier: 1,
      timeZone,
    };
    const task = (
      id: string,
      i: number,
      extra: Partial<SchedulableTask> = {}
    ): SchedulableTask => ({
      id,
      title: id,
      assigneeId: "u",
      status: "todo",
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
      durationMinutes: 30,
      priority: "MEDIUM",
      energyRequired: "MEDIUM",
      ...extra,
    });
    const run = (list: SchedulableTask[], now: Date, keepPlaced = true) =>
      scheduleTasks({
        tasks: list,
        busyBlocks: [],
        energyProfile: { windows: [] },
        prefs,
        now,
        keepPlaced,
      });
    const written = (list: SchedulableTask[], result: ScheduleResult) =>
      list.map((row) => {
        if (result.keptIds?.includes(row.id)) return row;
        const placed = result.blocks.filter((block) => block.taskId === row.id);
        return {
          ...row,
          placed,
          placedEstimate: row.durationMinutes,
          scheduledStart: placed[0]?.start ?? null,
          scheduledEnd: placed[0]?.end ?? null,
        };
      });
    const morning = at("2027-01-04", "09:00");

    /** An hour later only what was over by then is laid out again. */
    const onlyMissedMoves = (list: SchedulableTask[]) => {
      const first = written(list, run(list, morning, false));
      const hourOn = new Date(morning.getTime() + 3_600_000);
      const result = run(first, hourOn);
      const over = first
        .filter((row) => row.placed!.every((span) => span.end <= hourOn))
        .map((row) => row.id);
      expect(over.length).toBeGreaterThan(0);
      expect(result.blocks.map((block) => block.taskId).sort()).toEqual(
        over.sort()
      );
      return { first, result };
    };

    it("30 overdue tasks and 20 ahead: only the missed move", () => {
      onlyMissedMoves([
        ...Array.from({ length: 30 }, (_, i) =>
          task(`old${i}`, i, { deadline: at("2026-12-20", "12:00") })
        ),
        ...Array.from({ length: 20 }, (_, i) => task(`new${i}`, 30 + i)),
      ]);
    });

    it("days chosen in the past: only the missed move", () => {
      onlyMissedMoves(
        Array.from({ length: 30 }, (_, i) =>
          task(`day${i}`, i, { chosenDay: "2026-12-20" })
        )
      );
    });

    it("a deadline still ahead that there is no room for: they stay", () => {
      onlyMissedMoves(
        Array.from({ length: 30 }, (_, i) =>
          task(`full${i}`, i, { deadline: at("2027-01-04", "17:00") })
        )
      );
    });

    it("a chosen day still ahead with no room left on it: they stay", () => {
      onlyMissedMoves(
        Array.from({ length: 30 }, (_, i) =>
          task(`today${i}`, i, { chosenDay: "2027-01-04" })
        )
      );
    });

    it("moves a late task when moving gets it in on time", () => {
      const list = [task("a", 0), task("b", 1)];
      const first = written(list, run(list, morning, false));
      // b now has a Deadline before its place, and a has left room for it.
      const due = first[1].scheduledStart!;
      const changed = [{ ...first[1], deadline: due }];
      const result = run(changed, morning);
      expect(result.blocks[0].end.getTime()).toBeLessThanOrEqual(due.getTime());
    });

    it("says why a place was given up", () => {
      const list = [task("a", 0)];
      const first = written(list, run(list, morning, false));
      const result = run(
        [{ ...first[0], durationMinutes: 60 }],
        at("2027-01-04", "08:00")
      );
      expect(result.rejected).toEqual({ a: "estimate" });
    });
  }
);
