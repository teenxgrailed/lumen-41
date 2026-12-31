import { computeCohort, getAdminCohort } from "@/services/admin/cohort";

import { prisma } from "@/lib/prisma";

jest.mock("@/lib/prisma", () => ({
  prisma: { user: { findMany: jest.fn() }, task: { findMany: jest.fn() } },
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
      warnings: [],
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
            { source: { notIn: ["onboarding", "needt-first-replan-demo"] } },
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
