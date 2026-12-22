import {
  type BorrowStage,
  type BorrowTask,
  borrowStageTasks,
} from "../roadmap-borrow";
import { suggestRoadmap } from "../roadmap-suggest";

// Monday 21 Dec 2026.
const TODAY = "2026-12-21";

const task = (id: string, over: Partial<BorrowTask> = {}): BorrowTask => ({
  id,
  title: id,
  done: false,
  isMilestone: false,
  dueDate: null,
  dependsOnId: null,
  ...over,
});
const stage = (id: string, over: Partial<BorrowStage> = {}): BorrowStage => ({
  id,
  done: false,
  dueDate: "2026-12-22",
  hasContent: false,
  ...over,
});
const lead = (id: string, dueDate: string | null) =>
  task(id, { isMilestone: true, dueDate });

const titles = (m: ReturnType<typeof borrowStageTasks>, id: string) =>
  (m.get(id) ?? []).map((p) => p.id);

describe("borrowStageTasks", () => {
  it("an empty stage borrows the open tasks due in its week, marked as borrowed", () => {
    const out = borrowStageTasks(
      [stage("s1", { dueDate: "2026-12-24" })],
      [
        lead("s1", "2026-12-24"),
        task("a", { dueDate: "2026-12-22" }),
        task("b", { dueDate: "2026-12-27" }),
        task("c", { dueDate: "2026-12-28" }), // next week
      ],
      TODAY
    );
    expect(out.get("s1")).toEqual([
      { id: "a", title: "a", done: false, borrowed: true },
      { id: "b", title: "b", done: false, borrowed: true },
    ]);
  });

  it("a stage that has steps or linked tasks borrows nothing", () => {
    const out = borrowStageTasks(
      [stage("s1", { hasContent: true })],
      [lead("s1", "2026-12-22"), task("a", { dueDate: "2026-12-22" })],
      TODAY
    );
    expect(out.size).toBe(0);
  });

  it("a done stage borrows nothing", () => {
    const out = borrowStageTasks(
      [stage("s1", { done: true })],
      [lead("s1", "2026-12-22"), task("a", { dueDate: "2026-12-22" })],
      TODAY
    );
    expect(out.size).toBe(0);
  });

  it("a lead without a due date borrows nothing", () => {
    const out = borrowStageTasks(
      [stage("s1", { dueDate: null })],
      [
        lead("s1", null),
        task("a", { dueDate: "2026-12-22" }),
        task("loose"), // no date either: still not matched
      ],
      TODAY
    );
    expect(out.size).toBe(0);
  });

  it("never borrows a done task, a stage, or a task with no date", () => {
    const out = borrowStageTasks(
      [stage("s1"), stage("s2", { dueDate: "2026-12-23" })],
      [
        lead("s1", "2026-12-22"),
        lead("s2", "2026-12-23"),
        task("done", { done: true, dueDate: "2026-12-22" }),
        task("undated"),
      ],
      TODAY
    );
    expect(out.size).toBe(0);
  });

  it("never borrows a task that waits on a stage (it is linked already)", () => {
    const out = borrowStageTasks(
      [stage("s1"), stage("s2", { hasContent: true })],
      [
        lead("s1", "2026-12-22"),
        lead("s2", "2026-12-22"),
        task("linked", { dueDate: "2026-12-22", dependsOnId: "s2" }),
        // Waiting on a plain task is not a stage link: it can be borrowed.
        task("waits", { dueDate: "2026-12-22", dependsOnId: "other" }),
      ],
      TODAY
    );
    expect(titles(out, "s1")).toEqual(["waits"]);
  });

  it("a task goes under at most one stage: the first in the order given", () => {
    const out = borrowStageTasks(
      [stage("s1"), stage("s2", { dueDate: "2026-12-23" })],
      [
        lead("s1", "2026-12-22"),
        lead("s2", "2026-12-23"), // same week as s1
        task("a", { dueDate: "2026-12-22" }),
        task("b", { dueDate: "2026-12-25" }),
      ],
      TODAY
    );
    expect(titles(out, "s1")).toEqual(["a", "b"]);
    expect(out.has("s2")).toBe(false);
    const all = [...out.values()].flat().map((p) => p.id);
    expect(new Set(all).size).toBe(all.length);
  });

  it("an overdue lead borrows the overdue tasks, whichever past week they are in", () => {
    const out = borrowStageTasks(
      [stage("s1", { dueDate: "2026-12-10" })],
      [
        lead("s1", "2026-12-10"),
        task("old", { dueDate: "2026-11-02" }),
        task("last", { dueDate: "2026-12-20" }), // Sunday before this week
        task("now", { dueDate: "2026-12-21" }), // this week: not overdue
      ],
      TODAY
    );
    expect(titles(out, "s1")).toEqual(["old", "last"]);
  });

  it("orders what it lends by due date, then by the order of the tasks", () => {
    const out = borrowStageTasks(
      [stage("s1", { dueDate: "2026-12-24" })],
      [
        lead("s1", "2026-12-24"),
        task("late", { dueDate: "2026-12-26" }),
        task("tie1", { dueDate: "2026-12-22" }),
        task("tie2", { dueDate: "2026-12-22" }),
      ],
      TODAY
    );
    expect(titles(out, "s1")).toEqual(["tie1", "tie2", "late"]);
  });
});

/**
 * "Keep as roadmap" turns the last task of each suggested group into a stage.
 * Whatever the suggestion showed under a stage is what the timeline shows
 * under it right after keeping, as far as due dates allow.
 */
describe("suggestion -> keep -> timeline", () => {
  const rows: BorrowTask[] = [
    task("overdue1", { dueDate: "2026-12-01" }),
    task("overdue2", { dueDate: "2026-12-14" }),
    task("overdue3", { dueDate: "2026-12-18" }),
    task("w1a", { dueDate: "2026-12-22" }),
    task("w1b", { dueDate: "2026-12-24" }),
    task("w1c", { dueDate: "2026-12-25" }),
    task("w2a", { dueDate: "2026-12-29" }),
    task("w2b", { dueDate: "2026-12-30" }),
    task("w3a", { dueDate: "2027-01-05" }),
    task("w3b", { dueDate: "2027-01-06" }),
    task("w4a", { dueDate: "2027-01-12" }),
    task("w4b", { dueDate: "2027-01-14" }),
    task("w5", { dueDate: "2027-01-19" }), // the fifth group: not suggested
    task("undated"),
  ];
  const asSuggest = (t: BorrowTask, i: number) => ({
    id: t.id,
    title: t.title,
    done: t.done,
    dueDate: t.dueDate,
    blockedBy: t.dependsOnId,
    createdAt: `2026-12-01T00:00:${String(i).padStart(2, "0")}Z`,
  });

  const keep = (groups: number, tasks: BorrowTask[]) => {
    const suggestion = suggestRoadmap(tasks.map(asSuggest), {
      hasBoard: false,
      today: TODAY,
      groups,
    });
    const leads = new Set(suggestion.taskIds ?? []);
    const kept = tasks.map((t) =>
      leads.has(t.id) ? { ...t, isMilestone: true } : t
    );
    const stages = suggestion.stages.map((s) => ({
      id: s.leadId,
      done: false,
      dueDate: kept.find((t) => t.id === s.leadId)?.dueDate ?? null,
      hasContent: false,
    }));
    return { suggestion, borrowed: borrowStageTasks(stages, kept, TODAY) };
  };

  it("each dated stage shows the tasks its group showed, minus the lead", () => {
    const { suggestion, borrowed } = keep(4, rows);
    const dated = suggestion.stages.filter((s) => s.key !== "none");
    expect(dated.map((s) => s.title)).toEqual([
      "Overdue",
      "This week",
      "Next week",
      "Week of 4 Jan",
    ]);
    for (const s of dated) {
      const shown = s.pills.map((p) => p.title).filter((t) => t !== s.leadId);
      expect((borrowed.get(s.leadId) ?? []).map((p) => p.title)).toEqual(shown);
    }
    // Every task sits under one stage at most.
    const all = [...borrowed.values()].flat().map((p) => p.id);
    expect(new Set(all).size).toBe(all.length);
  });

  it("the same holds when the suggestion ends with the undated group", () => {
    const few = rows.filter((t) => !/^w[345]/.test(t.id));
    const { suggestion, borrowed } = keep(4, few);
    const none = suggestion.stages.find((s) => s.key === "none");
    expect(none?.pills.length).toBeGreaterThan(0);
    for (const s of suggestion.stages.filter((x) => x.key !== "none")) {
      const shown = s.pills.map((p) => p.title).filter((t) => t !== s.leadId);
      expect((borrowed.get(s.leadId) ?? []).map((p) => p.title)).toEqual(shown);
    }
  });

  it("where it cannot match: the undated group's stage shows nothing", () => {
    const few = [
      task("a", { dueDate: "2026-12-22" }),
      task("u1"),
      task("u2"),
      task("u3"),
    ];
    const { suggestion, borrowed } = keep(4, few);
    const none = suggestion.stages.find((s) => s.key === "none");
    // The suggestion listed three undated tasks; their stage has no week to match.
    expect(none?.count).toBe(3);
    expect(borrowed.has(none?.leadId ?? "")).toBe(false);
    expect(borrowed.size).toBe(0); // "a" leads its own group alone
  });
});
