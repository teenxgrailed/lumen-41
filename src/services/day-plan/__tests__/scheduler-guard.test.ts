import type { ScheduleResult } from "@/services/scheduling/engine";

import {
  dropBlocksPastPlanDate,
  guardActiveDayPlans,
} from "../scheduler-guard";
import { createDayPlanDb } from "./fake-db";
import { NOW, USER, seedPlan, seedTask } from "./helpers";

const mockState = { db: createDayPlanDb(), enabled: true };

jest.mock("@/lib/prisma", () => ({
  get prisma() {
    return mockState.db.client;
  },
}));
jest.mock("@/lib/logger", () => ({
  logger: {
    error: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    debug: jest.fn(),
  },
}));
jest.mock("@/lib/feature-flags", () => ({
  dayPlanEnabled: async () => mockState.enabled,
}));

const ZONE = "Europe/Zurich";

const block = (taskId: string, start: string) => ({
  taskId,
  title: taskId,
  start: new Date(start),
  end: new Date(new Date(start).getTime() + 3_600_000),
  chunkIndex: 0,
  chunkCount: 1,
  energyRequired: "MEDIUM" as const,
  isFrozen: false,
});

const resultOf = (...blocks: ReturnType<typeof block>[]): ScheduleResult => ({
  blocks,
  unscheduled: [],
  frozenBlocks: [],
});

const taskIds = (result: ScheduleResult) => result.blocks.map((b) => b.taskId);

beforeEach(() => {
  mockState.db = createDayPlanDb();
  mockState.enabled = true;
});

describe("D4 scheduler guard", () => {
  it("test_scheduler_does_not_move_planned_task_to_next_day", async () => {
    const missed = seedTask(mockState.db, { title: "Missed" });
    const free = seedTask(mockState.db, { title: "Not planned" });
    const later = seedTask(mockState.db, { title: "Later today" });
    seedPlan(
      mockState.db,
      "2026-11-19",
      [String(missed.id), String(later.id)],
      {
        status: "active",
      }
    );

    // Reschedule-on-miss re-placed the missed task on the 20th (Zurich), the
    // unplanned one on the 20th too, and a third later on the same day.
    const engine = resultOf(
      block(String(missed.id), "2026-11-20T09:00:00Z"),
      block(String(free.id), "2026-11-20T09:00:00Z"),
      block(String(later.id), "2026-11-19T17:00:00Z")
    );

    const guarded = await guardActiveDayPlans(USER, ZONE, engine, NOW);

    // The planned task is not carried to the next day; the unplanned one may be.
    expect(taskIds(guarded)).toEqual([String(free.id), String(later.id)]);
  });

  it("only binds an active plan, and a block at 23:30 local is still that day", async () => {
    const draft = seedTask(mockState.db);
    const late = seedTask(mockState.db);
    seedPlan(mockState.db, "2026-11-18", [String(draft.id)], {
      status: "draft",
    });
    seedPlan(mockState.db, "2026-11-19", [String(late.id)], {
      status: "active",
    });
    // 22:30Z on the 19th is 23:30 in Zurich: still the 19th.
    const engine = resultOf(
      block(String(draft.id), "2026-11-20T09:00:00Z"),
      block(String(late.id), "2026-11-19T22:30:00Z")
    );
    const guarded = await guardActiveDayPlans(USER, ZONE, engine, NOW);
    expect(taskIds(guarded)).toEqual([String(draft.id), String(late.id)]);
  });

  it("stands down with the kill switch", async () => {
    const task = seedTask(mockState.db);
    seedPlan(mockState.db, "2026-11-19", [String(task.id)], {
      status: "active",
    });
    mockState.enabled = false;
    const engine = resultOf(block(String(task.id), "2026-11-20T09:00:00Z"));
    expect(await guardActiveDayPlans(USER, ZONE, engine, NOW)).toBe(engine);
  });

  it("drops only the blocks past the plan date", () => {
    const engine = resultOf(
      block("a", "2026-11-19T08:00:00Z"),
      block("a", "2026-11-20T08:00:00Z")
    );
    const { result, dropped } = dropBlocksPastPlanDate(
      engine,
      new Map([["a", "2026-11-19"]]),
      ZONE
    );
    expect(taskIds(result)).toEqual(["a"]);
    expect(dropped).toEqual(["a"]);
  });
});

describe("a plan the person never reviewed", () => {
  // NOW is 20:00Z on 2026-11-19, 21:00 in Zurich: the 19th is today.
  const later = "2026-11-21T12:00:00Z";

  it("does not pin a task to a plan from a day that is over", async () => {
    const task = seedTask(mockState.db, { title: "Skipped review" });
    // Yesterday's review was skipped, so its plan is still active.
    seedPlan(mockState.db, "2026-11-18", [String(task.id)], {
      status: "active",
    });
    const engine = resultOf(
      block(String(task.id), "2026-11-19T09:00:00Z"),
      block(String(task.id), later)
    );
    const guarded = await guardActiveDayPlans(USER, ZONE, engine, NOW);
    expect(guarded.blocks).toHaveLength(2);
  });

  it("test_scheduler_places_skipped_review_task_today", async () => {
    const task = seedTask(mockState.db);
    seedPlan(mockState.db, "2026-11-18", [String(task.id)], {
      status: "active",
    });
    const engine = resultOf(block(String(task.id), "2026-11-19T09:00:00Z"));
    const guarded = await guardActiveDayPlans(USER, ZONE, engine, NOW);
    expect(taskIds(guarded)).toEqual([String(task.id)]);
  });

  it("still holds the tasks of today's plan", async () => {
    const task = seedTask(mockState.db);
    seedPlan(mockState.db, "2026-11-19", [String(task.id)], {
      status: "active",
    });
    const engine = resultOf(
      block(String(task.id), "2026-11-19T21:00:00Z"),
      block(String(task.id), later)
    );
    const guarded = await guardActiveDayPlans(USER, ZONE, engine, NOW);
    expect(guarded.blocks.map((b) => b.start.toISOString())).toEqual([
      "2026-11-19T21:00:00.000Z",
    ]);
  });

  it("with an old and a current plan, only the current one binds", async () => {
    const both = seedTask(mockState.db, { title: "On both" });
    const oldOnly = seedTask(mockState.db, { title: "Old only" });
    seedPlan(
      mockState.db,
      "2026-11-18",
      [String(both.id), String(oldOnly.id)],
      {
        status: "active",
      }
    );
    seedPlan(mockState.db, "2026-11-19", [String(both.id)], {
      status: "active",
    });
    const engine = resultOf(
      block(String(both.id), later),
      block(String(oldOnly.id), later)
    );
    const guarded = await guardActiveDayPlans(USER, ZONE, engine, NOW);
    // "On both" is bound by the 19th, not the 18th, so the 21st is still too
    // late for it; "Old only" is free.
    expect(taskIds(guarded)).toEqual([String(oldOnly.id)]);
  });

  it.each([
    // [zone, now, plan date, is that plan still today or later]
    // Behind UTC: UTC already says the 20th, Los Angeles is still on the 19th.
    ["America/Los_Angeles", "2026-11-20T03:00:00Z", "2026-11-19", true],
    ["Europe/Zurich", "2026-11-20T03:00:00Z", "2026-11-19", false],
    // Ahead of UTC: UTC says the 19th, Auckland is already on the 20th.
    ["Pacific/Auckland", "2026-11-19T12:00:00Z", "2026-11-19", false],
    ["Europe/Zurich", "2026-11-19T12:00:00Z", "2026-11-19", true],
    // Either side of local midnight in Zurich (23:00Z is 00:00 on the 20th).
    ["Europe/Zurich", "2026-11-19T22:59:00Z", "2026-11-19", true],
    ["Europe/Zurich", "2026-11-19T23:00:00Z", "2026-11-19", false],
  ])(
    "reads today in %s at %s (plan %s open: %s)",
    async (zone, at, planDate, open) => {
      const task = seedTask(mockState.db);
      seedPlan(mockState.db, planDate, [String(task.id)], { status: "active" });
      const engine = resultOf(block(String(task.id), "2026-11-22T12:00:00Z"));
      const guarded = await guardActiveDayPlans(
        USER,
        zone,
        engine,
        new Date(at)
      );
      // An open plan drops the block on the 22nd; a finished one leaves it.
      expect(taskIds(guarded)).toEqual(open ? [] : [String(task.id)]);
    }
  );
});
