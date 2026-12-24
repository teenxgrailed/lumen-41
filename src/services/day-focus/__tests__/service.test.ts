import {
  DayFocusError,
  acceptProposal,
  assertDayFocusOn,
  dismissProposal,
  getDayFocus,
  getRotation,
  loadPlannedFocus,
  proposeFocus,
  setDayFocus,
  setRotation,
} from "..";

type Row = {
  id: string;
  userId: string;
  date: Date;
  kind: string;
  projectId: string;
  position: number;
  note: string | null;
  proposedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};
type Rule = {
  userId: string;
  weekday: number;
  projectId: string;
  position: number;
};

const state = {
  rows: [] as Row[],
  rules: [] as Rule[],
  flag: true,
  seq: 0,
  clock: new Date("2026-12-21T09:00:00Z"),
  projects: [] as {
    id: string;
    name: string;
    color: string | null;
    icon: string | null;
    coverUrl: string | null;
    status: string;
  }[],
};

type Where = Record<string, unknown>;
const matches = (row: Row, where: Where): boolean => {
  for (const [key, value] of Object.entries(where)) {
    if (key === "OR") {
      if (!(value as Where[]).some((w) => matches(row, w))) return false;
      continue;
    }
    const actual = (row as unknown as Where)[key];
    if (value && typeof value === "object" && !(value instanceof Date)) {
      const v = value as Record<string, unknown>;
      if ("in" in v && !(v.in as unknown[]).includes(actual)) return false;
      const time = (actual as Date | undefined)?.getTime?.();
      if ("lt" in v && !(time! < (v.lt as Date).getTime())) return false;
      if ("gte" in v && !(time! >= (v.gte as Date).getTime())) return false;
      if ("lte" in v && !(time! <= (v.lte as Date).getTime())) return false;
    } else if (value instanceof Date) {
      if ((actual as Date).getTime() !== value.getTime()) return false;
    } else if (actual !== value) return false;
  }
  return true;
};

jest.mock("@/lib/feature-flags", () => ({
  dayFocusEnabled: async () => state.flag,
}));
jest.mock("@/services/day-plan/settings", () => ({
  userTimeZone: async () => "UTC",
}));
jest.mock("@/lib/prisma", () => {
  const focus = {
    findMany: async ({ where }: { where: Where }) =>
      state.rows.filter((r) => matches(r, where)),
    findUnique: async ({
      where,
    }: {
      where: { userId_date_kind_projectId: Where };
    }) =>
      state.rows.find((r) => matches(r, where.userId_date_kind_projectId)) ??
      null,
    findFirst: async ({ where }: { where: Where }) =>
      state.rows.find((r) => matches(r, where)) ?? null,
    create: async ({ data }: { data: Partial<Row> }) => {
      const row = {
        note: null,
        proposedBy: null,
        position: 0,
        ...data,
        id: `f${++state.seq}`,
        createdAt: new Date(state.clock.getTime() + state.seq),
        updatedAt: state.clock,
      } as Row;
      state.rows.push(row);
      return row;
    },
    createMany: async ({ data }: { data: Partial<Row>[] }) => {
      for (const d of data) await focus.create({ data: d });
    },
    update: async ({ where, data }: { where: { id: string }; data: Row }) => {
      const row = state.rows.find((r) => r.id === where.id)!;
      Object.assign(row, data, { updatedAt: state.clock });
      return row;
    },
    delete: async ({ where }: { where: { id: string } }) => {
      state.rows = state.rows.filter((r) => r.id !== where.id);
    },
    deleteMany: async ({ where }: { where: Where }) => {
      state.rows = state.rows.filter((r) => !matches(r, where));
    },
  };
  return {
    prisma: {
      userDayFocus: focus,
      userDayFocusRule: {
        findMany: async () => state.rules,
        deleteMany: async ({ where }: { where: { weekday: number } }) => {
          state.rules = state.rules.filter((r) => r.weekday !== where.weekday);
        },
        createMany: async ({ data }: { data: Rule[] }) => {
          state.rules.push(...data);
        },
      },
      project: {
        findMany: async ({ where }: { where: { id?: { in: string[] } } }) =>
          state.projects.filter((p) => !where.id || where.id.in.includes(p.id)),
      },
      $transaction: async (ops: unknown[]) => Promise.all(ops),
    },
  };
});

const U = "u1";
const now = () => state.clock;
const project = (id: string, status = "active") => ({
  id,
  name: id.toUpperCase(),
  color: null,
  icon: null,
  coverUrl: null,
  status,
});

// The writes read the day back with the real clock, which sweeps past proposals:
// hold Date at the fixture's day, or these tests fail once that day is over.
beforeAll(() => {
  jest.useFakeTimers({
    now: state.clock,
    doNotFake: ["nextTick", "queueMicrotask", "setImmediate", "setTimeout"],
  });
});
afterAll(() => {
  jest.useRealTimers();
});

beforeEach(() => {
  state.rows = [];
  state.rules = [];
  state.flag = true;
  state.seq = 0;
  state.projects = ["needt", "resale", "dms", "german", "old"].map((id) =>
    project(id, id === "old" ? "archived" : "active")
  );
});

const code = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return null;
  } catch (error) {
    return error instanceof DayFocusError ? error.code : String(error);
  }
};

describe("setDayFocus", () => {
  it("replaces the list and the same call twice changes nothing more", async () => {
    const input = {
      date: "2026-12-22",
      kind: "planned" as const,
      projectIds: ["needt", "resale"],
    };
    await setDayFocus(U, input);
    const first = [...state.rows].map(({ projectId, position }) => ({
      projectId,
      position,
    }));
    const day = await setDayFocus(U, input);
    expect(
      state.rows.map(({ projectId, position }) => ({ projectId, position }))
    ).toEqual(first);
    expect(day.planned.map((p) => [p.project.id, p.source])).toEqual([
      ["needt", "manual"],
      ["resale", "manual"],
    ]);
    await setDayFocus(U, { ...input, projectIds: ["dms"] });
    expect(state.rows.filter((r) => r.kind === "planned")).toHaveLength(1);
  });

  it("clearing a day lets the rotation show again", async () => {
    await setRotation(U, { rules: { "2": ["german"] } }); // Tuesday
    await setDayFocus(U, {
      date: "2026-12-22",
      kind: "planned",
      projectIds: ["needt"],
    });
    let { days } = await getDayFocus(
      U,
      { from: "2026-12-22", to: "2026-12-22" },
      now()
    );
    expect(days[0].planned[0].source).toBe("manual");
    await setDayFocus(U, {
      date: "2026-12-22",
      kind: "planned",
      projectIds: [],
    });
    ({ days } = await getDayFocus(
      U,
      { from: "2026-12-22", to: "2026-12-22" },
      now()
    ));
    expect(days[0].planned.map((p) => [p.project.id, p.source])).toEqual([
      ["german", "rotation"],
    ]);
  });

  it("test_agent_set_refused: an agent writes nothing", async () => {
    expect(
      await code(
        setDayFocus(
          U,
          { date: "2026-12-22", kind: "planned", projectIds: ["needt"] },
          "agent"
        )
      )
    ).toBe("agent_proposes_only");
    expect(
      await code(setRotation(U, { rules: { "1": ["needt"] } }, "agent"))
    ).toBe("agent_proposes_only");
    expect(state.rows).toHaveLength(0);
    expect(state.rules).toHaveLength(0);
  });

  it("refuses unknown and archived projects", async () => {
    const set = (projectIds: string[]) =>
      setDayFocus(U, { date: "2026-12-22", kind: "planned", projectIds });
    expect(await code(set(["missing"]))).toBe("not_found");
    expect(await code(set(["old"]))).toBe("not_found");
  });

  it("an archived project drops out of reads and the scheduler map but its row stays", async () => {
    await setDayFocus(U, {
      date: "2026-12-22",
      kind: "planned",
      projectIds: ["needt", "dms"],
    });
    state.projects = state.projects.map((p) =>
      p.id === "dms" ? { ...p, status: "archived" } : p
    );
    const { days } = await getDayFocus(
      U,
      { from: "2026-12-22", to: "2026-12-22" },
      now()
    );
    expect(days[0].planned.map((p) => p.project.id)).toEqual(["needt"]);
    expect(state.rows).toHaveLength(2);
    expect(
      (await loadPlannedFocus(U, ["2026-12-22"])).get("2026-12-22")
    ).toEqual(["needt"]);
  });
});

describe("rotation", () => {
  it("replaces one weekday and leaves the others", async () => {
    await setRotation(U, { rules: { "1": ["needt"], "2": ["resale", "dms"] } });
    await setRotation(U, { rules: { "2": [] } });
    const rotation = await getRotation(U);
    expect(Object.keys(rotation)).toEqual(["1"]);
    expect(rotation["1"][0].id).toBe("needt");
  });
});

describe("proposals", () => {
  const propose = (date: string, projectId: string, by = "claude") =>
    proposeFocus(U, { date, projectId, note: "why" }, by, now());

  it("is never planned and never read by the scheduler", async () => {
    await propose("2026-12-22", "needt");
    const { days } = await getDayFocus(
      U,
      { from: "2026-12-22", to: "2026-12-22" },
      now()
    );
    expect(days[0].planned).toEqual([]);
    expect(days[0].proposed.map((p) => [p.project.id, p.note, p.by])).toEqual([
      ["needt", "why", "claude"],
    ]);
    expect((await loadPlannedFocus(U, ["2026-12-22"])).size).toBe(0);
  });

  it("refuses the past, an unknown project and one already planned", async () => {
    expect(await code(propose("2026-12-20", "needt"))).toBe("invalid_date");
    expect(await code(propose("2026-12-22", "missing"))).toBe("not_found");
    await setDayFocus(U, {
      date: "2026-12-22",
      kind: "planned",
      projectIds: ["needt"],
    });
    expect(await code(propose("2026-12-22", "needt"))).toBe("already_planned");
  });

  it("proposing the same twice keeps one", async () => {
    await propose("2026-12-22", "needt");
    await propose("2026-12-22", "needt");
    expect(state.rows.filter((r) => r.kind === "proposed")).toHaveLength(1);
  });

  it("caps three per date: another agent is refused, the same agent replaces its oldest", async () => {
    await propose("2026-12-22", "needt", "claude");
    await propose("2026-12-22", "resale", "claude");
    await propose("2026-12-22", "dms", "claude");
    expect(await code(propose("2026-12-22", "german", "gpt"))).toBe("day_full");
    await propose("2026-12-22", "german", "claude");
    const open = state.rows
      .filter((r) => r.kind === "proposed")
      .map((r) => r.projectId);
    expect(open).toHaveLength(3);
    expect(open).not.toContain("needt");
    expect(open).toContain("german");
  });

  it("caps fourteen per person", async () => {
    const dates = Array.from({ length: 5 }, (_, i) => `2026-12-${22 + i}`);
    let n = 0;
    for (const date of dates) {
      for (const id of ["needt", "resale", "dms"]) {
        if (n === 14) break;
        await propose(date, id, "claude");
        n += 1;
      }
    }
    expect(state.rows.filter((r) => r.kind === "proposed")).toHaveLength(14);
    expect(await code(propose("2026-12-30", "german", "gpt"))).toBe("day_full");
    await propose("2026-12-30", "german", "claude");
    expect(state.rows.filter((r) => r.kind === "proposed")).toHaveLength(14);
  });

  it("accept appends to planned; a full day refuses and names the cap", async () => {
    const { id } = await propose("2026-12-22", "resale");
    await setDayFocus(U, {
      date: "2026-12-22",
      kind: "planned",
      projectIds: ["needt"],
    });
    const day = await acceptProposal(U, id);
    expect(day.planned.map((p) => p.project.id)).toEqual(["needt", "resale"]);
    expect(day.proposed).toEqual([]);

    await setDayFocus(U, {
      date: "2026-12-23",
      kind: "planned",
      projectIds: ["needt", "resale", "dms"],
    });
    const other = await propose("2026-12-23", "german");
    expect(await code(acceptProposal(U, other.id))).toBe("day_full");
    expect(state.rows.some((r) => r.id === other.id)).toBe(true);
  });

  it("an agent cannot accept", async () => {
    const { id } = await propose("2026-12-22", "needt");
    expect(await code(acceptProposal(U, id, "agent"))).toBe(
      "agent_proposes_only"
    );
  });

  it("dismiss is remembered for 7 days, then forgotten", async () => {
    const { id } = await propose("2026-12-22", "needt");
    const day = await dismissProposal(U, id);
    expect(day.proposed).toEqual([]);
    expect(await code(propose("2026-12-22", "needt"))).toBe("already_planned");

    // eight days later the memory is gone
    state.clock = new Date("2026-12-29T09:00:00Z");
    await getDayFocus(U, { from: "2026-12-29", to: "2026-12-29" }, state.clock);
    expect(state.rows.filter((r) => r.kind === "dismissed")).toHaveLength(0);
    state.clock = new Date("2026-12-21T09:00:00Z");
  });

  it("a proposal for a day that has passed is removed on the next read", async () => {
    await propose("2026-12-22", "needt");
    state.clock = new Date("2026-12-23T09:00:00Z");
    await getDayFocus(U, { from: "2026-12-23", to: "2026-12-23" }, state.clock);
    expect(state.rows).toHaveLength(0);
    state.clock = new Date("2026-12-21T09:00:00Z");
  });

  it("an unknown or foreign proposal is not found", async () => {
    expect(await code(dismissProposal(U, "nope"))).toBe("not_found");
    expect(await code(acceptProposal("someone-else", "f1"))).toBe("not_found");
  });
});

describe("flag off", () => {
  it("test_flag_off_404: the guard throws disabled and the scheduler loads nothing", async () => {
    state.flag = false;
    await setDayFocus(U, {
      date: "2026-12-22",
      kind: "planned",
      projectIds: ["needt"],
    });
    expect(await code(assertDayFocusOn(U))).toBe("disabled");
    expect(await loadPlannedFocus(U, ["2026-12-22"])).toEqual(new Map());
  });

  it("reads reject a range over 62 days", async () => {
    expect(
      await code(
        getDayFocus(U, { from: "2026-01-01", to: "2026-04-01" }, now())
      )
    ).toBe("range_too_large");
  });
});
