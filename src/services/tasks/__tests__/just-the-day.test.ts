import { NextRequest } from "next/server";

import { POST as connectPost } from "@/app/api/connect/tasks/route";
import { POST as appPost } from "@/app/api/tasks/route";
import { PATCH as patchSettings } from "@/app/api/user-settings/route";
import { authenticateConnectorRequest } from "@/services/connectors/auth";
import { loadSpreadDays } from "@/services/scheduling/spread-capacity";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { canAutoScheduleMore } from "@/lib/entitlements";
import { prisma } from "@/lib/prisma";

jest.mock("@/lib/prisma", () => ({
  prisma: {
    userSettings: { findUnique: jest.fn(), upsert: jest.fn() },
    task: {
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      findFirst: jest.fn(),
      count: jest.fn(),
    },
    taskReminder: { createMany: jest.fn() },
    user: { findUnique: jest.fn() },
    $transaction: jest.fn(),
  },
}));
jest.mock("@/lib/auth/api-auth", () => ({ authenticateRequest: jest.fn() }));
jest.mock("@/services/connectors/auth", () => ({
  authenticateConnectorRequest: jest.fn(),
}));
jest.mock("@/services/scheduling/spread-capacity", () => ({
  loadSpreadDays: jest.fn(),
}));
jest.mock("@/services/scheduling/TaskSchedulingService", () => ({
  scheduleAllTasksForUser: jest.fn(),
}));
jest.mock("@/services/tasks/task-placement", () => ({
  planPlacement: jest.fn(async ({ placement }) =>
    placement.start
      ? {
          ok: true,
          data: {
            scheduledStart: new Date(placement.start),
            scheduledEnd: new Date(placement.start),
            scheduleLocked: true,
            isAutoScheduled: false,
            autoScheduled: false,
            dueDate: new Date("2027-01-05T00:00:00.000Z"),
          },
          frozen: null,
        }
      : null
  ),
  writeFrozenPlacement: jest.fn(),
}));
jest.mock("@/services/tasks/task-fields", () => ({
  checkLabelsAndHours: jest.fn().mockResolvedValue({ ok: true }),
  parseRepeatRule: jest.fn(),
}));
jest.mock("@/services/tasks/labels", () => ({
  hasForeignTagIds: jest.fn().mockResolvedValue(false),
}));
jest.mock("@/services/easy-start/queue", () => ({
  queueEasyStart: jest.fn(),
}));
jest.mock("@/services/pages/page-service", () => ({ getPage: jest.fn() }));
jest.mock("@/lib/activation-events", () => ({ recordActivation: jest.fn() }));
jest.mock("@/lib/realtime/publish", () => ({
  publishRealtimeEventSafe: jest.fn(),
}));
jest.mock("@/lib/queue/enqueue", () => ({
  enqueueReschedule: jest.fn(async () => null),
}));
jest.mock("@/lib/flexible-hours-guard-server", () => ({
  isTaskPlacementBlocked: jest.fn(async () => false),
}));
jest.mock("@/lib/task-block-push", () => ({
  schedulePushTaskBlock: jest.fn(),
}));
jest.mock("@/lib/logger", () => ({
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

type Mocks = Record<string, Record<string, jest.Mock>> & {
  $transaction: jest.Mock;
};
const db = prisma as unknown as Mocks;
const workspace = {
  enabled: true,
  workspaceId: "w1",
  workspaceKind: "PERSONAL",
  role: "OWNER",
  dataScope: { mode: "personal" },
};

// Friday 1 January 2027, noon in Zurich (UTC+1).
const NOW = new Date("2027-01-01T11:00:00.000Z");
const TODAY = "2026-12-31T23:00:00.000Z";
const MONDAY = "2027-01-03T23:00:00.000Z";

const request = (url: string, method: string, body: unknown) =>
  new NextRequest(`http://localhost${url}`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const prefers = (newTasks?: "time" | "day") =>
  db.userSettings.findUnique.mockResolvedValue({
    timeZone: "Europe/Zurich",
    prefs: newTasks ? { newTasks } : {},
  });

const rows = () => db.task.create.mock.calls.map((call) => call[0].data);

async function fromConnector(body: Record<string, unknown>) {
  const res = await connectPost(
    request("/api/connect/tasks", "POST", { title: "Call", ...body })
  );
  expect(res!.status).toBe(201);
  return rows().at(-1);
}

async function fromApp(body: Record<string, unknown>) {
  const res = await appPost(
    request("/api/tasks", "POST", {
      title: "Call",
      defaultReminders: false,
      ...body,
    })
  );
  expect(res!.status).toBe(200);
  return rows().at(-1);
}

const iso = (value: unknown) => (value as Date | undefined)?.toISOString();

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({
    now: NOW,
    doNotFake: ["nextTick", "setImmediate", "setTimeout", "queueMicrotask"],
  });
  (authenticateRequest as jest.Mock).mockResolvedValue({
    userId: "u1",
    workspace,
  });
  (authenticateConnectorRequest as jest.Mock).mockResolvedValue({
    userId: "u1",
    workspace,
  });
  db.task.create.mockImplementation(async ({ data }) => ({
    id: "t1",
    ...data,
  }));
  db.task.findFirst.mockResolvedValue(null);
  jest.mocked(loadSpreadDays).mockResolvedValue([
    { date: "2027-01-01", free: 60 },
    { date: "2027-01-04", free: 400 },
  ]);
  prefers("day");
});
afterEach(() => jest.useRealTimers());

describe("Just the day: the connector", () => {
  it("gives a task with no time a day and no hour", async () => {
    const data = await fromConnector({ estimatedMinutes: 30 });
    expect(data).toMatchObject({
      isAutoScheduled: false,
      autoScheduled: false,
    });
    expect(iso(data.dueDate)).toBe(TODAY);
    expect(iso(data.availableFrom)).toBe(TODAY);
    expect(data.scheduledStart).toBeUndefined();
  });

  it("puts it on the next day with room when today is full", async () => {
    jest.mocked(loadSpreadDays).mockResolvedValue([
      { date: "2027-01-01", free: 10 },
      { date: "2027-01-04", free: 400 },
    ]);
    expect(iso((await fromConnector({})).dueDate)).toBe(MONDAY);
  });

  it("keeps a time that was named", async () => {
    const data = await fromConnector({ start: "2027-01-05T17:00:00.000Z" });
    expect(iso(data.scheduledStart)).toBe("2027-01-05T17:00:00.000Z");
    expect(data.scheduleLocked).toBe(true);
    expect(loadSpreadDays).not.toHaveBeenCalled();
  });

  it("keeps a day that was named, with no hour", async () => {
    const data = await fromConnector({ dueDate: "2027-01-06" });
    expect(iso(data.dueDate)).toBe("2027-01-06T00:00:00.000Z");
    expect(data.isAutoScheduled).toBe(false);
    expect(loadSpreadDays).not.toHaveBeenCalled();
  });

  it("honours autoSchedule said by the caller", async () => {
    const data = await fromConnector({ autoSchedule: true });
    expect(data.isAutoScheduled).toBe(true);
    expect(data.dueDate).toBeNull();
  });

  it("changes nothing for a person on At a time", async () => {
    prefers();
    const data = await fromConnector({});
    expect(data).toMatchObject({ isAutoScheduled: true, autoScheduled: true });
    expect(data.dueDate).toBeNull();
    expect(loadSpreadDays).not.toHaveBeenCalled();
  });
});

describe("Just the day: the app and documents", () => {
  it("does not take the app's own Auto and today for the person's", async () => {
    jest.mocked(loadSpreadDays).mockResolvedValue([
      { date: "2027-01-01", free: 0 },
      { date: "2027-01-04", free: 400 },
    ]);
    const data = await fromApp({
      dueDate: TODAY,
      availableFrom: TODAY,
      isAutoScheduled: true,
      autoByDefault: true,
      dayByDefault: true,
    });
    expect(data.isAutoScheduled).toBe(false);
    expect(iso(data.dueDate)).toBe(MONDAY);
    expect(iso(data.availableFrom)).toBe(MONDAY);
  });

  it("keeps the day and the time the person gave", async () => {
    const day = await fromApp({
      dueDate: MONDAY,
      isAutoScheduled: true,
      autoByDefault: true,
    });
    expect(iso(day.dueDate)).toBe(MONDAY);
    expect(day.isAutoScheduled).toBe(false);

    const timed = await fromApp({
      dueDate: MONDAY,
      scheduledStart: "2027-01-04T16:00:00.000Z",
      scheduledEnd: "2027-01-04T16:30:00.000Z",
      scheduleLocked: true,
    });
    expect(iso(timed.scheduledStart)).toBe("2027-01-04T16:00:00.000Z");
    expect(timed.scheduleLocked).toBe(true);
  });

  it("keeps Auto when the person picked it", async () => {
    const data = await fromApp({ dueDate: TODAY, isAutoScheduled: true });
    expect(data.isAutoScheduled).toBe(true);
  });

  it("leaves Later without a day and gives a document's to-do one", async () => {
    expect((await fromApp({ dueDate: null })).dueDate).toBeNull();
    expect(iso((await fromApp({})).dueDate)).toBe(TODAY);
  });

  it("gives a stage no day", async () => {
    const data = await fromApp({ isMilestone: true });
    expect(data.dueDate).toBeUndefined();
    expect(data.isAutoScheduled).toBe(false);
  });
});

describe("Just the day: the setting", () => {
  it("is saved without touching any task", async () => {
    db.$transaction.mockImplementation(async (run: (tx: unknown) => unknown) =>
      run({
        userSettings: db.userSettings,
        $executeRaw: jest.fn().mockResolvedValue(1),
      })
    );
    const res = await patchSettings(
      request("/api/user-settings", "PATCH", { prefs: { newTasks: "day" } })
    );
    expect(res!.status).toBe(200);
    expect(db.task.update).not.toHaveBeenCalled();
    expect(db.task.updateMany).not.toHaveBeenCalled();
  });

  it("refuses a value that is not one of the two", async () => {
    const res = await patchSettings(
      request("/api/user-settings", "PATCH", { prefs: { newTasks: "no" } })
    );
    expect(res!.status).toBe(400);
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});

describe("Just the day: Free", () => {
  /** The count's own "planned by Needt" condition, over the rows written. */
  const countPlanned = () =>
    db.task.count.mockImplementation(async ({ where }) => {
      return rows().filter((row) =>
        (where.OR as Record<string, unknown>[]).some((flags) =>
          Object.entries(flags).every(([key, value]) => row[key] === value)
        )
      ).length;
    });

  it("does not use up the month's auto-scheduled tasks", async () => {
    countPlanned();
    await fromConnector({});
    await fromApp({ isAutoScheduled: true, autoByDefault: true });
    expect((await canAutoScheduleMore("u1")).used).toBe(0);

    await fromConnector({ autoSchedule: true });
    expect((await canAutoScheduleMore("u1")).used).toBe(1);
  });
});
