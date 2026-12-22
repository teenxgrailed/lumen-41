import { PROJECT_PALETTE } from "@/lib/needt3/project-color";
import {
  STAGE_HUES,
  STAGE_LOOKS,
  type StageInput,
  blockedLabel,
  buildLane,
  buildStages,
  chainOrder,
  currentStageId,
  isRoadmapSource,
  orderStages,
  roadmapScope,
  stageHue,
  stageStyle,
} from "@/lib/needt3/roadmap-stages";

const stage = (
  id: string,
  over: Partial<StageInput> = {},
  natural = 0
): StageInput => ({
  id,
  title: id,
  done: false,
  blocked: false,
  pills: [],
  natural,
  ...over,
});

const statuses = (inputs: StageInput[], pref = {}) =>
  buildStages(inputs, {
    styles: {},
    pinnedId: null,
    order: [],
    ...pref,
  }).stages.map((s) => `${s.id}:${s.status}`);

describe("roadmap stage status", () => {
  it("the first stage that is not done and not blocked is current", () => {
    expect(
      statuses([
        stage("a", { done: true }, 0),
        stage("b", {}, 1),
        stage("c", {}, 2),
      ])
    ).toEqual(["a:done", "b:current", "c:next"]);
  });

  it("a blocked stage is skipped; the next open one is current", () => {
    expect(
      statuses([
        stage("a", { blocked: true }, 0),
        stage("b", {}, 1),
        stage("c", { blocked: true }, 2),
      ])
    ).toEqual(["a:blocked", "b:current", "c:blocked"]);
  });

  it("nothing is current when every stage is done", () => {
    const built = buildStages(
      [stage("a", { done: true }, 0), stage("b", { done: true }, 1)],
      { styles: {}, pinnedId: null, order: [] }
    );
    expect(built.currentId).toBeNull();
    expect(built.stages.map((s) => s.status)).toEqual(["done", "done"]);
  });

  it("when every open stage waits, the first of them is current (the glow never goes out)", () => {
    const built = buildStages(
      [
        stage("a", { done: true }, 0),
        stage("b", { blocked: true }, 1),
        stage("c", { blocked: true }, 2),
      ],
      { styles: {}, pinnedId: null, order: [] }
    );
    expect(built.currentId).toBe("b");
    expect(built.stages.map((s) => s.status)).toEqual([
      "done",
      "current",
      "blocked",
    ]);
  });

  it("current works with nothing pinned, and completing it moves the glow to the next stage", () => {
    const before = [
      stage("a", {}, 0),
      stage("b", { blocked: true, blockedBy: { id: "a", title: "a" } }, 1),
    ];
    expect(statuses(before)).toEqual(["a:current", "b:blocked"]);
    // The next read, once a is closed: it no longer blocks b.
    const after = [stage("a", { done: true }, 0), stage("b", {}, 1)];
    expect(statuses(after)).toEqual(["a:done", "b:current"]);
  });

  it("a pinned stage overrides the computed one, even a blocked one", () => {
    const inputs = [stage("a", {}, 0), stage("b", { blocked: true }, 1)];
    expect(statuses(inputs, { pinnedId: "b" })).toEqual([
      "a:next",
      "b:current",
    ]);
    const built = buildStages(inputs, {
      styles: {},
      pinnedId: "b",
      order: [],
    });
    expect(built.stages[1].pinned).toBe(true);
    expect(built.stages[0].pinned).toBe(false);
  });

  it("a pin on a done stage, or on a stage that is gone, is ignored", () => {
    const inputs = [stage("a", { done: true }, 0), stage("b", {}, 1)];
    expect(currentStageId(inputs, "a")).toBe("b");
    expect(currentStageId(inputs, "ghost")).toBe("b");
  });

  it("at most one stage is current", () => {
    const built = buildStages([stage("a", {}, 0), stage("b", {}, 1)], {
      styles: {},
      pinnedId: "b",
      order: [],
    });
    expect(built.stages.filter((s) => s.status === "current")).toHaveLength(1);
  });

  it("counts the done pills of a stage", () => {
    const built = buildStages(
      [
        stage("a", {
          pills: [
            { id: "1", title: "x", done: true },
            { id: "2", title: "y", done: false },
          ],
        }),
      ],
      { styles: {}, pinnedId: null, order: [] }
    );
    expect(built.stages[0]).toMatchObject({ doneCount: 1, totalCount: 2 });
  });
});

describe("roadmap order and numbers", () => {
  it("the person's order wins, then roadmapOrder, then the natural position", () => {
    const inputs = [
      stage("late", {}, 0),
      stage("two", { roadmapOrder: 2 }, 1),
      stage("one", { roadmapOrder: 1 }, 2),
      stage("mine", {}, 3),
    ];
    expect(orderStages(inputs, []).map((s) => s.id)).toEqual([
      "one",
      "two",
      "late",
      "mine",
    ]);
    expect(orderStages(inputs, ["mine", "two"]).map((s) => s.id)).toEqual([
      "mine",
      "two",
      "one",
      "late",
    ]);
  });

  it("numbers the stages 01, 02 ... in the final order", () => {
    const built = buildStages([stage("a", {}, 0), stage("b", {}, 1)], {
      styles: {},
      pinnedId: null,
      order: ["b", "a"],
    });
    expect(built.stages.map((s) => [s.id, s.number])).toEqual([
      ["b", "01"],
      ["a", "02"],
    ]);
  });
});

describe("roadmap folder looks", () => {
  it("takes its looks in turn, then starts over, so five neighbours all differ", () => {
    const looks = Array.from(
      { length: 7 },
      (_, i) => stageStyle(`s${i}`, i, {}).style
    );
    expect(looks).toEqual([...STAGE_LOOKS, STAGE_LOOKS[0], STAGE_LOOKS[1]]);
    expect(new Set(STAGE_LOOKS.slice(0, 5)).size).toBe(5);
  });

  it("gives each stage its own project-palette colour, in turn", () => {
    const hues = Array.from({ length: 5 }, (_, i) => stageHue(i));
    expect(new Set(hues).size).toBe(5);
    for (const h of hues) expect(PROJECT_PALETTE).toContain(h);
    expect(stageHue(STAGE_HUES.length)).toBe(stageHue(0));
  });

  it("a saved look wins and is marked as set; a bad one is ignored", () => {
    expect(stageStyle("a", 0, { a: 4 })).toEqual({ style: 4, set: true });
    expect(stageStyle("a", 2, { a: 9 })).toEqual({
      style: STAGE_LOOKS[2],
      set: false,
    });
  });
});

describe("roadmap sources", () => {
  it("knows the three sources and a scope per roadmap", () => {
    expect(isRoadmapSource("goals")).toBe(true);
    expect(isRoadmapSource("nope")).toBe(false);
    expect(roadmapScope("project", "p1")).toBe("project:p1");
    expect(roadmapScope("goals")).toBe("goals");
  });
});

describe("automatic order: the dependsOnId chain", () => {
  const ids = (list: StageInput[], order: string[] = []) =>
    orderStages(list, order).map((s) => s.id);

  it("a stage that waits on another comes after it, whatever their creation order", () => {
    const inputs = [
      stage("c", { after: "b" }, 0),
      stage("b", { after: "a" }, 1),
      stage("a", {}, 2),
    ];
    expect(ids(inputs)).toEqual(["a", "b", "c"]);
  });

  it("stages that are free go by creation; a chain does not pull others out of place", () => {
    const inputs = [
      stage("x", {}, 0),
      stage("late", { after: "early" }, 1),
      stage("y", {}, 2),
      stage("early", {}, 3),
    ];
    expect(ids(inputs)).toEqual(["x", "y", "early", "late"]);
  });

  it("a wait on a task that is not a stage does not move anything", () => {
    expect(
      ids([stage("b", { after: "not-a-stage" }, 0), stage("a", {}, 1)])
    ).toEqual(["b", "a"]);
  });

  it("a loop cannot hang the read: its stages keep creation order", () => {
    const loop = [stage("a", { after: "b" }, 0), stage("b", { after: "a" }, 1)];
    expect(ids(loop)).toEqual(["a", "b"]);
    expect(
      chainOrder([{ id: "s", after: "s", natural: 0 }]).map((s) => s.id)
    ).toEqual(["s"]);
  });

  it("roadmapOrder and the person's saved order override the chain", () => {
    const inputs = [
      stage("a", {}, 0),
      stage("b", { after: "a" }, 1),
      stage("c", { after: "b" }, 2),
    ];
    // An explicit roadmapOrder beats the chain; the rest follow the chain.
    expect(
      ids([
        stage("a", {}, 0),
        stage("b", { after: "a", roadmapOrder: 0 }, 1),
        stage("c", { after: "b" }, 2),
      ])
    ).toEqual(["b", "a", "c"]);
    // The person's own order beats both.
    expect(ids(inputs, ["c", "a"])).toEqual(["c", "a", "b"]);
  });

  it("numbers follow the chain order", () => {
    const built = buildStages([
      stage("b", { after: "a" }, 0),
      stage("a", {}, 1),
    ]);
    expect(built.stages.map((s) => [s.id, s.number])).toEqual([
      ["a", "01"],
      ["b", "02"],
    ]);
  });
});

describe("steps done", () => {
  const pill = (done: boolean, i = 0) => ({ id: `p${i}`, title: "x", done });
  const flag = (input: Partial<StageInput>) =>
    buildStages([stage("a", input)]).stages[0].stepsDone;

  it("an open stage with every step done offers to close", () => {
    expect(flag({ pills: [pill(true, 1), pill(true, 2)] })).toBe(true);
  });
  it("not while a step is open, not without steps, not once the stage is done", () => {
    expect(flag({ pills: [pill(true, 1), pill(false, 2)] })).toBe(false);
    expect(flag({ pills: [] })).toBe(false);
    expect(flag({ done: true, pills: [pill(true)] })).toBe(false);
  });
  it("counts, not the drawn pills, decide when the list is capped", () => {
    expect(flag({ pills: [pill(true)], counts: { done: 1, total: 3 } })).toBe(
      false
    );
    expect(flag({ pills: [pill(true)], counts: { done: 3, total: 3 } })).toBe(
      true
    );
  });
  it("the stage never closes itself: its status stays", () => {
    const built = buildStages([stage("a", { pills: [pill(true)] })]);
    expect(built.stages[0].status).toBe("current");
  });
});

describe("lanes", () => {
  const now = new Date("2026-12-21T12:00:00Z");
  const lane = (inputs: StageInput[], over = {}) => {
    const built = buildStages(inputs);
    return buildLane({
      projectId: "p",
      name: "P",
      stages: built.stages,
      currentId: built.currentId,
      openTasks: 5,
      since: new Date("2026-12-10T12:00:00Z"),
      now,
      ...over,
    });
  };

  it("current, next, progress", () => {
    const l = lane([
      stage("a", { done: true }, 0),
      stage("b", {}, 1),
      stage("c", { blocked: true }, 2),
      stage("d", {}, 3),
    ]);
    expect(l).toMatchObject({
      hasStages: true,
      done: 1,
      total: 4,
      current: { id: "b", days: 11, since: "2026-12-10T12:00:00.000Z" },
      next: { id: "c", title: "c" },
    });
  });

  it("no next after the last stage; a pinned earlier stage is not 'next' of a later current", () => {
    expect(lane([stage("a", {}, 0)]).next).toBeNull();
    const built = buildStages([stage("a", {}, 0), stage("b", {}, 1)], {
      styles: {},
      pinnedId: "b",
      order: [],
    });
    const l = buildLane({
      projectId: "p",
      name: "P",
      stages: built.stages,
      currentId: built.currentId,
      openTasks: 0,
      since: null,
      now,
    });
    expect(l.current).toMatchObject({ id: "b", since: null, days: null });
    expect(l.next).toBeNull();
  });

  it("without stages only the open task count says anything", () => {
    expect(lane([])).toMatchObject({
      hasStages: false,
      current: null,
      next: null,
      done: 0,
      total: 0,
      openTasks: 5,
    });
  });

  it("every stage done: nothing current", () => {
    const l = lane([stage("a", { done: true }, 0)]);
    expect(l).toMatchObject({ current: null, next: null, done: 1, total: 1 });
  });
});

describe("blocked reason", () => {
  const built = (over: Partial<StageInput>) =>
    buildStages([stage("a", { blocked: true, ...over }, 0), stage("z", {}, 1)])
      .stages[0];

  it("names the open task a stage waits on", () => {
    const a = built({ blockedBy: { id: "t9", title: "Sign the lease" } });
    expect(a.status).toBe("blocked");
    expect(a.blockedBy).toEqual({ id: "t9", title: "Sign the lease" });
    expect(blockedLabel(a)).toBe("Waits on \u201cSign the lease\u201d");
  });

  it("a blocked stage that is not current says it too", () => {
    const [first, second] = buildStages([
      stage("a", {}, 0),
      stage("b", { blocked: true, blockedBy: { id: "a", title: "A" } }, 1),
    ]).stages;
    expect(first.status).toBe("current");
    expect(blockedLabel(first)).toBeNull();
    expect(second.status).toBe("blocked");
    expect(blockedLabel(second)).toBe("Waits on \u201cA\u201d");
  });

  it("falls back to a plain line when the blocker has no title, and says nothing when it waits on nothing or is done", () => {
    expect(blockedLabel(built({ blockedBy: { id: "t", title: " " } }))).toBe(
      "Waits on another task"
    );
    expect(blockedLabel(built({ blockedBy: null }))).toBeNull();
    const done = buildStages([
      stage("a", { done: true, blockedBy: { id: "t", title: "T" } }, 0),
    ]).stages[0];
    expect(done.blockedBy).toBeNull();
    expect(blockedLabel(done)).toBeNull();
  });
});

describe("lane extras", () => {
  const now = new Date("2026-12-21T12:00:00Z");
  const base = {
    projectId: "p",
    name: "P",
    stages: [] as ReturnType<typeof buildStages>["stages"],
    currentId: null,
    openTasks: 2,
    since: null,
    now,
  };

  it("a project without stages carries its next tasks, at most three; one with stages carries none", () => {
    const next = [1, 2, 3, 4].map((n) => ({ id: `t${n}`, title: `T${n}` }));
    expect(buildLane({ ...base, nextTasks: next }).nextTasks).toHaveLength(3);
    const built = buildStages([stage("a", {}, 0)]);
    expect(
      buildLane({
        ...base,
        stages: built.stages,
        currentId: built.currentId,
        nextTasks: next,
      }).nextTasks
    ).toEqual([]);
  });

  it("a lane carries one dot per stage, in order, in the stage's own colour and status", () => {
    const built = buildStages([
      stage("a", { done: true }, 0),
      stage("b", {}, 1),
      stage("c", {}, 2),
    ]);
    const lane = buildLane({
      ...base,
      stages: built.stages,
      currentId: built.currentId,
    });
    expect(lane.dots.map((d) => d.status)).toEqual([
      "done",
      "current",
      expect.stringMatching(/next|blocked/),
    ]);
    expect(lane.dots.map((d) => d.hue)).toEqual(built.stages.map((s) => s.hue));
    expect(buildLane(base).dots).toEqual([]);
  });

  it("empty means no tasks at all; archived and activity pass through", () => {
    expect(buildLane({ ...base, openTasks: 0, allTasks: 0 }).empty).toBe(true);
    expect(buildLane({ ...base, openTasks: 0, allTasks: 4 }).empty).toBe(false);
    const l = buildLane({
      ...base,
      archived: true,
      lastActivity: new Date("2026-12-20T00:00:00Z"),
    });
    expect(l.archived).toBe(true);
    expect(l.lastActivity).toBe("2026-12-20T00:00:00.000Z");
  });
});
