import { DayFocusError } from "../rules";
import {
  type FocusRow,
  addDaysToKey,
  dateRange,
  focusSetSchema,
  plannedFocusMap,
  proposalSchema,
  resolveDayFocus,
  rotationSchema,
} from "../rules";

const row = (over: Partial<FocusRow>): FocusRow => ({
  id: "r",
  date: "2026-12-22",
  kind: "planned",
  projectId: "needt",
  position: 0,
  note: null,
  proposedBy: null,
  ...over,
});

describe("resolveDayFocus", () => {
  const rules = [
    { weekday: 2, projectId: "resale", position: 0 }, // Tuesday
    { weekday: 2, projectId: "needt", position: 1 },
  ];

  it("stored rows beat the rotation and keep their order", () => {
    const [day] = resolveDayFocus({
      dates: ["2026-12-22"],
      rows: [
        row({ projectId: "b", position: 1 }),
        row({ projectId: "a", position: 0 }),
      ],
      rules,
    });
    expect(day.planned).toEqual([
      { projectId: "a", source: "manual" },
      { projectId: "b", source: "manual" },
    ]);
  });

  it("the rotation fills a day with no stored planned rows", () => {
    const [day] = resolveDayFocus({ dates: ["2026-12-22"], rows: [], rules });
    expect(day.planned).toEqual([
      { projectId: "resale", source: "rotation" },
      { projectId: "needt", source: "rotation" },
    ]);
  });

  it("the weekday follows the date (2026-12-23 is a Wednesday)", () => {
    const [day] = resolveDayFocus({ dates: ["2026-12-23"], rows: [], rules });
    expect(day.planned).toEqual([]);
  });

  it("worked is never derived from the rotation", () => {
    const [day] = resolveDayFocus({ dates: ["2026-12-22"], rows: [], rules });
    expect(day.worked).toEqual([]);
  });

  it("worked and proposed sit beside planned", () => {
    const [day] = resolveDayFocus({
      dates: ["2026-12-22"],
      rows: [
        row({ kind: "planned", projectId: "needt" }),
        row({ kind: "worked", projectId: "dms" }),
        row({
          id: "p1",
          kind: "proposed",
          projectId: "resale",
          note: "4 open tasks",
          proposedBy: "claude",
        }),
      ],
      rules: [],
    });
    expect(day.planned.map((p) => p.projectId)).toEqual(["needt"]);
    expect(day.worked).toEqual(["dms"]);
    expect(day.proposed).toEqual([
      { id: "p1", projectId: "resale", note: "4 open tasks", by: "claude" },
    ]);
  });

  it("unavailable projects are dropped everywhere without the rotation taking over", () => {
    const [day] = resolveDayFocus({
      dates: ["2026-12-22"],
      rows: [row({ projectId: "old" })],
      rules,
      unavailable: new Set(["old"]),
    });
    expect(day.planned).toEqual([]);
  });

  it("dismissed rows are never shown", () => {
    const [day] = resolveDayFocus({
      dates: ["2026-12-22"],
      rows: [row({ kind: "dismissed" })],
      rules: [],
    });
    expect(day.proposed).toEqual([]);
    expect(day.planned).toEqual([]);
  });

  it("a Monday rule fires on Monday across a DST change week", () => {
    const days = resolveDayFocus({
      dates: ["2026-03-29", "2026-03-30"],
      rows: [],
      rules: [{ weekday: 1, projectId: "needt", position: 0 }],
    });
    expect(days.map((d) => d.planned.length)).toEqual([0, 1]);
  });
});

describe("plannedFocusMap", () => {
  it("holds planned only: worked and proposed never reach the scheduler", () => {
    const map = plannedFocusMap({
      dates: ["2026-12-22", "2026-12-23"],
      rows: [
        row({ kind: "worked", projectId: "dms" }),
        row({ date: "2026-12-23", kind: "proposed", projectId: "dms" }),
      ],
      rules: [],
    });
    expect(map.size).toBe(0);
  });

  it("holds stored rows then rotation", () => {
    const map = plannedFocusMap({
      dates: ["2026-12-21", "2026-12-22"],
      rows: [row({ date: "2026-12-21", projectId: "x" })],
      rules: [{ weekday: 2, projectId: "r", position: 0 }],
    });
    expect(map.get("2026-12-21")).toEqual(["x"]);
    expect(map.get("2026-12-22")).toEqual(["r"]);
  });
});

describe("input", () => {
  it("refuses a fourth project and duplicates", () => {
    const base = { date: "2026-12-22", kind: "planned" as const };
    expect(
      focusSetSchema.safeParse({ ...base, projectIds: ["a", "b", "c", "d"] })
        .success
    ).toBe(false);
    expect(
      focusSetSchema.safeParse({ ...base, projectIds: ["a", "a"] }).success
    ).toBe(false);
    expect(
      focusSetSchema.safeParse({ ...base, projectIds: ["a", "b", "c"] }).success
    ).toBe(true);
    expect(focusSetSchema.safeParse({ ...base, projectIds: [] }).success).toBe(
      true
    );
  });

  it("refuses kind proposed in a set and weekdays outside 1..7", () => {
    expect(
      focusSetSchema.safeParse({
        date: "2026-12-22",
        kind: "proposed",
        projectIds: [],
      }).success
    ).toBe(false);
    expect(rotationSchema.safeParse({ rules: { "8": [] } }).success).toBe(
      false
    );
    expect(rotationSchema.safeParse({ rules: { "5": ["a"] } }).success).toBe(
      true
    );
  });

  it("caps the note at 200 characters", () => {
    const body = { date: "2026-12-22", projectId: "a" };
    expect(
      proposalSchema.safeParse({ ...body, note: "x".repeat(201) }).success
    ).toBe(false);
    expect(proposalSchema.safeParse({ ...body, note: "ok" }).success).toBe(
      true
    );
  });
});

describe("dates", () => {
  it("lists a range and refuses more than 62 days", () => {
    expect(dateRange("2026-12-30", "2027-01-01")).toEqual([
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
    ]);
    expect(() => dateRange("2026-01-01", "2026-04-01")).toThrow(DayFocusError);
    try {
      dateRange("2026-01-01", "2026-04-01");
    } catch (error) {
      expect((error as DayFocusError).message).toContain("62");
    }
  });

  it("adds days across month ends", () => {
    expect(addDaysToKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(() => dateRange("2026-02-30", "2026-03-02")).toThrow(DayFocusError);
  });
});
