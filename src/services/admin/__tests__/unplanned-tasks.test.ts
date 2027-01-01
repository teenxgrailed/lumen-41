import {
  type UnplannedTaskRow,
  computePlanned,
  computeUnplannedTasks,
  getAdminUnplannedTasks,
} from "@/services/admin/unplanned-tasks";

import { newDate } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";

jest.mock("@/lib/prisma", () => ({
  prisma: {
    user: {
      findMany: jest.fn(async () => []),
      count: jest.fn(async () => 2),
    },
    task: { findMany: jest.fn(async () => []) },
    calendarEvent: {
      findMany: jest.fn(async () =>
        ["a", "a", "b"].map((userId) => ({ feed: { type: "LOCAL", userId } }))
      ),
    },
  },
}));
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

describe("computePlanned", () => {
  it("counts tasks and people per kind of day", () => {
    const row = {
      assigneeId: "a",
      isAutoScheduled: true,
      dueDate: null as Date | null,
      availableFrom: null as Date | null,
      recurrenceRule: null as string | null,
      habitId: null as string | null,
    };
    const local = newDate("2027-01-03T23:00:00Z");
    const utc = newDate("2027-01-04T00:00:00Z");
    expect(
      computePlanned([
        row,
        { ...row, dueDate: utc },
        { ...row, dueDate: local },
        { ...row, dueDate: local, availableFrom: local },
        { ...row, dueDate: local, recurrenceRule: "FREQ=WEEKLY" },
        { ...row, assigneeId: "b", isAutoScheduled: false },
        { ...row, assigneeId: "b", habitId: "h" },
      ])
    ).toEqual({
      total: { tasks: 7, people: 2 },
      repeatLocalDay: { tasks: 1, people: 1 },
      localDay: { tasks: 2, people: 1 },
      utcDay: { tasks: 1, people: 1 },
      chosenDay: { tasks: 1, people: 1 },
      switchedOff: { tasks: 1, people: 1 },
      habitDays: { tasks: 1, people: 1 },
    });
  });
});

describe("getAdminUnplannedTasks", () => {
  it("adds the accounts whose settings lost their screen", async () => {
    const sums = await getAdminUnplannedTasks("2026-10-13");
    expect(sums.accounts).toEqual({
      outlook: 2,
      outlookWithoutCalendar: 2,
      shortGapIgnored: 2,
      blocksPushed: 2,
      repeatRules: [{ calendar: "LOCAL", events: 3, people: 2 }],
      dependencyCycles: { tasks: 0, people: 0 },
    });
    expect(prisma.user.count).toHaveBeenCalledWith({
      where: {
        id: { in: [] },
        connectedAccounts: { some: { provider: "OUTLOOK" } },
        calendars: { none: { type: "OUTLOOK" } },
      },
    });
  });
});
