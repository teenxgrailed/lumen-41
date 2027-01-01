import { recordPeriodicFailure, recordPeriodicSuccess } from "../periodic-runs";

const upsert = jest.fn();
jest.mock("@/lib/prisma", () => ({
  prisma: { cronState: { upsert: (a: unknown) => upsert(a) } },
}));
jest.mock("@/lib/logger", () => ({
  logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn() },
}));

beforeEach(() => {
  upsert.mockReset().mockResolvedValue({});
  jest.useFakeTimers({ now: new Date("2027-01-01T00:00:00Z") });
});
afterEach(() => jest.useRealTimers());

const minutes = (n: number) => jest.advanceTimersByTime(n * 60_000);

describe("recording periodic runs", () => {
  it("does not write a minute job every minute, yet stays inside ten", async () => {
    const at: number[] = [];
    for (let minute = 0; minute <= 20; minute += 1) {
      const before = upsert.mock.calls.length;
      await recordPeriodicSuccess("task-reminder-sweep");
      if (upsert.mock.calls.length > before) at.push(minute);
      minutes(1);
    }
    expect(at).toEqual([0, 5, 10, 15, 20]);
  });

  it("writes a failure, and the next good run at once", async () => {
    await recordPeriodicSuccess("email-broadcast-sender");
    await recordPeriodicFailure("email-broadcast-sender", new Error("boom"));
    await recordPeriodicSuccess("email-broadcast-sender");
    expect(upsert.mock.calls.map(([a]) => a.update)).toEqual([
      { lastSucceededAt: expect.any(Date), lastError: null },
      { lastError: "boom" },
      { lastSucceededAt: expect.any(Date), lastError: null },
    ]);
  });

  it("ignores a job that is not on the list", async () => {
    await recordPeriodicSuccess(undefined);
    await recordPeriodicSuccess("one-off");
    expect(upsert).not.toHaveBeenCalled();
  });
});
