import {
  computeCohort,
  getAdminCohort,
  getAdminUserStart,
  typedOwnTask,
} from "@/services/admin/cohort";
import { assistantFacts } from "@/services/admin/cohort-assistant";

import { startingAnswers } from "@/lib/onboarding/answers";
import { prisma } from "@/lib/prisma";

jest.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findMany: jest.fn() },
    task: { findMany: jest.fn(), findFirst: jest.fn() },
  },
}));
jest.mock("@/services/admin/cohort-assistant", () => ({
  assistantFacts: jest.fn(async () => ({
    connected: new Map(),
    dailyAgent: new Set(),
  })),
  computeAssistant: jest.fn(() => ({ connectedAssistant: { people: 0 } })),
}));
jest.mock("@/lib/onboarding/server", () => ({
  ONBOARDING_SOURCE: "onboarding",
}));

const NOW = new Date("2026-12-31T09:00:00.000Z");
const at = (value: string) => new Date(`${value}:00.000Z`);
const user = (
  id: string,
  createdAt: string,
  lastActiveAt: string | null,
  done = false
) => ({
  id,
  createdAt: at(createdAt),
  lastActiveAt: lastActiveAt ? at(lastActiveAt) : null,
  onboardingCompletedAt: done ? at(createdAt) : null,
  userSettings: null as { onboarding: unknown } | null,
});

describe("computeCohort", () => {
  const range = { from: "2026-12-01", to: "2026-12-31" };

  it("counts returns out of the people who could have returned by then", () => {
    const cohort = computeCohort(
      range,
      [
        // three weeks ago: came back after nine days
        user("a", "2026-12-08T10:00", "2026-12-17T10:00", true),
        // three weeks ago: never after the first hour
        user("b", "2026-12-08T10:00", "2026-12-08T11:00", true),
        // eight days ago: 23 hours later is not a day later
        user("c", "2026-12-23T08:00", "2026-12-24T07:00"),
        // this morning: too early for any day
        user("d", "2026-12-31T08:00", "2026-12-31T08:30"),
        user("e", "2026-12-23T08:00", null),
      ],
      new Set(["a", "somebody-else"]),
      NOW
    );
    expect(cohort).toEqual({
      ...range,
      signups: 5,
      onboardingDone: 2,
      typedOwnTaskInOnboarding: { people: 0, outOf: 0 },
      firstOwnTask: 1,
      lastVisit: {
        cameBack: [
          { day: 1, people: 1, outOf: 4 },
          { day: 7, people: 1, outOf: 4 },
          { day: 14, people: 0, outOf: 2 },
        ],
        byDay: [
          { day: "2026-12-08", people: 1 },
          { day: "2026-12-17", people: 1 },
          { day: "2026-12-24", people: 1 },
          { day: "2026-12-31", people: 1 },
        ],
        unknown: 1,
      },
      warnings: [expect.stringMatching(/leaves out 2 who finished/)],
      generatedAt: NOW.toISOString(),
    });
  });

  it("says when the range starts before a date was stored", () => {
    const from = (day: string) =>
      computeCohort({ from: day, to: "2026-12-31" }, [], new Set(), NOW)
        .warnings;
    expect(from("2026-10-01")).toHaveLength(2);
    expect(from("2026-10-24")).toEqual([expect.stringMatching(/^Visits/)]);
    expect(from("2026-11-03")).toEqual([]);
  });

  it("answers zeros for an empty range", () => {
    expect(computeCohort(range, [], new Set(), NOW)).toMatchObject({
      signups: 0,
      firstOwnTask: 0,
      lastVisit: { byDay: [], unknown: 0 },
    });
  });
});

describe("a task typed inside onboarding", () => {
  // The flow's own starting point: ready-made tasks are already picked.
  const ready = startingAnswers();
  const typed = {
    ...ready,
    own: [
      { id: "own1", area: "work", title: "Call Anna", minutes: 15, rep: 1 },
    ],
  };

  it("tells a typed task from ready-made ones", () => {
    expect(ready.picks.length).toBeGreaterThan(0);
    expect(typedOwnTask(ready)).toBe(false);
    expect(typedOwnTask(typed)).toBe(true);
  });

  it("still counts a typed task that was switched off again", () => {
    expect(typedOwnTask({ ...typed, reps: { own1: 0 } })).toBe(true);
    expect(typedOwnTask({ ...typed, areas: ["fitness"] })).toBe(true);
  });

  it("does not guess without answers", () => {
    expect(typedOwnTask(null)).toBeNull();
    expect(typedOwnTask(undefined)).toBeNull();
    expect(typedOwnTask("broken")).toBeNull();
  });

  it("counts finished people only, says who it leaves out, gives no title", () => {
    const person = (id: string, onboarding: unknown, done = true) => ({
      ...user(id, "2026-12-10T10:00", "2026-12-10T10:30", done),
      userSettings: { onboarding },
    });
    const cohort = computeCohort(
      { from: "2026-12-01", to: "2026-12-31" },
      [
        person("a", typed),
        person("b", ready),
        person("c", null),
        person("d", typed, false),
      ],
      new Set(),
      NOW
    );
    expect(cohort.onboardingDone).toBe(3);
    expect(cohort.typedOwnTaskInOnboarding).toEqual({ people: 1, outOf: 2 });
    expect(cohort.warnings).toEqual([
      expect.stringMatching(/leaves out 1 who finished/),
      expect.stringMatching(/can be too low/),
    ]);
    expect(JSON.stringify(cohort)).not.toContain("Anna");
  });
});

describe("getAdminCohort", () => {
  const users = prisma.user.findMany as jest.Mock;
  const tasks = prisma.task.findMany as jest.Mock;
  const row = (id: string, more = {}) => ({
    ...user(id, "2026-12-10T10:00", "2026-12-10T10:30", true),
    name: null as string | null,
    email: `${id}@person.dev`,
    role: "user",
    sandboxKind: null,
    internal: false,
    ...more,
  });

  beforeEach(() => jest.clearAllMocks());

  it("leaves our own accounts out and lets no address or id through", async () => {
    users.mockResolvedValue([
      row("person"),
      row("boss", { role: "admin" }),
      row("flagged", { internal: true }),
      row("demo", { sandboxKind: "REVIEWER" }),
      row("bot", { email: "qa@anywhere.dev" }),
      row("staging", { email: null, name: "Schedule preview staging" }),
    ]);
    tasks.mockResolvedValue([{ userId: "person" }]);
    const cohort = await getAdminCohort("2026-12-01", undefined, NOW);
    expect(cohort).toMatchObject({
      from: "2026-12-01",
      to: "2026-12-31",
      signups: 1,
      onboardingDone: 1,
      firstOwnTask: 1,
    });
    expect(tasks.mock.calls[0][0].where.userId).toEqual({ in: ["person"] });
    expect(JSON.stringify(cohort)).not.toMatch(/person|@/);
  });

  it("includes the last day and asks only for tasks people made", async () => {
    users.mockResolvedValue([row("person")]);
    tasks.mockResolvedValue([]);
    await getAdminCohort("2026-12-01", "2026-12-10", NOW);
    expect(users.mock.calls[0][0].where.createdAt).toEqual({
      gte: at("2026-12-01T00:00"),
      lt: at("2026-12-11T00:00"),
    });
    expect(tasks.mock.calls[0][0].where).toMatchObject({
      isSample: false,
      recurrenceMasterId: null,
      AND: [
        // a stale task the idea sweep converted was still a task
        { OR: [{ kind: "TASK" }, { ideaSource: "converted" }] },
        {
          OR: [
            { source: null },
            {
              source: {
                notIn: ["onboarding", "needt-first-replan-demo", "habit"],
              },
            },
          ],
        },
        // imported and two-way synced tasks carry an external id too
        {
          OR: [
            { externalTaskId: null },
            { activities: { none: { action: "IMPORTED" } } },
          ],
        },
      ],
    });
  });

  it("does not look for tasks when nobody signed up", async () => {
    users.mockResolvedValue([]);
    expect(await getAdminCohort("2026-12-01", undefined, NOW)).toMatchObject({
      signups: 0,
    });
    expect(tasks).not.toHaveBeenCalled();
  });
});

describe("getAdminUserStart", () => {
  it("answers yes or no for one person, by the cohort's own rules", async () => {
    jest.mocked(prisma.task.findFirst).mockResolvedValue({ id: "t1" } as never);
    jest.mocked(assistantFacts).mockResolvedValue({
      connected: new Map([["u1", null]]),
      dailyAgent: new Set(),
    });
    await expect(getAdminUserStart("u1")).resolves.toEqual({
      hasOwnTask: true,
      aiConnected: true,
    });
    const query = jest.mocked(prisma.task.findFirst).mock.calls[0][0];
    expect(query?.select).toEqual({ id: true });
    expect(query?.where).toMatchObject({
      userId: { in: ["u1"] },
      isSample: false,
      recurrenceMasterId: null,
    });

    jest.mocked(prisma.task.findFirst).mockResolvedValue(null);
    jest.mocked(assistantFacts).mockResolvedValue({
      connected: new Map(),
      dailyAgent: new Set(),
    });
    await expect(getAdminUserStart("u2")).resolves.toEqual({
      hasOwnTask: false,
      aiConnected: false,
    });
  });
});
