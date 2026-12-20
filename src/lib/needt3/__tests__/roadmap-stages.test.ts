import { FOLDER_STYLES } from "@/lib/needt3/folder-style";
import {
  type StageInput,
  buildStages,
  currentStageId,
  isRoadmapSource,
  orderStages,
  roadmapScope,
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

  it("nothing is current when every stage is done or blocked", () => {
    const built = buildStages(
      [stage("a", { done: true }, 0), stage("b", { blocked: true }, 1)],
      { styles: {}, pinnedId: null, order: [] }
    );
    expect(built.currentId).toBeNull();
    expect(built.stages.map((s) => s.status)).toEqual(["done", "blocked"]);
  });

  it("a pinned stage overrides the computed one, even a blocked one", () => {
    const inputs = [stage("a", {}, 0), stage("b", { blocked: true }, 1)];
    expect(statuses(inputs, { pinnedId: "b" })).toEqual(["a:next", "b:current"]);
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
    const built = buildStages(
      [stage("a", {}, 0), stage("b", {}, 1)],
      { styles: {}, pinnedId: null, order: ["b", "a"] }
    );
    expect(built.stages.map((s) => [s.id, s.number])).toEqual([
      ["b", "01"],
      ["a", "02"],
    ]);
  });
});

describe("roadmap folder looks", () => {
  it("takes the six looks in turn, then starts over", () => {
    const looks = Array.from(
      { length: 8 },
      (_, i) => stageStyle(`s${i}`, i, {}).style
    );
    expect(looks).toEqual([...FOLDER_STYLES, 1, 2]);
  });

  it("a saved look wins and is marked as set; a bad one is ignored", () => {
    expect(stageStyle("a", 0, { a: 4 })).toEqual({ style: 4, set: true });
    expect(stageStyle("a", 2, { a: 9 })).toEqual({ style: 3, set: false });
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
