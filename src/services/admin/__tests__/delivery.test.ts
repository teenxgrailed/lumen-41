import { groupFailedJobs, plainReason } from "@/services/admin/delivery";

jest.mock("@/lib/prisma", () => ({ prisma: {} }));
jest.mock("@/services/operations/health", () => ({
  operationsQueues: () => [],
}));

describe("plainReason", () => {
  it("keeps the words and drops what points at a person", () => {
    const reason = plainReason(
      'Could not reach anna@example.com at https://push.example/abc for "Call mum" cmv5kk1dk004muj01\nstack'
    );
    expect(reason).toBe("Could not reach [address] at [link] for [text] [id]");
  });

  it("says unknown for nothing", () => {
    expect(plainReason(undefined)).toBe("unknown");
  });
});

describe("groupFailedJobs", () => {
  it("sums by queue, job and reason, with the first and last time", () => {
    const row = {
      queue: "reminders",
      name: "task-reminder",
      kind: "deliver",
      failedReason: "Push provider returned 500",
    };
    expect(
      groupFailedJobs([
        { ...row, at: 2_000 },
        { ...row, at: 1_000 },
        { ...row, kind: undefined, at: null },
      ])
    ).toEqual([
      {
        queue: "reminders",
        job: "deliver",
        reason: "Push provider returned 500",
        count: 2,
        firstAt: "1970-01-01T00:00:01.000Z",
        lastAt: "1970-01-01T00:00:02.000Z",
      },
      {
        queue: "reminders",
        job: "task-reminder",
        reason: "Push provider returned 500",
        count: 1,
        firstAt: null,
        lastAt: null,
      },
    ]);
  });
});
