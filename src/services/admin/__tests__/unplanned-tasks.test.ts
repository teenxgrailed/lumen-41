import {
  type UnplannedTaskRow,
  computeUnplannedTasks,
} from "@/services/admin/unplanned-tasks";

import { newDate } from "@/lib/date-utils";

jest.mock("@/lib/prisma", () => ({ prisma: {} }));
jest.mock("@/services/admin/cohort", () => ({ ownTaskWhere: jest.fn() }));

const row = (userId: string, over: Partial<UnplannedTaskRow> = {}) => ({
  userId,
  isAutoScheduled: false,
  autoScheduled: false,
  scheduledStart: null,
  status: "todo",
  ...over,
});

describe("computeUnplannedTasks", () => {
  it("keeps the scheduler's tasks, hand-set times and never placed ones apart", () => {
    const at = newDate("2026-12-10T09:00:00Z");
    expect(
      computeUnplannedTasks([
        row("a", { isAutoScheduled: true }),
        row("a", { autoScheduled: true, scheduledStart: at }),
        row("a", { scheduledStart: at }),
        row("a"),
        row("b"),
        row("b", { status: "completed" }),
        row("c", { isAutoScheduled: true }),
      ])
    ).toEqual({
      tasks: {
        total: 7,
        auto: 3,
        timeByHand: 1,
        neverPlaced: 3,
        neverPlacedDone: 1,
      },
      people: { total: 3, withNeverPlaced: 2, onlyNeverPlaced: 1 },
    });
  });

  it("is all zeros without tasks", () => {
    expect(computeUnplannedTasks([]).people).toEqual({
      total: 0,
      withNeverPlaced: 0,
      onlyNeverPlaced: 0,
    });
  });
});
