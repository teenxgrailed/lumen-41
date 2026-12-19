import { AutoScheduleSettings, Task } from "@prisma/client";

import { TimeSlot } from "@/types/scheduling";

import { SlotScorer } from "../SlotScorer";
import {
  DAY_FOCUS_WEIGHT,
  type DayFocusMap,
  dayFocusFactor,
  focusGuarded,
  focusLeanDay,
} from "../day-focus-lean";

const settings = {
  bufferMinutes: 15,
  workDays: "[1,2,3,4,5]",
  workHourStart: 9,
  workHourEnd: 17,
  highEnergyStart: null,
  highEnergyEnd: null,
  mediumEnergyStart: null,
  mediumEnergyEnd: null,
  lowEnergyStart: null,
  lowEnergyEnd: null,
} as AutoScheduleSettings;

// Monday 2026-12-21, 10:00 UTC
const slot = (day = 21): TimeSlot => ({
  start: new Date(Date.UTC(2026, 11, day, 10)),
  end: new Date(Date.UTC(2026, 11, day, 11)),
  score: 0,
  conflicts: [],
  energyLevel: null,
  isWithinWorkHours: true,
  hasBufferTime: true,
});

const task = (over: Partial<Task> = {}) =>
  ({
    id: "t",
    title: "Task",
    energyLevel: null,
    energyRequired: "MEDIUM",
    priority: null,
    priorityLevel: "MEDIUM",
    dueDate: null,
    deadline: null,
    hardDeadline: false,
    preferredTime: null,
    projectId: "needt",
    ...over,
  }) as unknown as Task;

const focus: DayFocusMap = new Map([
  ["2026-12-21", ["needt", "resale", "dms"]],
]);
const scorer = (map?: DayFocusMap) =>
  new SlotScorer(settings, new Map(), "UTC", null, map);

describe("dayFocus factor", () => {
  it("is 1.0 / 0.9 / 0.8 for the first three projects and 0.2 for another", () => {
    const f = (projectId: string) =>
      scorer(focus).scoreSlot(slot(), task({ projectId })).factors.dayFocus;
    expect(f("needt")).toBe(1);
    expect(f("resale")).toBe(0.9);
    expect(f("dms")).toBe(0.8);
    expect(f("other")).toBe(0.2);
  });

  it("is neutral without a project, and on a day with no focus", () => {
    const s = scorer(focus);
    expect(
      s.scoreSlot(slot(), task({ projectId: null })).factors.dayFocus
    ).toBe(0.5);
    expect(s.scoreSlot(slot(22), task()).factors.dayFocus).toBe(0.5);
  });

  it("test_deadline_beats_focus: a near, hard or overdue deadline is neutral", () => {
    const s = scorer(focus);
    const other = { projectId: "other" };
    const near = task({ ...other, dueDate: new Date("2026-12-23T12:00:00Z") });
    const far = task({ ...other, dueDate: new Date("2026-12-30T12:00:00Z") });
    const hard = task({
      ...other,
      deadline: new Date("2027-01-30T12:00:00Z"),
      hardDeadline: true,
    });
    const overdue = task({
      ...other,
      dueDate: new Date("2026-12-10T12:00:00Z"),
    });
    expect(s.scoreSlot(slot(), near).factors.dayFocus).toBe(0.5);
    expect(s.scoreSlot(slot(), hard).factors.dayFocus).toBe(0.5);
    expect(s.scoreSlot(slot(), overdue).factors.dayFocus).toBe(0.5);
    expect(s.scoreSlot(slot(), far).factors.dayFocus).toBe(0.2);
  });

  it("the focus day outranks an off day by at most the weighted gap", () => {
    const withFocus = new Map([
      ["2026-12-21", ["needt"]],
      ["2026-12-22", ["resale"]],
    ]);
    const s = scorer(withFocus);
    const monday = s.scoreSlot(slot(21), task()).total;
    const tuesday = s.scoreSlot(slot(22), task()).total;
    expect(monday).toBeGreaterThan(tuesday);
    // the whole factor is worth (1.0 - 0.2) * 1.5 over the summed weights
    expect(monday - tuesday).toBeLessThan((0.8 * DAY_FOCUS_WEIGHT) / 5);
  });

  it("test_flag_off_identical: no map, or an empty one, leaves totals exactly as before", () => {
    const t = task({ dueDate: new Date("2026-12-28T12:00:00Z") });
    const plain = new SlotScorer(settings, new Map(), "UTC").scoreSlot(
      slot(),
      t
    );
    const empty = scorer(new Map()).scoreSlot(slot(), t);
    expect(empty.total).toBe(plain.total);
    expect(empty.factors).toEqual(plain.factors);
    expect(empty.factors).not.toHaveProperty("dayFocus");
  });

  it("test_never_hard_block: a focus-less project still scores above zero", () => {
    const r = scorer(focus).scoreSlot(slot(), task({ projectId: "other" }));
    expect(r.total).toBeGreaterThan(0);
  });
});

describe("focusGuarded / focusLeanDay", () => {
  it("guards a deadline on or within two days after the day", () => {
    expect(focusGuarded({ deadlineKey: null }, "2026-12-21")).toBe(false);
    expect(focusGuarded({ deadlineKey: "2026-12-23" }, "2026-12-21")).toBe(
      true
    );
    expect(focusGuarded({ deadlineKey: "2026-12-24" }, "2026-12-21")).toBe(
      false
    );
    expect(
      focusGuarded(
        { deadlineKey: "2027-03-01", hardDeadline: true },
        "2026-12-21"
      )
    ).toBe(true);
  });

  it("only leans when the own day plans others and a later day plans it", () => {
    const map: DayFocusMap = new Map([
      ["2026-12-21", ["needt"]],
      ["2026-12-23", ["resale"]],
    ]);
    const base = {
      map,
      firstFitDayKey: "2026-12-21",
      projectId: "resale",
      task: { deadlineKey: null },
      fits: () => true,
    };
    expect(focusLeanDay(base)).toBe("2026-12-23");
    expect(focusLeanDay({ ...base, projectId: "needt" })).toBeNull();
    expect(focusLeanDay({ ...base, projectId: null })).toBeNull();
    expect(focusLeanDay({ ...base, fits: () => false })).toBeNull();
    expect(focusLeanDay({ ...base, firstFitDayKey: "2026-12-22" })).toBeNull();
    expect(
      focusLeanDay({ ...base, task: { deadlineKey: "2026-12-22" } })
    ).toBeNull();
    // a planned day more than a week away is out of reach
    const far: DayFocusMap = new Map([
      ["2026-12-21", ["needt"]],
      ["2026-12-30", ["resale"]],
    ]);
    expect(focusLeanDay({ ...base, map: far })).toBeNull();
  });

  it("dayFocusFactor keeps neutral for an empty map", () => {
    expect(
      dayFocusFactor({
        map: new Map(),
        dayKey: "2026-12-21",
        projectId: "x",
        task: { deadlineKey: null },
      })
    ).toBe(0.5);
  });
});
