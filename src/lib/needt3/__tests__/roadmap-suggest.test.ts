import {
  type SuggestTask,
  changeLine,
  groupsToKeep,
  suggestRoadmap,
  suggestionChanges,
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
  it("groups dated open tasks by week, the next four groups, every task of a group listed", () => {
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
    expect(s.open).toBe(7);
    expect(s.rest).toBe(2); // f is in a later week, g has no date
  });

  it("never names a group after one of its tasks, and no task becomes the stage", () => {
    const s = suggestRoadmap(
      [
        task("Pay the deposit", { dueDate: "2026-12-22" }),
        task("Sign the lease", { dueDate: "2026-12-23" }),
      ],
      { hasBoard: false, today: TODAY }
    );
    expect(s.stages).toHaveLength(1);
    expect(s.stages[0].title).toBe("This week");
    expect(s.stages[0].leadId).toBeNull();
  });

  it("overdue tasks fold into one group that comes first; undated ones stay out", () => {
    const s = suggestRoadmap(
      [
        task("late1", { dueDate: "2026-11-30" }),
        task("late2", { dueDate: "2026-12-10" }),
        task("now", { dueDate: "2026-12-23" }),
        task("loose"),
      ],
      { hasBoard: false, today: TODAY }
    );
    expect(s.stages.map((x) => x.title)).toEqual(["Overdue", "This week"]);
    expect(s.stages[0].pills.map((p) => p.id)).toEqual(["late1", "late2"]);
    expect(s.rest).toBe(1);
  });

  it("with no dated open task there is nothing to group; no open tasks is none", () => {
    const undated = suggestRoadmap([task("x"), task("y")], {
      hasBoard: false,
      today: TODAY,
    });
    expect(undated).toMatchObject({
      from: "none",
      stages: [],
      open: 2,
      rest: 2,
    });
    const none = suggestRoadmap([task("z", { done: true })], {
      hasBoard: false,
      today: TODAY,
    });
    expect(none).toMatchObject({ from: "none", stages: [], open: 0 });
    expect(suggestRoadmap([], { hasBoard: true, today: TODAY }).from).toBe(
      "none"
    );
  });

  it("lists every task of a big group, so each one can be taken out", () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      task(`t${i}`, { dueDate: "2026-12-22" })
    );
    const s = suggestRoadmap(many, { hasBoard: false, today: TODAY });
    expect(s.stages[0].pills).toHaveLength(12);
    expect(s.stages[0].count).toBe(12);
  });
});

describe("groupsToKeep", () => {
  const s = suggestRoadmap(
    [
      task("a", { dueDate: "2026-12-22" }),
      task("b", { dueDate: "2026-12-23" }),
      task("c", { dueDate: "2026-12-29" }),
    ],
    { hasBoard: false, today: TODAY }
  );

  it("sends each group's tasks under its week title", () => {
    expect(groupsToKeep(s.stages, new Set())).toEqual([
      { title: "This week", taskIds: ["a", "b"] },
      { title: "Next week", taskIds: ["c"] },
    ]);
  });

  it("leaves out a task the person took out, and a group that ends up empty", () => {
    expect(groupsToKeep(s.stages, new Set(["b", "c"]))).toEqual([
      { title: "This week", taskIds: ["a"] },
    ]);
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

describe("a save that was refused: what changed", () => {
  const sent = [
    { title: "Overdue", taskIds: ["a", "b"] },
    { title: "This week", taskIds: ["c", "d"] },
  ];
  const titles = new Map([
    ["a", "Alpha"],
    ["b", "Beta"],
    ["c", "Gamma"],
    ["d", "Delta"],
  ]);

  it("names the tasks that left the list and the ones that moved group", () => {
    const fresh = suggestRoadmap(
      [
        task("a", { title: "Alpha", dueDate: "2026-12-01" }),
        // b was completed meanwhile; c now falls next week; d is unchanged.
        task("b", { title: "Beta", done: true, dueDate: "2026-12-02" }),
        task("c", { title: "Gamma", dueDate: "2026-12-30" }),
        task("d", { title: "Delta", dueDate: "2026-12-22" }),
      ],
      { hasBoard: false, today: TODAY }
    );
    const change = suggestionChanges(sent, titles, fresh);
    expect(change).toEqual({ left: ["Beta"], moved: ["Gamma"] });
    expect(changeLine(change)).toBe(
      "“Beta” left the list (done, moved or deleted); “Gamma” moved to another group. Nothing was saved. The list below is current: check it, then keep it."
    );
  });

  it("nothing differs: still says nothing was saved", () => {
    expect(changeLine({ left: [], moved: [] })).toContain("Nothing was saved");
  });

  it("long lists are cut to three names", () => {
    const line = changeLine({ left: ["1", "2", "3", "4", "5"], moved: [] });
    expect(line).toContain("“1”, “2”, “3” and 2 more");
  });
});
