import { raiseOperationsAlert } from "@/services/operations/alerts";
import { collectOperationsHealth } from "@/services/operations/health";

const findMany = jest.fn();
const queue = {
  name: "q",
  getJobCounts: async () => ({ waiting: 0, active: 0, failed: 0 }),
  getWaiting: async () => [],
};

jest.mock("@/lib/prisma", () => ({
  prisma: { cronState: { findMany: () => findMany() } },
}));
jest.mock("@/lib/queue/queues", () =>
  Object.fromEntries(
    [
      "getBugReportSyncQueue",
      "getCalendarSyncQueue",
      "getMailSyncQueue",
      "getNudgeQueue",
      "getReminderQueue",
      "getRescheduleQueue",
      "getWebhookRenewQueue",
    ].map((name) => [name, () => queue])
  )
);
jest.mock("@/services/operations/alerts", () => ({
  raiseOperationsAlert: jest.fn(),
}));
jest.mock("@/lib/logger", () => ({
  logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn() },
}));

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
const row = (
  id: string,
  lastSucceededAt: Date | null,
  lastStartedAt: Date | null = ago(10_000)
) => ({ id, lastStartedAt, lastSucceededAt, lastError: null });

async function late() {
  const health = await collectOperationsHealth();
  return health.cronStates.filter((job) => job.overdue).map((job) => job.id);
}

beforeEach(() => {
  jest.clearAllMocks();
  findMany.mockResolvedValue([]);
});

describe("late periodic jobs", () => {
  it("shows a job that was never registered, with no row at all", async () => {
    expect(await late()).toContain("email-broadcast-sender");
  });

  it("shows a job silent for more than two intervals, not a fresh one", async () => {
    findMany.mockResolvedValue([
      row("trial-lifecycle-sweep", ago(121)),
      row("oauth-cleanup-sweep", ago(119)),
    ]);
    const ids = await late();
    expect(ids).toContain("trial-lifecycle-sweep");
    expect(ids).not.toContain("oauth-cleanup-sweep");
  });

  it("counts a job with no good run from when it was first registered", async () => {
    findMany.mockResolvedValue([
      row("sandbox-nightly-reset", null, ago(60)),
      row("someday-sweep", null, ago(49 * 60)),
    ]);
    const ids = await late();
    expect(ids).not.toContain("sandbox-nightly-reset");
    expect(ids).toContain("someday-sweep");
  });

  it("gives a minute job ten minutes", async () => {
    findMany.mockResolvedValue([row("task-reminder-sweep", ago(9))]);
    expect(await late()).not.toContain("task-reminder-sweep");
  });

  it("answers the short list and never mails for it", async () => {
    findMany.mockResolvedValue([row("trial-lifecycle-sweep", ago(500))]);
    const health = await collectOperationsHealth({ alert: true });
    expect(health.overdue).toContainEqual({
      id: "trial-lifecycle-sweep",
      lastSucceededAt: expect.any(Date),
    });
    const levels = jest
      .mocked(raiseOperationsAlert)
      .mock.calls.map(([, level]) => level);
    // Only a critical alert is sent by mail.
    expect(new Set(levels)).toEqual(new Set(["warning"]));
    // Once a day for each job, not every five minutes.
    for (const call of jest.mocked(raiseOperationsAlert).mock.calls) {
      expect(call[3]).toEqual({ repeatAfterSeconds: 86_400 });
    }
  });
});
