import type { AgentScope } from "@/services/agent-hub/context";
import { claimItem } from "@/services/agent-hub/items";
import { createItemWithRecurrence } from "@/services/agent-hub/recurrences";
import { Prisma } from "@prisma/client";

import { isFeatureEnabled } from "@/lib/feature-flags";
import { prisma } from "@/lib/prisma";

import { DAILY_AGENT_PURPOSE, DAILY_AGENT_SKILL } from "../prompt";
import { setupDailyAgent, startDailyRun } from "../service";

jest.mock("@/lib/prisma", () => ({
  prisma: {
    hubRecurrence: { findFirst: jest.fn(), update: jest.fn() },
    hubItem: { findMany: jest.fn(), findFirst: jest.fn() },
    hubAgent: { update: jest.fn(), findUnique: jest.fn() },
    userSettings: { findUnique: jest.fn() },
    workspace: { findUnique: jest.fn() },
    task: { findMany: jest.fn() },
  },
}));
jest.mock("@/lib/feature-flags", () => ({ isFeatureEnabled: jest.fn() }));
jest.mock("@/services/agent-hub/recurrences", () => ({
  createItemWithRecurrence: jest.fn(),
}));
jest.mock("@/services/agent-hub/items", () => ({ claimItem: jest.fn() }));

const db = prisma as unknown as {
  hubRecurrence: { findFirst: jest.Mock; update: jest.Mock };
  hubItem: { findMany: jest.Mock; findFirst: jest.Mock };
  hubAgent: { update: jest.Mock; findUnique: jest.Mock };
  userSettings: { findUnique: jest.Mock };
  workspace: { findUnique: jest.Mock };
  task: { findMany: jest.Mock };
};
const key = { userId: "u1", workspaceId: "ws1" };

beforeEach(() => {
  jest.clearAllMocks();
  (isFeatureEnabled as jest.Mock).mockResolvedValue(true);
  db.userSettings.findUnique.mockResolvedValue({ timeZone: "Europe/Zurich" });
  db.hubItem.findMany.mockResolvedValue([]);
  db.hubItem.findFirst.mockResolvedValue(null);
  db.hubAgent.findUnique.mockResolvedValue(null);
  db.workspace.findUnique.mockResolvedValue({ kind: "PERSONAL" });
  db.task.findMany.mockResolvedValue([]);
});

describe("setupDailyAgent", () => {
  it("creates the recurrence with a fresh client key and the purpose", async () => {
    db.hubRecurrence.findFirst.mockResolvedValue(null);
    (createItemWithRecurrence as jest.Mock).mockResolvedValue({
      item: { recurrenceId: "rec1" },
    });
    await setupDailyAgent(key, { hour: 7, minute: 0 });
    const [scope, input, options] = (createItemWithRecurrence as jest.Mock).mock
      .calls[0];
    expect(scope.actor).toEqual({ kind: "owner" });
    expect(input.requiredSkills).toEqual([DAILY_AGENT_SKILL]);
    expect(input.clientRef).toMatch(/^daily-agent:ws1:\d+$/);
    expect(input.recurrence).toEqual({
      rrule: "FREQ=DAILY;BYHOUR=6;BYMINUTE=30;BYSECOND=0",
      timezone: "Europe/Zurich",
    });
    expect(options).toEqual({ purpose: DAILY_AGENT_PURPOSE });
    expect(db.hubRecurrence.update).toHaveBeenCalledWith({
      where: { id: "rec1" },
      data: { healthSince: expect.any(Date) },
    });
  });

  it("moves an existing one and restarts its health window", async () => {
    db.hubRecurrence.findFirst.mockResolvedValue({ id: "rec1" });
    await setupDailyAgent(key, { hour: 21, minute: 15, timezone: "UTC" });
    expect(createItemWithRecurrence).not.toHaveBeenCalled();
    expect(db.hubRecurrence.update).toHaveBeenCalledWith({
      where: { id: "rec1" },
      data: expect.objectContaining({
        rrule: "FREQ=DAILY;BYHOUR=20;BYMINUTE=45;BYSECOND=0",
        timezone: "UTC",
        active: true,
        healthAlertKey: null,
        healthSince: expect.any(Date),
      }),
    });
  });

  it("reads the winner when two setups race", async () => {
    db.hubRecurrence.findFirst.mockResolvedValue(null);
    (createItemWithRecurrence as jest.Mock).mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("unique", {
        code: "P2002",
        clientVersion: "test",
      })
    );
    await expect(
      setupDailyAgent(key, { hour: 7, minute: 0 })
    ).resolves.toBeDefined();
  });

  it("refuses when the kill switch is off", async () => {
    (isFeatureEnabled as jest.Mock).mockResolvedValue(false);
    await expect(
      setupDailyAgent(key, { hour: 7, minute: 0 })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("startDailyRun", () => {
  const scope = (skills: string[]) =>
    ({
      ...key,
      actor: { kind: "agent", agent: { id: "a1", skills } },
    }) as unknown as AgentScope;

  it("answers not_set_up without a recurrence", async () => {
    db.hubRecurrence.findFirst.mockResolvedValue(null);
    expect(await startDailyRun(scope([]))).toEqual({ status: "not_set_up" });
    expect(claimItem).not.toHaveBeenCalled();
  });

  it("merges the skill without replacing others, then claims the open run", async () => {
    db.hubRecurrence.findFirst.mockResolvedValue({
      id: "rec1",
      active: true,
      nextRunAt: null,
    });
    db.hubItem.findFirst.mockResolvedValue({ id: "item1" });
    (claimItem as jest.Mock).mockResolvedValue({ id: "item1" });
    const r = await startDailyRun(scope(["research"]));
    expect(db.hubAgent.update).toHaveBeenCalledWith({
      where: { id: "a1" },
      data: { skills: ["research", DAILY_AGENT_SKILL] },
    });
    expect(claimItem).toHaveBeenCalledWith(expect.anything(), {
      id: "item1",
      leaseMinutes: 60,
    });
    expect(r).toMatchObject({ status: "claimed", itemId: "item1" });
  });

  it("answers no_run_open with the next run time", async () => {
    const next = new Date("2026-12-20T05:30:00Z");
    db.hubRecurrence.findFirst.mockResolvedValue({
      id: "rec1",
      active: true,
      nextRunAt: next,
    });
    const r = await startDailyRun(scope([DAILY_AGENT_SKILL]));
    expect(db.hubAgent.update).not.toHaveBeenCalled();
    expect(r).toEqual({
      status: "no_run_open",
      nextRunAt: next.toISOString(),
    });
  });
});
