import {
  type SuggestTask,
  suggestRoadmap,
  weekLabel,
  weekStart,
} from "../roadmap-suggest";

// Monday 21 Dec 2026.
const TODAY = "2026-12-21";

let n = 0;
const task = (id: string, over: Partial<SuggestTask> = {}): SuggestTask => ({
  id,
  title: id,
  done: false,
  dueDate: null,
  blockedBy: null,
  createdAt: `2026-12-01T00:00:${String(n++).padStart(2, "0")}Z`,
  ...over,
});

describe("week helpers", () => {
  it("weekStart is the Monday of the week", () => {
    expect(weekStart("2026-12-21")).toBe("2026-12-21");
    expect(weekStart("2026-12-27")).toBe("2026-12-21");
    expect(weekStart("2026-12-28")).toBe("2026-12-28");
    expect(weekStart("2027-01-01")).toBe("2026-12-28");
  });
  it("weekLabel names this week, next week, then a date; the past is overdue", () => {
    expect(weekLabel("2026-12-21", "2026-12-21")).toBe("This week");
    expect(weekLabel("2026-12-28", "2026-12-21")).toBe("Next week");
    expect(weekLabel("2027-01-11", "2026-12-21")).toBe("Week of 11 Jan");
    expect(weekLabel("2026-12-14", "2026-12-21")).toBe("Overdue");
  });
});

describe("suggestRoadmap, from the dates", () => {
  it("groups open tasks by week, the next four groups, their tasks as pills", () => {
    const s = suggestRoadmap(
      [
        task("a", { dueDate: "2026-12-22" }),
        task("b", { dueDate: "2026-12-24" }),
        task("c", { dueDate: "2026-12-29" }),
        task("d", { dueDate: "2027-01-12" }),
        task("e", { dueDate: "2027-01-20" }),
        task("f", { dueDate: "2027-02-20" }),
        task("g"),
        task("done", { done: true, dueDate: "2026-12-22" }),
      ],
      { hasBoard: false, today: TODAY }
    );
    expect(s.from).toBe("dates");
    expect(s.stages.map((x) => x.title)).toEqual([
      "This week",
      "Next week",
      "Week of 11 Jan",
      "Week of 18 Jan",
    ]);
    expect(s.stages[0].pills.map((p) => p.id)).toEqual(["a", "b"]);
    expect(s.stages[0].count).toBe(2);
    // The finish line of a group is its last task.
    expect(s.taskIds).toEqual(["b", "c", "d", "e"]);
    expect(s.open).toBe(7);
    expect(s.rest).toBe(2); // f and g are in later groups
  });

  it("overdue tasks fold into one group that comes first; undated ones come last", () => {
    const s = suggestRoadmap(
      [
        task("late1", { dueDate: "2026-11-30" }),
        task("late2", { dueDate: "2026-12-10" }),
        task("now", { dueDate: "2026-12-23" }),
        task("loose"),
      ],
      { hasBoard: false, today: TODAY }
    );
    expect(s.stages.map((x) => x.title)).toEqual([
      "Overdue",
      "This week",
      "No date",
    ]);
    expect(s.stages[0].pills.map((p) => p.id)).toEqual(["late1", "late2"]);
  });

  it("a project with only undated tasks is one group; no open tasks is none", () => {
    const one = suggestRoadmap([task("x"), task("y")], {
      hasBoard: false,
      today: TODAY,
    });
    expect(one.stages).toHaveLength(1);
    expect(one.stages[0].title).toBe("No date");
    expect(one.taskIds).toEqual(["y"]);
    const none = suggestRoadmap([task("z", { done: true })], {
      hasBoard: false,
      today: TODAY,
    });
    expect(none).toMatchObject({ from: "none", stages: [], taskIds: null });
    expect(suggestRoadmap([], { hasBoard: true, today: TODAY }).from).toBe(
      "none"
    );
  });

  it("limits the pills of a big group but still counts them", () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      task(`t${i}`, { dueDate: "2026-12-22" })
    );
    const s = suggestRoadmap(many, { hasBoard: false, today: TODAY });
    expect(s.stages[0].pills).toHaveLength(8);
    expect(s.stages[0].count).toBe(12);
  });
});

describe("suggestRoadmap, from the plan board", () => {
  it("the chained tasks in chain order are the stages; the server reads the board (no ids)", () => {
    const s = suggestRoadmap(
      [
        task("c", { blockedBy: "b" }),
        task("loose", { dueDate: "2026-12-22" }),
        task("a"),
        task("b", {
          blockedBy: "a",
          parts: [{ id: "p1", title: "Step", done: false }],
        }),
      ],
      { hasBoard: true, today: TODAY }
    );
    expect(s.from).toBe("board");
    expect(s.stages.map((x) => x.leadId)).toEqual(["a", "b", "c"]);
    expect(s.stages[1].pills).toEqual([
      { id: "p1", title: "Step", done: false },
    ]);
    expect(s.taskIds).toBeNull();
    expect(s.rest).toBe(1);
  });

  it("a board with no chain falls back to the dates", () => {
    const s = suggestRoadmap([task("a", { dueDate: "2026-12-22" })], {
      hasBoard: true,
      today: TODAY,
    });
    expect(s.from).toBe("dates");
  });
});
