import { summarizePlan } from "../plan-day";

jest.mock("@/services/ops", () => ({ runOp: jest.fn() }));
jest.mock("@/lib/prisma", () => ({ prisma: {} }));

const nothing = { changes: [], unplaced: [], timeZone: "UTC" };

describe("Plan my day on Just the day", () => {
  it("says the tasks have a day, not an hour, when nothing was placed", () => {
    expect(summarizePlan({ ...nothing, justTheDay: true }).headline).toBe(
      "Your tasks have a day, not an hour. Pick Auto on a task to give it one"
    );
    expect(summarizePlan(nothing).headline).toMatch(/^Nothing to place/);
  });
});
