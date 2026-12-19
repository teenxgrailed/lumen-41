import type {
  FocusDay,
  FocusProject,
  FocusProposal,
} from "@/lib/needt3/day-focus";
import type { V3Task } from "@/lib/needt3/map";

import {
  type Mark,
  cellAria,
  cellName,
  clusterOf,
  dayMarks,
  dayTasks,
  monthGrid,
  moveDraft,
  needsConfirm,
  panelAction,
  projectRows,
  relOf,
  rotationKey,
  shiftMonth,
  summaryLine,
  toggleDraft,
  visibleRange,
  weekRange,
  weekStartOf,
} from "../week-project-model";

const TODAY = "2026-12-19"; // Saturday
const p = (id: string, name = id): FocusProject => ({
  id,
  name,
  color: null,
  icon: null,
  coverUrl: null,
});
const NEEDT = p("needt", "Needt");
const DMS = p("dms", "Demesures");
const RES = p("resale", "Resale");
const DE = p("de", "German B1");
const PH = p("photo", "Photography");
const day = (date: string, over: Partial<FocusDay> = {}): FocusDay => ({
  date,
  planned: [],
  worked: [],
  proposed: [],
  ...over,
});
const plan = (...ps: FocusProject[]) =>
  ps.map((project) => ({ project, source: "manual" as const }));
const sug = (project: FocusProject, by = "claude"): FocusProposal => ({
  id: `sg-${project.id}`,
  project,
  note: "4 open Resale tasks, none planned yet.",
  by,
});
const kinds = (ms: Mark[]) => ms.map((m) => `${m.project.id}:${m.kind}`);

describe("dayMarks", () => {
  it("a past day shows what was worked on, not what was planned", () => {
    const d = day("2026-12-17", {
      worked: [DMS, NEEDT],
      planned: plan(RES),
    });
    expect(kinds(dayMarks(d, TODAY))).toEqual(["dms:worked", "needt:worked"]);
  });
  it("a past day with only a plan shows it as not confirmed", () => {
    const d = day("2026-12-16", { planned: plan(RES) });
    expect(kinds(dayMarks(d, TODAY))).toEqual(["resale:unconfirmed"]);
    expect(needsConfirm(d, TODAY)).toBe(true);
  });
  it("today shows worked first, then the planned ones not yet worked", () => {
    const d = day(TODAY, { worked: [DE], planned: plan(PH, DE) });
    expect(kinds(dayMarks(d, TODAY))).toEqual(["de:worked", "photo:planned"]);
  });
  it("today with nothing worked yet shows the plan", () => {
    expect(kinds(dayMarks(day(TODAY, { planned: plan(PH) }), TODAY))).toEqual([
      "photo:planned",
    ]);
  });
  it("a future day shows the plan only, never a worked row", () => {
    const d = day("2026-12-22", { worked: [NEEDT], planned: plan(DMS) });
    expect(kinds(dayMarks(d, TODAY))).toEqual(["dms:planned"]);
  });
  it("a proposal is drawn only when nothing is decided, as suggest", () => {
    const open = day("2026-12-20", { proposed: [sug(RES)] });
    const ms = dayMarks(open, TODAY);
    expect(kinds(ms)).toEqual(["resale:suggest"]);
    expect(ms[0].by).toBe("claude");
    const set = day("2026-12-20", {
      planned: plan(NEEDT),
      proposed: [sug(RES)],
    });
    expect(kinds(dayMarks(set, TODAY))).toEqual(["needt:planned"]);
  });
  it("a past day never shows a suggestion", () => {
    expect(
      dayMarks(day("2026-12-10", { proposed: [sug(RES)] }), TODAY)
    ).toEqual([]);
  });
  it("leaves out a project the person cannot see", () => {
    const d = day("2026-12-17", { worked: [DMS, NEEDT] });
    expect(kinds(dayMarks(d, TODAY, new Set(["needt"])))).toEqual([
      "needt:worked",
    ]);
  });
});

describe("clusterOf and cellName", () => {
  const marks = (...ps: FocusProject[]): Mark[] =>
    ps.map((project) => ({ project, kind: "worked" as const }));
  it("shows up to the cap, then turns the last slot into +N", () => {
    expect(clusterOf(marks(NEEDT, DMS, RES), 3)).toMatchObject({ more: 0 });
    const c = clusterOf(marks(DMS, NEEDT, RES, DE, PH), 3);
    expect(c.shown.map((m) => m.project.id)).toEqual(["dms", "needt"]);
    expect(c.more).toBe(3);
    expect(clusterOf(marks(DMS, NEEDT), 2).more).toBe(0);
    const m = clusterOf(marks(DMS, NEEDT, RES), 2);
    expect(m.shown).toHaveLength(1);
    expect(m.more).toBe(2);
  });
  it("names a cell: first project and how many more, Suggested, Open", () => {
    expect(cellName(marks(NEEDT)).text).toBe("Needt");
    expect(cellName(marks(NEEDT, RES)).text).toBe("Needt +1");
    expect(cellName([]).text).toBe("Open");
    expect(cellName([{ project: RES, kind: "suggest" }])).toEqual({
      text: "Suggested",
      none: true,
    });
  });
});

describe("summaryLine", () => {
  it("uses singular and plural forms", () => {
    expect(summaryLine(TODAY, TODAY, 1, 3)).toBe("Today · 1 event and 3 tasks");
    expect(summaryLine("2026-12-17", TODAY, 2, 4)).toBe(
      "Thu 17 · 2 events and 4 tasks"
    );
    expect(summaryLine("2026-12-21", TODAY, 0, 1)).toBe(
      "Mon 21 · 0 events and 1 task"
    );
    expect(summaryLine("2026-12-20", TODAY, 0, 0)).toBe(
      "Sun 20 · No events and no tasks"
    );
  });
});

describe("cellAria", () => {
  it("names weekday, date, projects and the task count", () => {
    const d = day("2026-12-17", {
      worked: [DMS, NEEDT],
      planned: plan(RES),
      counts: { events: 2, tasks: 4 },
    });
    const text = cellAria(d, dayMarks(d, TODAY), TODAY);
    expect(text).toBe(
      "Thursday 17 December: worked on Demesures, Needt; 4 tasks"
    );
  });
  it("says planned, today and no focus", () => {
    const d = day(TODAY, { planned: plan(PH) });
    expect(cellAria(d, dayMarks(d, TODAY), TODAY)).toBe(
      "Saturday 19 December, today: planned Photography"
    );
    expect(cellAria(day("2026-12-24"), [], TODAY)).toBe(
      "Thursday 24 December: no focus"
    );
  });
});

describe("weeks and months", () => {
  it("starts the week on the setting", () => {
    expect(weekStartOf(TODAY, "monday")).toBe("2026-12-14");
    expect(weekStartOf(TODAY, "sunday")).toBe("2026-12-13");
    expect(weekStartOf("2026-12-20", "monday")).toBe("2026-12-14");
    expect(weekStartOf("2026-12-20", "sunday")).toBe("2026-12-20");
  });
  it("writes the range", () => {
    expect(weekRange("2026-12-14")).toBe("14–20 Dec");
    expect(weekRange("2026-12-28")).toBe("28 Dec – 3 Jan");
  });
  it("builds whole weeks for a month", () => {
    const g = monthGrid("2026-12-19", "monday");
    expect(g.every((r) => r.length === 7)).toBe(true);
    expect(g[0][0].date).toBe("2026-11-30");
    expect(g[0][0].other).toBe(true);
    expect(g[0][1]).toEqual({ date: "2026-12-01", other: false });
    expect(g[g.length - 1][6].date).toBe("2027-01-03");
    expect(visibleRange(true, TODAY, "monday")).toEqual({
      from: "2026-11-30",
      to: "2027-01-03",
    });
    expect(visibleRange(false, TODAY, "monday")).toEqual({
      from: "2026-12-14",
      to: "2026-12-20",
    });
  });
  it("shifts a month across a year", () => {
    expect(shiftMonth("2026-12-19", 1)).toBe("2027-01-01");
    expect(shiftMonth("2026-01-05", -1)).toBe("2025-12-01");
  });
  it("relOf and rotationKey", () => {
    expect(relOf("2026-12-18", TODAY)).toBe("past");
    expect(relOf(TODAY, TODAY)).toBe("today");
    expect(relOf("2026-12-20", TODAY)).toBe("future");
    expect(rotationKey(TODAY)).toBe("6");
    expect(rotationKey("2026-12-20")).toBe("7");
  });
});

const task = (over: Partial<V3Task>): V3Task =>
  ({
    id: "t",
    title: "t",
    done: false,
    dueDate: null,
    scheduledStart: null,
    projectId: null,
    ...over,
  }) as V3Task;

describe("dayTasks and projectRows", () => {
  const tasks = [
    task({ id: "a", projectId: "resale", dueDate: TODAY }),
    task({ id: "b", projectId: "photo", dueDate: TODAY }),
    task({ id: "c", projectId: "photo", scheduledStart: `${TODAY}T11:00` }),
    task({ id: "d", dueDate: "2026-12-20" }),
    task({ id: "e", dueDate: "2026-12-10" }),
    task({
      id: "f",
      projectId: "dms",
      done: true,
      dueDate: "2026-12-17",
      completedAt: "2026-12-17T10:00",
    }),
    task({
      id: "g",
      projectId: "needt",
      done: true,
      completedAt: "2026-12-17T11:00",
    }),
    task({ id: "h", projectId: "dms", noSlot: true, dueDate: TODAY }),
  ];
  it("lists the day's open tasks, the day's main project first", () => {
    const ids = dayTasks(tasks, TODAY, TODAY, ["photo"]).map((t) => t.id);
    expect(ids).toEqual(["b", "c", "a"]);
  });
  it("today also lists what was completed today", () => {
    const done = task({
      id: "z",
      projectId: "de",
      done: true,
      completedAt: `${TODAY}T08:00`,
    });
    const ids = dayTasks([...tasks, done], TODAY, TODAY, ["de"]).map(
      (t) => t.id
    );
    expect(ids[0]).toBe("z");
    expect(ids).toHaveLength(4);
  });
  it("leaves out overdue, unplaced and other days", () => {
    const ids = dayTasks(tasks, TODAY, TODAY, []).map((t) => t.id);
    expect(ids).not.toContain("e");
    expect(ids).not.toContain("d");
    expect(ids).not.toContain("h");
  });
  it("a past day lists what was completed on it", () => {
    expect(
      dayTasks(tasks, "2026-12-17", TODAY, ["dms"]).map((t) => t.id)
    ).toEqual(["f", "g"]);
  });
  it("counts done tasks of a worked project and flags a plan not worked", () => {
    const d = day("2026-12-17", { worked: [DMS], planned: plan(RES) });
    const r = projectRows(d, tasks, TODAY);
    expect(r.worked.map((x) => `${x.project.id}|${x.meta}`)).toEqual([
      "dms|1 task done",
    ]);
    expect(r.planned.map((x) => `${x.project.id}|${x.meta}`)).toEqual([
      "resale|Not worked on",
    ]);
  });
  it("today: planned rows count open tasks; a worked one is not listed twice", () => {
    const d = day(TODAY, { worked: [DE], planned: plan(PH, DE) });
    const r = projectRows(d, tasks, TODAY);
    expect(r.planned.map((x) => `${x.project.id}|${x.meta}`)).toEqual([
      "photo|2 tasks",
    ]);
    expect(r.worked).toHaveLength(1);
  });
  it("a future day lists planned rows only", () => {
    const d = day("2026-12-20", { worked: [NEEDT], planned: plan(DMS) });
    const r = projectRows(d, tasks, TODAY);
    expect(r.worked).toEqual([]);
    expect(r.planned[0].meta).toBe("0 tasks");
  });
  it("the action says Set focus until something is set", () => {
    expect(panelAction(day("2026-12-20"), TODAY)).toBe("Set focus");
    expect(panelAction(day("2026-12-20", { planned: plan(RES) }), TODAY)).toBe(
      "Edit"
    );
    expect(panelAction(day("2026-12-17", { worked: [RES] }), TODAY)).toBe(
      "Edit"
    );
  });
});

describe("drafts", () => {
  it("toggles and refuses a fourth project", () => {
    let ids: string[] = [];
    for (const id of ["a", "b", "c"]) ids = toggleDraft(ids, id).ids;
    expect(ids).toEqual(["a", "b", "c"]);
    const four = toggleDraft(ids, "d");
    expect(four.ok).toBe(false);
    expect(four.ids).toEqual(["a", "b", "c"]);
    expect(toggleDraft(ids, "b")).toEqual({ ids: ["a", "c"], ok: true });
  });
  it("moves a project and stops at the ends", () => {
    expect(moveDraft(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(moveDraft(["a", "b", "c"], "a", -1)).toEqual(["a", "b", "c"]);
    expect(moveDraft(["a", "b", "c"], "c", 1)).toEqual(["a", "b", "c"]);
  });
});
