import { NextRequest } from "next/server";

import { DELETE, PUT } from "@/app/api/energy/profile/route";
import { SubscriptionPlan } from "@prisma/client";
import { formatInTimeZone } from "date-fns-tz";

import { getPlan } from "@/lib/entitlements";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { prisma } from "@/lib/prisma";

import { scheduleAllTasksForUserDetailed } from "../TaskSchedulingService";
import { scheduleTasks } from "../engine";

/**
 * A choice saved through the route changes where the real scheduler puts a
 * task. Only the database, the session, the flag and the plan are faked.
 */

const ZONE = "Europe/Zurich";
// Monday 2026-12-21 08:00 in Zurich
const NOW = new Date("2026-12-21T07:00:00.000Z");

const db: {
  profiles: Map<string, string>;
  handHours: { highEnergyStart?: number; highEnergyEnd?: number };
  placed: Date[];
  queue: unknown[][];
} = { profiles: new Map(), handHours: {}, placed: [], queue: [] };

jest.mock("@/lib/prisma", () => ({
  prisma: {
    $transaction: jest.fn(async (fn: (tx: unknown) => unknown) =>
      fn({ $executeRaw: jest.fn() })
    ),
    energyProfile: {
      findUnique: jest.fn(async ({ where }) => {
        const chronotype = db.profiles.get(where.userId);
        return chronotype ? { chronotype } : null;
      }),
      upsert: jest.fn(async ({ where, update }) => {
        db.profiles.set(where.userId, update.chronotype);
        return { chronotype: update.chronotype };
      }),
      deleteMany: jest.fn(async ({ where }) => {
        db.profiles.delete(where.userId);
        return { count: 1 };
      }),
    },
    autoScheduleSettings: {
      findUnique: jest.fn(async () => ({
        selectedCalendars: "[]",
        workDays: "[1,2,3,4,5]",
        workHourStart: 9,
        workHourEnd: 17,
        bufferMinutes: 0,
        highEnergyStart: null,
        highEnergyEnd: null,
        ...db.handHours,
      })),
    },
    calendarFeed: { findMany: jest.fn().mockResolvedValue([]) },
    schedulingPreferences: { findUnique: jest.fn().mockResolvedValue(null) },
    workSchedule: { findMany: jest.fn().mockResolvedValue([]) },
    flexibleHoursOverride: { findMany: jest.fn().mockResolvedValue([]) },
    calendarEvent: { findMany: jest.fn().mockResolvedValue([]) },
    personalBlock: { findMany: jest.fn().mockResolvedValue([]) },
    userSettings: {
      findUnique: jest.fn(async () => ({ timeZone: "Europe/Zurich" })),
    },
    task: {
      findMany: jest.fn(async (args) => {
        const where = args?.where ?? {};
        if (where.blockEventId) return [];
        if (where.isAutoScheduled === false) return [];
        if (where.scheduledStart) return []; // tasks held outside the run
        return db.queue.shift() ?? [];
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      update: jest.fn(async ({ data }) => {
        if (data.scheduledStart) db.placed.push(data.scheduledStart);
        return {};
      }),
    },
    scheduledBlock: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
  },
}));
jest.mock("../engine", () => {
  const actual = jest.requireActual("../engine");
  return { ...actual, scheduleTasks: jest.fn(actual.scheduleTasks) };
});
jest.mock("@/lib/logger", () => ({
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));
jest.mock("@/services/time-tracking/calibration", () => ({
  getCalibrationContext: jest.fn().mockResolvedValue({ factors: {} }),
}));
jest.mock("@/lib/entitlements", () => ({
  getPlan: jest.fn(),
  canAutoScheduleMore: jest
    .fn()
    .mockResolvedValue({ limit: null, remaining: null }),
}));
jest.mock("@/lib/feature-flags", () => ({ isFeatureEnabled: jest.fn() }));
jest.mock("@/lib/auth/api-auth", () => ({
  authenticateRequest: jest.fn(async () => ({ userId: "user-1" })),
}));
jest.mock("@/services/connectors/auth", () => ({
  authenticateConnectorRequest: jest.fn(),
}));

const heavyTask = {
  id: "heavy",
  title: "heavy",
  assigneeId: "user-1",
  userId: "user-1",
  status: "todo",
  energyLevel: null,
  energyRequired: "HIGH",
  priorityLevel: "MEDIUM",
  estimatedMinutes: 60,
  estLikely: null,
  duration: null,
  dueDate: null,
  deadline: null,
  startDate: null,
  availableFrom: null,
  postponedUntil: null,
  hardDeadline: false,
  isRecurring: false,
  recurrenceRule: null,
  isFrozen: false,
  scheduleLocked: false,
  dependsOnId: null,
  dependsOn: null,
  blockedByDependencies: [],
  projectBlockersTargeted: [],
  stage: null,
  scheduledStart: null,
  scheduledEnd: null,
  scheduledBlocks: [],
  autoScheduled: true,
  isAutoScheduled: true,
  tags: [],
  project: null,
  projectId: null,
  createdAt: new Date("2026-12-01T08:00:00.000Z"),
  updatedAt: new Date("2026-12-01T08:00:00.000Z"),
};

/** Runs the scheduler and says when the heavy task starts, on the wall clock. */
async function heavyStartsAt(options?: { entitlementUserId?: string }) {
  db.queue = [[heavyTask], []];
  db.placed = [];
  await scheduleAllTasksForUserDetailed("user-1", options);
  return formatInTimeZone(db.placed[0], ZONE, "HH:mm");
}

const put = (chronotype: string) =>
  PUT(
    new NextRequest("http://localhost/api/energy/profile", {
      method: "PUT",
      body: JSON.stringify({ chronotype }),
    })
  );

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ["nextTick", "setImmediate"] });
  db.profiles.clear();
  db.handHours = {};
  (isFeatureEnabled as jest.Mock).mockResolvedValue(true);
  (getPlan as jest.Mock).mockResolvedValue(SubscriptionPlan.PRO);
});
afterEach(() => jest.useRealTimers());

it("saving a choice moves the heavy task, clearing it moves it back", async () => {
  expect(await heavyStartsAt()).toBe("09:00");
  expect((await put("owl")).status).toBe(200);
  expect(await heavyStartsAt()).toBe("15:00");
  const cleared = await DELETE(
    new NextRequest("http://localhost/api/energy/profile", {
      method: "DELETE",
    })
  );
  expect(cleared.status).toBe(200);
  expect(await heavyStartsAt()).toBe("09:00");
});

it("high-energy hours set by hand win over the choice", async () => {
  await put("owl");
  db.handHours = { highEnergyStart: 9, highEnergyEnd: 12 };
  expect(await heavyStartsAt()).toBe("09:00");
});

it("does nothing with the flag off or on Free", async () => {
  await put("owl");
  (isFeatureEnabled as jest.Mock).mockResolvedValue(false);
  expect(await heavyStartsAt()).toBe("09:00");
  (isFeatureEnabled as jest.Mock).mockResolvedValue(true);
  (getPlan as jest.Mock).mockResolvedValue(SubscriptionPlan.FREE);
  expect(await heavyStartsAt()).toBe("09:00");
});

it("with energy_curve off, a saved choice changes nothing in the run", async () => {
  /** Everything one run hands the engine and writes back to the tasks. */
  async function run() {
    db.queue = [
      [
        heavyTask,
        { ...heavyTask, id: "light", energyRequired: "LOW" },
        { ...heavyTask, id: "plain", energyRequired: "MEDIUM" },
      ],
      [],
    ];
    jest.clearAllMocks();
    await scheduleAllTasksForUserDetailed("user-1");
    return {
      prefs: (scheduleTasks as jest.Mock).mock.calls[0][0].prefs,
      writes: (prisma.task.update as jest.Mock).mock.calls,
      profileReads: (prisma.energyProfile.findUnique as jest.Mock).mock.calls
        .length,
    };
  }
  const nothingSaved = await run();
  db.profiles.set("user-1", "owl");

  // Control: with the flag on, this choice does move things.
  const on = await run();
  expect(on.prefs.chronotype).toBe("owl");
  expect(on.writes).not.toEqual(nothingSaved.writes);

  // Only energy_curve is off; every other flag stays on.
  (isFeatureEnabled as jest.Mock).mockImplementation(
    async (key: string) => key !== "energy_curve"
  );
  const off = await run();
  expect(off.profileReads).toBe(0);
  expect(off.prefs).not.toHaveProperty("chronotype");
  expect(off.writes.length).toBeGreaterThanOrEqual(3);
  expect(off.writes).toEqual(nothingSaved.writes);
});

it("a preview of a copy reads the real person's choice", async () => {
  db.profiles.set("real-person", "owl");
  expect(await heavyStartsAt({ entitlementUserId: "real-person" })).toBe(
    "15:00"
  );
});

it("a failed flag read schedules without the curve", async () => {
  await put("owl");
  (isFeatureEnabled as jest.Mock).mockRejectedValue(new Error("db down"));
  expect(await heavyStartsAt()).toBe("09:00");
});
