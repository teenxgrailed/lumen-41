import type { AgentScope } from "@/services/agent-hub/context";
import { claimItem } from "@/services/agent-hub/items";
import {
  createItemWithRecurrence,
  processDueRecurrence,
} from "@/services/agent-hub/recurrences";
import { Prisma } from "@prisma/client";

import { isFeatureEnabled } from "@/lib/feature-flags";
import { prisma } from "@/lib/prisma";

import { DAILY_AGENT_PURPOSE, DAILY_AGENT_SKILL } from "../prompt";
import { groomingQueue, setupDailyAgent, startDailyRun } from "../service";

jest.mock("@/lib/prisma", () => ({
  prisma: {
    hubRecurrence: { findFirst: jest.fn(), update: jest.fn() },
    hubItem: { findMany: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
    hubAgent: { update: jest.fn(), findUnique: jest.fn() },
    userSettings: { findUnique: jest.fn() },
    workspace: { findUnique: jest.fn() },
    task: { findMany: jest.fn() },
    $queryRaw: jest.fn(),
    $transaction: jest.fn(),
  },
}));
jest.mock("@/lib/feature-flags", () => ({ isFeatureEnabled: jest.fn() }));
jest.mock("@/services/agent-hub/recurrences", () => ({
  createItemWithRecurrence: jest.fn(),
  processDueRecurrence: jest.fn(),
}));
jest.mock("@/services/agent-hub/items", () => ({ claimItem: jest.fn() }));

const db = prisma as unknown as {
  hubRecurrence: { findFirst: jest.Mock; update: jest.Mock };
  hubItem: { findMany: jest.Mock; findFirst: jest.Mock; update: jest.Mock };
  hubAgent: { update: jest.Mock; findUnique: jest.Mock };
  userSettings: { findUnique: jest.Mock };
  workspace: { findUnique: jest.Mock };
  task: { findMany: jest.Mock };
  $queryRaw: jest.Mock;
  $transaction: jest.Mock;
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
  db.$queryRaw.mockResolvedValue([]);
  db.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
    fn(prisma)
  );
});

describe("setupDailyAgent", () => {
  it("creates the recurrence with a fresh client key and the purpose", async () => {
    db.hubRecurrence.findFirst.mockResolvedValue(null);
    (createItemWithRecurrence as jest.Mock).mockResolvedValue({
      item: { recurrenceId: "rec1" },
    });
    await setupDailyAgent(key, { times: [{ hour: 7, minute: 0 }] });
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
    await setupDailyAgent(key, {
      times: [{ hour: 21, minute: 15 }],
      timezone: "UTC",
    });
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
      setupDailyAgent(key, { times: [{ hour: 7, minute: 0 }] })
    ).resolves.toBeDefined();
  });

  it("refuses when the kill switch is off", async () => {
    (isFeatureEnabled as jest.Mock).mockResolvedValue(false);
    await expect(
      setupDailyAgent(key, { times: [{ hour: 7, minute: 0 }] })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("setupDailyAgent times", () => {
  it("a new one with no times named gets one visit at 07:00", async () => {
    db.hubRecurrence.findFirst.mockResolvedValue(null);
    (createItemWithRecurrence as jest.Mock).mockResolvedValue({ item: {} });
    await setupDailyAgent(key, {});
    const [, input] = (createItemWithRecurrence as jest.Mock).mock.calls[0];
    expect(input.recurrence.rrule).toBe(
      "FREQ=DAILY;BYHOUR=6;BYMINUTE=30;BYSECOND=0"
    );
  });

  it("one already set up keeps its own times when none are named", async () => {
    const rrule = "FREQ=DAILY;BYHOUR=6,12,18;BYMINUTE=30;BYSECOND=0";
    db.hubRecurrence.findFirst.mockResolvedValue({ id: "rec1", rrule });
    await setupDailyAgent(key, {});
    expect(db.hubRecurrence.update).toHaveBeenCalledWith({
      where: { id: "rec1" },
      data: expect.objectContaining({ rrule }),
    });
  });

  it("writes three times as one rule", async () => {
    db.hubRecurrence.findFirst.mockResolvedValue({ id: "rec1" });
    await setupDailyAgent(key, {
      times: [
        { hour: 7, minute: 0 },
        { hour: 13, minute: 0 },
        { hour: 19, minute: 0 },
      ],
      timezone: "UTC",
    });
    expect(db.hubRecurrence.update).toHaveBeenCalledWith({
      where: { id: "rec1" },
      data: expect.objectContaining({
        rrule: "FREQ=DAILY;BYHOUR=6,12,18;BYMINUTE=30;BYSECOND=0",
      }),
    });
  });

  it("refuses times on different minutes", async () => {
    await expect(
      setupDailyAgent(key, {
        times: [
          { hour: 7, minute: 0 },
          { hour: 13, minute: 15 },
        ],
      })
    ).rejects.toThrow("same minute");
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
    expect(r).toMatchObject({
      status: "claimed",
      itemId: "item1",
      mode: "full",
    });
  });

  it("makes a later run the same day light and passes answers and asked questions", async () => {
    const now = new Date("2026-12-19T12:05:00Z");
    db.hubRecurrence.findFirst.mockResolvedValue({
      id: "rec1",
      active: true,
      nextRunAt: null,
      timezone: "UTC",
    });
    db.hubItem.findFirst.mockResolvedValue({ id: "item2" });
    db.hubItem.findMany.mockResolvedValue([
      {
        closedAt: new Date("2026-12-19T06:10:00Z"),
        createdAt: new Date("2026-12-19T06:00:00Z"),
        result: {
          data: {
            questions: ["Keep the projector task?"],
            changes: [{ taskId: "t1", action: "moved" }],
          },
          ownerAnswers: [
            { question: "Keep the projector task?", answer: "no", at: "x" },
          ],
        },
      },
      {
        closedAt: new Date("2026-12-18T06:10:00Z"),
        createdAt: new Date("2026-12-18T06:00:00Z"),
        result: { data: { changes: [{ taskId: "t1", action: "dated" }] } },
      },
    ]);
    db.task.findMany.mockImplementation(
      (args: { where: Record<string, unknown> }) =>
        Promise.resolve(
          "dueDate" in args.where
            ? [
                {
                  id: "t1",
                  title: "Order dyson",
                  dueDate: new Date("2026-12-18T00:00:00Z"),
                  scheduledStart: null,
                  updatedAt: new Date("2026-12-19T06:05:00Z"),
                  projectId: null,
                  entry: "Open Order dyson and do 10 minutes",
                  rescheduleCount: 0,
                  isAutoScheduled: false,
                },
                {
                  id: "bot1",
                  title: "[grok:Needt Social] Post X",
                  dueDate: new Date("2026-12-18T00:00:00Z"),
                  scheduledStart: null,
                  updatedAt: new Date("2026-12-19T06:05:00Z"),
                  projectId: null,
                  entry: null,
                  rescheduleCount: 0,
                  isAutoScheduled: false,
                },
              ]
            : []
        )
    );
    (claimItem as jest.Mock).mockResolvedValue({ id: "item2" });
    const r = (await startDailyRun(scope([DAILY_AGENT_SKILL]), now)) as {
      mode: string;
      askedToday: string[];
      answers: { answer: string }[];
      queue: {
        overdue: Record<string, unknown>[];
        undated?: unknown;
        changedSinceLastRun: unknown[];
      };
    };
    expect(r.mode).toBe("light");
    expect(r.askedToday).toEqual(["Keep the projector task?"]);
    expect(r.answers.map((a) => a.answer)).toEqual(["no"]);
    expect(r.queue.undated).toBeUndefined();
    expect(r.queue.overdue).toEqual([
      expect.objectContaining({
        id: "t1",
        moves: 2,
        stopMoving: true,
        genericEntry: true,
        notScheduled: true,
      }),
    ]);
  });

  it("opens the next run early when the AI comes before it is due", async () => {
    const next = new Date(Date.now() + 60 * 60 * 1000);
    const rec = { id: "rec1", active: true, nextRunAt: next };
    db.hubRecurrence.findFirst.mockResolvedValue(rec);
    db.$queryRaw.mockResolvedValue([{ id: "rec1" }]);
    (db.hubRecurrence as unknown as { findUnique: jest.Mock }).findUnique = jest
      .fn()
      .mockResolvedValue(rec);
    (processDueRecurrence as jest.Mock).mockResolvedValue({
      kind: "spawned",
      itemId: "early1",
    });
    (claimItem as jest.Mock).mockResolvedValue({ id: "early1" });
    const r = await startDailyRun(scope([DAILY_AGENT_SKILL]));
    expect(processDueRecurrence).toHaveBeenCalledWith(
      expect.anything(),
      rec,
      expect.any(Date),
      { early: true }
    );
    expect(r).toMatchObject({ status: "claimed", itemId: "early1" });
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

describe("getDailyAgent report changes", () => {
  it("keeps only the person's own tasks and takes titles from Needt", async () => {
    const { getDailyAgent } = await import("../service");
    const closed = new Date("2026-12-19T06:00:00Z");
    db.hubRecurrence.findFirst.mockResolvedValue({
      id: "rec1",
      active: true,
      createdAt: new Date("2026-12-10T00:00:00Z"),
      rrule: "FREQ=DAILY;BYHOUR=6;BYMINUTE=30;BYSECOND=0",
      timezone: "UTC",
      nextRunAt: null,
    });
    const done = {
      id: "item1",
      status: "done",
      createdAt: closed,
      closedAt: closed,
      claimedByAgentId: null,
      result: {
        summary: "ok",
        data: {
          changes: [
            { taskId: "t1", action: "moved" },
            { taskId: "foreign", action: "done" },
            { taskId: "t2", action: "<script>" },
            "junk",
          ],
        },
      },
    };
    db.hubItem.findMany.mockResolvedValue([done]);
    db.hubItem.findFirst.mockResolvedValue(done);
    db.task.findMany.mockResolvedValue([
      { id: "t1", title: "Pay rent" },
      { id: "t2", title: "Call the bank" },
    ]);
    const view = await getDailyAgent(key);
    expect(view.lastReport?.changes).toEqual([
      { taskId: "t1", action: "moved", title: "Pay rent", project: null },
      {
        taskId: "t2",
        action: "updated",
        title: "Call the bank",
        project: null,
      },
    ]);
    expect(db.task.findMany.mock.calls[0][0].where).toMatchObject({
      userId: "u1",
    });
  });
});

describe("getDailyAgent report for the status screen", () => {
  const rec = {
    id: "rec1",
    active: true,
    createdAt: new Date("2026-12-10T00:00:00Z"),
    rrule: "FREQ=DAILY;BYHOUR=6,12,18;BYMINUTE=30;BYSECOND=0",
    timezone: "UTC",
    nextRunAt: null,
  };
  const closed = new Date("2026-12-19T06:10:00Z");
  const done = {
    id: "item1",
    status: "done",
    createdAt: closed,
    closedAt: closed,
    claimedByAgentId: null,
    result: {
      summary: "Moved 2 tasks off Saturday.\nOne question.",
      data: {
        changes: [
          {
            taskId: "t1",
            action: "moved",
            from: "2026-12-18",
            to: "2026-12-21",
          },
          { taskId: "t2", action: "dated", from: null, to: "bad date" },
        ],
        questions: [
          "Plain question?",
          {
            text: "Sunday or Someday?",
            options: ["Sunday", "Someday", "x", "y"],
            taskId: "t1",
          },
        ],
        toConfirm: [
          { taskId: "t2", why: "Invoice paid on 16 Dec." },
          { taskId: "foreign", why: "not mine" },
        ],
      },
      ownerAnswers: [{ question: "Plain question?", answer: "Yes", at: "x" }],
    },
  };

  it("gives from/to, projects, question options, confirm titles and a one-line run result", async () => {
    const { getDailyAgent } = await import("../service");
    db.hubRecurrence.findFirst.mockResolvedValue(rec);
    db.hubItem.findMany.mockResolvedValue([done]);
    db.hubItem.findFirst.mockResolvedValue(done);
    db.task.findMany.mockResolvedValue([
      {
        id: "t1",
        title: "List ACG parka",
        status: "todo",
        project: { id: "p1", name: "Resale" },
      },
      { id: "t2", title: "Order hangtags", status: "todo", project: null },
    ]);
    const view = await getDailyAgent(key);
    expect(view.runTimes).toHaveLength(3);
    expect(view.lastReport?.changes).toEqual([
      expect.objectContaining({
        taskId: "t1",
        from: "2026-12-18",
        to: "2026-12-21",
        project: { id: "p1", name: "Resale" },
      }),
      expect.objectContaining({ taskId: "t2", from: null }),
    ]);
    expect(view.lastReport?.changes[1]).not.toHaveProperty("to");
    expect(view.lastReport?.questions).toEqual([
      { text: "Plain question?", options: [], answered: "Yes" },
      {
        text: "Sunday or Someday?",
        options: ["Sunday", "Someday", "x"],
        taskId: "t1",
        project: { id: "p1", name: "Resale" },
        answered: null,
      },
    ]);
    expect(view.lastReport?.toConfirm).toEqual([
      {
        taskId: "t2",
        title: "Order hangtags",
        project: null,
        why: "Invoice paid on 16 Dec.",
        done: false,
        answered: null,
      },
    ]);
    expect(view.runs[0].result).toBe("Moved 2 tasks off Saturday.");
  });

  it("completes a confirmed task as the person's own action", async () => {
    const { answerDailyAgent } = await import("../service");
    const runOp = jest.fn();
    db.hubRecurrence.findFirst.mockResolvedValue(rec);
    db.hubItem.findFirst.mockResolvedValue(done);
    db.task.findMany.mockResolvedValue([
      { id: "t2", title: "Order hangtags", status: "todo", project: null },
    ]);
    await answerDailyAgent(
      key,
      {
        action: "answer",
        itemId: "item1",
        taskId: "t2",
        answer: "done",
      },
      undefined,
      runOp
    );
    expect(runOp).toHaveBeenCalledWith("t2");
    expect(db.hubItem.update.mock.calls[0][0].data.result.ownerAnswers).toEqual(
      [
        expect.objectContaining({ question: "Plain question?" }),
        expect.objectContaining({ taskId: "t2", answer: "done" }),
      ]
    );
  });

  it("does not complete on not_yet and refuses a task that is not the person's", async () => {
    const { answerDailyAgent } = await import("../service");
    const runOp = jest.fn();
    db.hubRecurrence.findFirst.mockResolvedValue(rec);
    db.hubItem.findFirst.mockResolvedValue(done);
    await answerDailyAgent(
      key,
      {
        action: "answer",
        itemId: "item1",
        taskId: "t2",
        answer: "not_yet",
      },
      undefined,
      runOp
    );
    expect(runOp).not.toHaveBeenCalled();
    db.task.findMany.mockResolvedValue([]);
    await expect(
      answerDailyAgent(key, {
        action: "answer",
        itemId: "item1",
        taskId: "foreign",
        answer: "done",
      })
    ).rejects.toThrow("No such task");
  });

  it("run now opens a run in place of the next one, and refuses while paused", async () => {
    const { runDailyAgentNow } = await import("../service");
    const next = new Date("2026-12-19T12:30:00Z");
    const live = { ...rec, nextRunAt: next };
    db.hubRecurrence.findFirst.mockResolvedValue(live);
    db.$queryRaw.mockResolvedValue([{ id: "rec1" }]);
    (db.hubRecurrence as unknown as { findUnique: jest.Mock }).findUnique = jest
      .fn()
      .mockResolvedValue(live);
    const now = new Date("2026-12-19T09:00:00Z");
    await runDailyAgentNow(key, now);
    expect(processDueRecurrence).toHaveBeenCalledWith(
      expect.anything(),
      live,
      now,
      { early: true }
    );
    db.hubRecurrence.findFirst.mockResolvedValue({ ...rec, active: false });
    await expect(runDailyAgentNow(key, now)).rejects.toThrow("paused");
  });

  it("resume keeps the same times", async () => {
    const { resumeDailyAgent } = await import("../service");
    db.hubRecurrence.findFirst.mockResolvedValue({ ...rec, active: false });
    await resumeDailyAgent(key);
    expect(db.hubRecurrence.update).toHaveBeenCalledWith({
      where: { id: "rec1" },
      data: expect.objectContaining({ rrule: rec.rrule, active: true }),
    });
  });
});

describe("groomingQueue overdue", () => {
  const overdueWhere = () =>
    db.task.findMany.mock.calls[0][0].where.dueDate as { lt: Date };

  it("counts a task due today as not overdue in the run's zone", async () => {
    db.hubRecurrence.findFirst.mockResolvedValue({
      timezone: "Europe/Zurich",
    });
    // 07:03 in Zurich: a task due today is stored as 2026-12-18T23:00Z.
    await groomingQueue(key, new Date("2026-12-19T06:03:00.000Z"));
    expect(overdueWhere().lt.toISOString()).toBe("2026-12-18T23:00:00.000Z");
  });

  it("falls back to the person's zone without a recurrence", async () => {
    db.hubRecurrence.findFirst.mockResolvedValue(null);
    db.userSettings.findUnique.mockResolvedValue({ timeZone: "UTC" });
    await groomingQueue(key, new Date("2026-12-19T06:03:00.000Z"));
    expect(overdueWhere().lt.toISOString()).toBe("2026-12-19T00:00:00.000Z");
  });
});
