import { NextRequest } from "next/server";

import { PUT } from "@/app/api/tasks/[id]/route";
import { POST } from "@/app/api/tasks/route";
import { sendToSomeday } from "@/services/day-plan/someday";
import { scheduleAllTasksForUser } from "@/services/scheduling/TaskSchedulingService";
import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import {
  composerDraft,
  composerParse,
} from "@/components/needt3/composer/parse";
import {
  datePatch,
  timePatch,
} from "@/components/needt3/dialogs/TaskDialogModel";
import { leftoverPatch } from "@/components/needt3/home/finish";
import { composeFromLine } from "@/components/needt3/phone/overlays/compose";
import {
  anyTimePatch,
  dayPatch,
  noDayPatch,
} from "@/components/needt3/phone/overlays/taskModel";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { ensureNewAccountDefaults } from "@/lib/auth/new-account-defaults";
import type { WorkspaceAccess } from "@/lib/auth/workspace-auth";
import { formatInTimeZone, fromZonedTime } from "@/lib/date-utils";
import {
  type ApiTask,
  type V3Task,
  type V3TaskPatch,
  taskFromApi,
  taskPatchToApi,
} from "@/lib/needt3/map";
import { withPlacement, withoutPlacement } from "@/lib/needt3/placement";
import { prisma } from "@/lib/prisma";

/**
 * The promise behind a typed day, on real Postgres with the real scheduler and
 * the app's own composers, patches and routes: "tomorrow" is tomorrow, and a
 * task without a time stays without one.
 * Run with SCHEDULING_INTEGRATION=1 and a migrated database.
 */
const describeIntegration =
  process.env.SCHEDULING_INTEGRATION === "1" ? describe : describe.skip;

jest.mock("@/lib/auth/api-auth", () => ({ authenticateRequest: jest.fn() }));
jest.mock("@/lib/queue/enqueue", () => ({
  isQueueConfigured: () => false,
  enqueueReschedule: jest.fn(async () => null),
}));
// The route pushes the one task it was asked about; here the run has to notice.
jest.mock("@/lib/task-block-push", () => ({
  ...jest.requireActual("@/lib/task-block-push"),
  schedulePushTaskBlock: jest.fn(),
}));
jest.mock("@/lib/realtime/publish", () => ({
  publishRealtimeEvent: jest.fn(async () => undefined),
  publishRealtimeEventSafe: jest.fn(async () => undefined),
}));
/* Called between the run's reading and its writing. */
let whileItThinks: (() => Promise<unknown>) | null = null;
jest.mock("@/services/day-plan/scheduler-guard", () => {
  const actual = jest.requireActual("@/services/day-plan/scheduler-guard");
  return {
    ...actual,
    guardActiveDayPlans: async (...args: unknown[]) => {
      const act = whileItThinks;
      whileItThinks = null;
      await act?.();
      return actual.guardActiveDayPlans(...args);
    },
  };
});

const MONDAY = "2027-03-08";
const TUESDAY = "2027-03-09";
const WEDNESDAY = "2027-03-10";
const THURSDAY = "2027-03-11";
const FRIDAY = "2027-03-12";
/** New York moves its clocks on the Sunday before it. */
const NEXT_MONDAY = "2027-03-15";

describeIntegration.each([
  "Europe/Zurich",
  "America/New_York",
  "UTC",
  "Pacific/Auckland",
])("a day chosen in the app, %s", (tz) => {
  let userId: string;
  let workspace: WorkspaceAccess;

  const clock = (day: string, time: string) =>
    jest.useFakeTimers({
      now: fromZonedTime(`${day}T${time}:00`, tz),
      doNotFake: [
        "hrtime",
        "nextTick",
        "performance",
        "queueMicrotask",
        "setImmediate",
        "clearImmediate",
        "setInterval",
        "clearInterval",
        "setTimeout",
        "clearTimeout",
      ],
    });

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: { email: `day.${process.pid}.${tz}.${Math.random()}@example.test` },
      select: { id: true },
    });
    userId = user.id;
    const { id: workspaceId } = await prisma.workspace.create({
      data: {
        name: "Personal",
        kind: WorkspaceKind.PERSONAL,
        personalOwnerId: userId,
        members: { create: { userId, role: WorkspaceRole.OWNER } },
      },
      select: { id: true },
    });
    await ensureNewAccountDefaults(userId);
    await prisma.userSettings.update({
      where: { userId },
      data: { timeZone: tz },
    });
    await prisma.subscription.create({
      data: { userId, plan: "PRO", status: "ACTIVE" },
    });
    workspace = {
      enabled: true,
      workspaceId,
      workspaceKind: WorkspaceKind.PERSONAL,
      role: WorkspaceRole.OWNER,
      dataScope: { mode: "workspace", workspaceId },
    };
    jest
      .mocked(authenticateRequest)
      .mockResolvedValue({ userId, workspace } as never);
  });
  beforeEach(async () => {
    await prisma.task.deleteMany({ where: { userId } });
    clock(MONDAY, "10:00");
  });
  afterEach(() => jest.useRealTimers());
  afterAll(async () => {
    await prisma.task.deleteMany({ where: { userId } });
    await prisma.workspace.deleteMany({ where: { personalOwnerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  const call = async (method: string, id: string | null, body: unknown) => {
    const request = new NextRequest(
      `http://localhost:3000/api/tasks${id ? `/${id}` : ""}`,
      {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }
    );
    const response = id
      ? await PUT(request, { params: Promise.resolve({ id }) })
      : await POST(request);
    expect(response?.status).toBe(200);
    return taskFromApi((await response!.json()) as ApiTask, tz);
  };
  const send = (draft: V3TaskPatch) =>
    call("POST", null, {
      priority: "none",
      ...taskPatchToApi(withPlacement(draft), tz),
      defaultReminders: false,
    });
  const today = () => formatInTimeZone(new Date(), tz, "yyyy-MM-dd");
  /** The computer's line and the phone's. */
  const typers: [string, (line: string) => Promise<V3Task>][] = [
    [
      "computer",
      (line) => {
        const at = new Date(`${today()}T12:00:00`);
        const draft = composerDraft(composerParse(line, at), at, "task");
        if (draft.kind !== "task") throw new Error("not a task");
        return send(draft.task);
      },
    ],
    [
      "phone",
      (line) =>
        send(
          composeFromLine(line, new Date(`${today()}T12:00:00`), today(), [])!
            .draft
        ),
    ],
  ];
  const change = (task: V3Task, patch: V3TaskPatch) =>
    call("PUT", task.id, taskPatchToApi(withoutPlacement(patch), tz));
  const run = () => scheduleAllTasksForUser(userId, {});
  const row = (task: { id: string }) =>
    prisma.task.findUniqueOrThrow({
      where: { id: task.id },
      include: { scheduledBlocks: true },
    });
  const stands = async (task: { id: string }) => {
    const { scheduledStart, scheduleAtRisk } = await row(task);
    return {
      on: scheduledStart && formatInTimeZone(scheduledStart, tz, "yyyy-MM-dd"),
      risk: scheduleAtRisk,
    };
  };

  describe.each(typers)("typed on the %s", (_, type) => {
    it.each([
      ["today", MONDAY],
      ["tomorrow", TUESDAY],
      ["friday", FRIDAY],
    ])("%s in the morning is that day", async (word, day) => {
      const task = await type(`Call Anna ${word}`);
      await run();
      expect(await stands(task)).toEqual({ on: day, risk: false });
      // And stays there on every later run.
      await run();
      expect(await stands(task)).toEqual({ on: day, risk: false });
    });

    it("today after working hours is the next working day, and no alarm", async () => {
      clock(MONDAY, "20:30");
      const monday = await type("Call Anna today");
      await run();
      expect(await stands(monday)).toEqual({ on: TUESDAY, risk: false });

      await prisma.task.deleteMany({ where: { userId } });
      clock(FRIDAY, "20:30");
      const friday = await type("Call Anna today");
      await run();
      expect(await stands(friday)).toEqual({ on: NEXT_MONDAY, risk: false });
    });
  });

  it("a moved day is the new day, earlier and later, on both", async () => {
    const [[, desktop], [, phone]] = typers;
    const a = await desktop("Call Anna friday");
    const b = await phone("Call Bob tomorrow");
    await run();
    const placedA = taskFromApi((await asApi(a)) as ApiTask, tz);
    const placedB = taskFromApi((await asApi(b)) as ApiTask, tz);

    await change(placedA, datePatch(placedA, WEDNESDAY, MONDAY));
    await change(placedB, dayPatch(placedB, 3, MONDAY));
    await run();
    expect((await stands(a)).on).toBe(WEDNESDAY);
    expect((await stands(b)).on).toBe(THURSDAY);
  });
  const asApi = async (task: { id: string }) =>
    JSON.parse(JSON.stringify(await row(task)));

  it("somebody who moves only the due date takes the day along", async () => {
    const task = await typers[0][1]("Call Anna tomorrow");
    const utcDay = (day: string) => ({ dueDate: `${day}T00:00:00.000Z` });
    await call("PUT", task.id, utcDay(THURSDAY));
    await run();
    expect((await stands(task)).on).toBe(THURSDAY);
    await call("PUT", task.id, utcDay(WEDNESDAY));
    await run();
    expect((await stands(task)).on).toBe(WEDNESDAY);
  });

  it("a date from a connected AI or an older task is still a limit", async () => {
    const make = (title: string, dueDate: Date) =>
      prisma.task.create({
        data: {
          title,
          status: "todo",
          userId,
          assigneeId: userId,
          workspaceId: workspace.workspaceId,
          estimatedMinutes: 30,
          isAutoScheduled: true,
          dueDate,
        },
      });
    const utc = await make("By Friday", new Date(`${FRIDAY}T00:00:00.000Z`));
    const local = await make(
      "By Friday, the app's way",
      fromZonedTime(`${FRIDAY}T00:00:00`, tz)
    );
    const now = await make("Today", fromZonedTime(`${MONDAY}T00:00:00`, tz));
    await run();
    for (const task of [utc, local, now])
      expect(await stands(task)).toEqual({ on: MONDAY, risk: false });
  });

  it.each<[string, (t: V3Task) => V3TaskPatch]>([
    ["No time, computer", (t) => timePatch(t, null, MONDAY)!],
    ["No time, phone", () => anyTimePatch()],
    ["no day, computer", (t) => datePatch(t, null, MONDAY)],
    ["no day, phone", () => noDayPatch()],
    ["Inbox, from Home", (t) => leftoverPatch(t, "inbox", MONDAY)],
  ])("%s: no run gives it a time again", async (_, patch) => {
    const task = await typers[0][1]("Call Anna tomorrow");
    await run();
    expect((await stands(task)).on).toBe(TUESDAY);

    await change(task, patch(task));
    for (let i = 0; i < 2; i++) {
      await run();
      const now = await row(task);
      expect(now.scheduledStart).toBeNull();
      expect(now.scheduledBlocks).toHaveLength(0);
    }

    // Until the person says so.
    await change(task, { auto: true, dueDate: WEDNESDAY });
    await run();
    expect((await stands(task)).on).toBe(WEDNESDAY);
  });

  it("Someday: no run gives it a time", async () => {
    const task = await typers[0][1]("Call Anna tomorrow");
    await run();
    await sendToSomeday(userId, [task.id]);
    await run();
    expect((await stands(task)).on).toBeNull();
  });

  it("an event in the person's own calendar follows a task the run moved", async () => {
    const still = await typers[0][1]("Call Anna tomorrow");
    const moved = await typers[0][1]("Call Bob tomorrow");
    await run();
    await prisma.task.updateMany({
      where: { userId },
      data: { blockEventId: "event", blockFeedId: "feed" },
    });
    await change(moved, { dueDate: THURSDAY });
    await run();
    expect((await row(moved)).blockDirty).toBe(true);
    expect((await row(still)).blockDirty).toBe(false);
  });

  it("what the person does while a run is thinking wins", async () => {
    const pinned = await typers[0][1]("Call Anna tomorrow");
    const freed = await typers[0][1]("Call Bob tomorrow");
    const other = await typers[0][1]("Call Carl tomorrow");
    await run();

    whileItThinks = async () => {
      await change(pinned, timePatch(pinned, "17:00", MONDAY)!);
      await change(freed, timePatch(freed, null, MONDAY)!);
    };
    await run();

    const kept = await row(pinned);
    expect(formatInTimeZone(kept.scheduledStart!, tz, "HH:mm")).toBe("17:00");
    expect(kept.scheduleLocked).toBe(true);
    expect(kept.scheduledBlocks).toHaveLength(1);
    const free = await row(freed);
    expect(free.scheduledStart).toBeNull();
    expect(free.isAutoScheduled).toBe(false);
    expect(free.scheduledBlocks).toHaveLength(0);
    expect((await stands(other)).on).toBe(TUESDAY);
  });
});
