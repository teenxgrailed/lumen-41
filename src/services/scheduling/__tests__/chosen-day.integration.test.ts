import { NextRequest } from "next/server";

import { PUT } from "@/app/api/tasks/[id]/route";
import { POST } from "@/app/api/tasks/route";
import { sendToSomeday } from "@/services/day-plan/someday";
import { scheduleAllTasksForUser } from "@/services/scheduling/TaskSchedulingService";
import { hasChosenDay, pairAfterSync } from "@/services/scheduling/day-floor";
import {
  type TaskFieldPatch,
  updateTaskFields,
} from "@/services/tasks/task-update";
import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import {
  composerDraft,
  composerParse,
} from "@/components/needt3/composer/parse";
import {
  datePatch,
  duplicateDraft,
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
import {
  withChosenDay,
  withPlacement,
  withoutPlacement,
} from "@/lib/needt3/placement";
import { prisma } from "@/lib/prisma";
import { enqueueEditReplan } from "@/lib/queue/enqueue";

/**
 * The promise behind a typed day, on real Postgres with the real scheduler and
 * the app's own composers, patches and routes: "tomorrow" is tomorrow, and a
 * task without a time stays without one.
 * Run with SCHEDULING_INTEGRATION=1 and a migrated database.
 */
/** The replan is asked for behind the write: wait until it was. */
async function waitFor(count: () => number, wanted: number) {
  for (let i = 0; i < 100 && count() < wanted; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  expect(count()).toBe(wanted);
}

const describeIntegration =
  process.env.SCHEDULING_INTEGRATION === "1" ? describe : describe.skip;

jest.mock("@/lib/auth/api-auth", () => ({ authenticateRequest: jest.fn() }));
jest.mock("@/lib/queue/enqueue", () => ({
  enqueueEditReplan: jest.fn(async () => null),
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
      ...taskPatchToApi(withPlacement(withChosenDay(draft)), tz),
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
    call(
      "PUT",
      task.id,
      taskPatchToApi(withoutPlacement(withChosenDay(patch)), tz)
    );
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

  /** As a connected AI stores it: a limit, at UTC midnight. */
  const byFriday = () =>
    prisma.task.create({
      data: {
        title: "By Friday",
        status: "todo",
        userId,
        assigneeId: userId,
        workspaceId: workspace.workspaceId,
        estimatedMinutes: 30,
        isAutoScheduled: true,
        dueDate: new Date(`${FRIDAY}T00:00:00.000Z`),
      },
    });
  const seen = async (task: { id: string }) =>
    taskFromApi((await asApi(task)) as ApiTask, tz);

  describe.each(typers)("a limit in the line, %s", (_, type) => {
    it('"by friday" may be done before it', async () => {
      const task = await type("Report by friday");
      await run();
      expect((await stands(task)).on).toBe(MONDAY);
    });

    it('"tomorrow by friday" is tomorrow', async () => {
      const task = await type("Report tomorrow by friday");
      await run();
      expect(await stands(task)).toEqual({ on: TUESDAY, risk: false });
    });
  });

  it("Undo after a move gives a connected AI's task its limit back", async () => {
    const before = await seen(await byFriday());
    await change(before, datePatch(before, WEDNESDAY, MONDAY));
    await run();
    expect((await stands(before)).on).toBe(WEDNESDAY);

    // What Undo sends: the old value of every field the move wrote.
    const { dueDate, notBefore } = before;
    await change(before, { dueDate, notBefore });
    await run();
    expect((await stands(before)).on).toBe(MONDAY);
  });

  it("a limit a connected AI sets on a typed task is not its day", async () => {
    const task = await typers[0][1]("Call Anna tomorrow");
    const result = await updateTaskFields({
      userId,
      workspace,
      taskId: task.id,
      patch: { dueDate: new Date(`${FRIDAY}T00:00:00.000Z`) },
    } as Parameters<typeof updateTaskFields>[0]);
    expect(result.ok).toBe(true);
    await run();
    expect((await stands(task)).on).toBe(MONDAY);
  });

  it("placed by a connected AI on another day, it does not jump back", async () => {
    const task = await typers[0][1]("Call Anna friday");
    const put = (patch: TaskFieldPatch) =>
      updateTaskFields({ userId, workspace, taskId: task.id, patch });
    expect((await put({ start: `${TUESDAY}T11:00` })).ok).toBe(true);
    expect((await stands(task)).on).toBe(TUESDAY);

    // Handed back to planning: Tuesday is the limit now, not Friday the day.
    expect((await put({ pinned: false })).ok).toBe(true);
    await run();
    const after = await stands(task);
    expect(after.risk).toBe(false);
    expect([MONDAY, TUESDAY]).toContain(after.on);

    // On its own day it stays a chosen day.
    const same = await typers[0][1]("Call Bob friday");
    await updateTaskFields({
      userId,
      workspace,
      taskId: same.id,
      patch: { start: `${FRIDAY}T11:00` },
    });
    expect(hasChosenDay(await row(same))).toBe(true);
  });

  it("a date from task sync counts by its calendar day", async () => {
    const task = await row(await typers[0][1]("Call Anna friday"));
    const synced = (day: string) =>
      pairAfterSync(task, new Date(`${day}T00:00:00.000Z`), tz);
    expect(synced(FRIDAY)).toBeUndefined();
    expect(synced(TUESDAY)).toBeNull();
    expect(synced(NEXT_MONDAY)).toBeNull();
    expect(pairAfterSync(task, undefined, tz)).toBeUndefined();
  });

  it("a copy means what the task meant", async () => {
    const limit = await seen(await byFriday());
    const day = await typers[0][1]("Call Anna friday");
    const off = await typers[0][1]("Call Bob tomorrow");
    await change(off, timePatch(off, null, MONDAY)!);
    const copies = [];
    for (const task of [limit, await seen(day), await seen(off)])
      copies.push(await send(duplicateDraft(task)));
    await run();
    await run();
    expect(
      await Promise.all(copies.map(async (c) => (await stands(c)).on))
    ).toEqual([MONDAY, FRIDAY, null]);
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

  it("a change answers with the revision the next change has to start from", async () => {
    let task = await typers[0][1]("Call Anna tomorrow");
    await run();
    for (const patch of [
      { done: true },
      { done: false },
      { estimatedMinutes: 45 },
    ]) {
      task = await change(task, patch);
      expect(task.updatedAt).toBe((await row(task)).updatedAt.toISOString());
    }
  });

  it("a change to a planned task starts planning again, a new name does not", async () => {
    const task = await typers[0][1]("Call Anna tomorrow");
    await run();
    jest.mocked(enqueueEditReplan).mockClear();
    // Without the flag's row an edit queues nothing.
    await change(task, { estimatedMinutes: 90 });
    expect(enqueueEditReplan).not.toHaveBeenCalled();
    await prisma.featureFlag.create({
      data: { key: "auto_reschedule", enabled: true, rolloutPercentage: 100 },
    });
    await change(task, { title: "Call Bob" });
    expect(enqueueEditReplan).not.toHaveBeenCalled();
    await change(task, { estimatedMinutes: 180 });
    await waitFor(() => jest.mocked(enqueueEditReplan).mock.calls.length, 1);
    expect(enqueueEditReplan).toHaveBeenCalledWith(userId, [task.id]);
    await change(task, { done: true });
    await waitFor(() => jest.mocked(enqueueEditReplan).mock.calls.length, 2);
    await prisma.featureFlag.delete({ where: { key: "auto_reschedule" } });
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
