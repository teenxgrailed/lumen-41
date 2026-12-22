import {
  isQuietLane,
  pickNextTasks,
  sortLanes,
  splitLanes,
} from "../roadmap-lanes";
import { type RoadmapLane } from "../roadmap-stages";

const lane = (name: string, over: Partial<RoadmapLane> = {}): RoadmapLane => ({
  projectId: name,
  name,
  hasStages: false,
  archived: false,
  empty: false,
  lastActivity: null,
  nextTasks: [],
  current: null,
  next: null,
  done: 0,
  total: 0,
  openTasks: 1,
  dots: [],
  ...over,
});
const withCurrent = {
  current: { id: "s", title: "S", since: null, days: null },
};
const names = (lanes: RoadmapLane[]) => lanes.map((l) => l.name);

describe("pickNextTasks", () => {
  const t = (id: string, due: string | null, created: string) => ({
    id,
    title: id,
    dueDate: due,
    createdAt: created,
  });

  it("takes the soonest due first, undated after, oldest first; at most three", () => {
    const out = pickNextTasks([
      t("undated-new", null, "2026-12-10"),
      t("later", "2026-12-30", "2026-12-01"),
      t("undated-old", null, "2026-12-02"),
      t("soon", "2026-12-22", "2026-12-05"),
      t("mid", "2026-12-25", "2026-12-04"),
    ]);
    expect(out.map((x) => x.id)).toEqual(["soon", "mid", "later"]);
  });

  it("keeps undated ones by age when nothing is dated, and an empty list is empty", () => {
    expect(
      pickNextTasks([
        t("b", null, "2026-12-03"),
        t("a", null, "2026-12-02"),
      ]).map((x) => x.id)
    ).toEqual(["a", "b"]);
    expect(pickNextTasks([])).toEqual([]);
  });

  it("reads Date values too", () => {
    const out = pickNextTasks([
      {
        id: "x",
        title: "x",
        dueDate: new Date("2026-12-24"),
        createdAt: new Date("2026-12-01"),
      },
      {
        id: "y",
        title: "y",
        dueDate: new Date("2026-12-23"),
        createdAt: new Date("2026-12-02"),
      },
    ]);
    expect(out.map((o) => o.id)).toEqual(["y", "x"]);
  });
});

describe("sortLanes", () => {
  it("projects with a current stage first, then the most recent activity, then the name", () => {
    const sorted = sortLanes([
      lane("Zed", { lastActivity: "2026-12-20T10:00:00Z" }),
      lane("Old stage", {
        ...withCurrent,
        lastActivity: "2026-11-01T10:00:00Z",
      }),
      lane("Alpha", { lastActivity: "2026-12-20T10:00:00Z" }),
      lane("New stage", {
        ...withCurrent,
        lastActivity: "2026-12-19T10:00:00Z",
      }),
      lane("Fresh", { lastActivity: "2026-12-21T10:00:00Z" }),
      lane("Never"),
    ]);
    expect(names(sorted)).toEqual([
      "New stage",
      "Old stage",
      "Fresh",
      "Alpha",
      "Zed",
      "Never",
    ]);
  });

  it("does not change the list it is given", () => {
    const input = [lane("B"), lane("A", withCurrent)];
    sortLanes(input);
    expect(names(input)).toEqual(["B", "A"]);
  });
});

describe("splitLanes", () => {
  it("archived and empty projects wait behind Show all; the rest keep their order", () => {
    const lanes = [
      lane("One"),
      lane("Gone", { archived: true }),
      lane("Blank", { empty: true, openTasks: 0 }),
      lane("Two", withCurrent),
    ];
    const { shown, hidden } = splitLanes(lanes);
    expect(names(shown)).toEqual(["One", "Two"]);
    expect(names(hidden)).toEqual(["Gone", "Blank"]);
    expect(isQuietLane(lanes[1])).toBe(true);
    expect(isQuietLane(lanes[0])).toBe(false);
  });
});
