import { prisma } from "@/lib/prisma";

import { generateProactiveNudges } from "../proactive-assist";

jest.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findMany: jest.fn() },
    schedulingRun: { findFirst: jest.fn() },
    task: { findMany: jest.fn(), count: jest.fn() },
    hubItem: { findMany: jest.fn() },
    proactiveNudge: { createMany: jest.fn() },
  },
}));
jest.mock("@/lib/entitlements", () => ({
  canUseAdvancedNudges: jest.fn().mockResolvedValue({ allowed: true }),
}));
jest.mock("@/lib/work-week-server", () => ({
  loadWeekHours: jest.fn().mockResolvedValue([]),
}));
jest.mock("../../goals/check-in", () => ({
  goalCheckInDrafts: jest.fn().mockResolvedValue([]),
}));
jest.mock("@/lib/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const db = prisma as unknown as {
  user: { findMany: jest.Mock };
  schedulingRun: { findFirst: jest.Mock };
  task: { findMany: jest.Mock; count: jest.Mock };
  hubItem: { findMany: jest.Mock };
  proactiveNudge: { createMany: jest.Mock };
};

const NOW = new Date("2026-12-12T12:00:00Z");
const LONG_AGO = new Date("2026-12-01T00:00:00Z");
const SOON = new Date("2026-12-12T12:10:00Z");

const task = (id: string, title: string, over: object = {}) => ({
  id,
  title,
  deadline: LONG_AGO,
  dueDate: null,
  scheduledStart: null,
  scheduledEnd: null,
  estimatedMinutes: null,
  duration: null,
  focusSessions: [],
  ...over,
});

const created = () =>
  db.proactiveNudge.createMany.mock.calls.map(
    (call) => call[0].data[0] as { taskId: string; type: string }
  );

beforeEach(() => {
  jest.clearAllMocks();
  db.user.findMany.mockResolvedValue([
    {
      id: "u1",
      userSettings: { timeZone: "Europe/Zurich" },
      focusPreferences: null,
    },
  ]);
  db.schedulingRun.findFirst.mockResolvedValue(null);
  db.task.count.mockResolvedValue(0);
  db.hubItem.findMany.mockResolvedValue([]);
  db.proactiveNudge.createMany.mockResolvedValue({ count: 1 });
});

describe("agent tasks get no overdue, deadline or focus nudge", () => {
  it("skips a task titled with an agent's tag, keeps the person's own", async () => {
    db.task.findMany.mockResolvedValue([
      task("a", "[grok:Needt Social] Post: IG, X, Threads"),
      task("b", "Call the landlord"),
    ]);
    await generateProactiveNudges(NOW);
    expect(created()).toEqual([
      expect.objectContaining({ taskId: "b", type: "OVERDUE_TASK" }),
    ]);
  });

  it("skips every nudge kind for an agent task: deadline at risk and missed focus too", async () => {
    db.task.findMany.mockResolvedValue([
      task("a", "[claude] Review the PR", {
        deadline: SOON,
        estimatedMinutes: 120,
        scheduledStart: new Date("2026-12-12T08:00:00Z"),
        scheduledEnd: new Date("2026-12-12T09:00:00Z"),
      }),
    ]);
    await generateProactiveNudges(NOW);
    expect(created()).toEqual([]);
  });

  it("skips the tasks the hub made for an escalation or a no-agent alert", async () => {
    db.task.findMany.mockResolvedValue([
      task("esc", "Decide: ship the landing?"),
      task("none", "No agent for: research"),
      task("own", "Pay the invoice"),
    ]);
    db.hubItem.findMany.mockResolvedValue([
      { escalationTaskId: "esc", noAgentTaskId: null },
      { escalationTaskId: null, noAgentTaskId: "none" },
    ]);
    await generateProactiveNudges(NOW);
    expect(created().map((nudge) => nudge.taskId)).toEqual(["own"]);
    expect(db.hubItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: "u1",
          OR: [
            { escalationTaskId: { in: ["esc", "none", "own"] } },
            { noAgentTaskId: { in: ["esc", "none", "own"] } },
          ],
        },
      })
    );
  });
});
