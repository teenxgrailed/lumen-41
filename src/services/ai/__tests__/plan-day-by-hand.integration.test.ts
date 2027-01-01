import { NextRequest } from "next/server";

import { POST } from "@/app/api/tasks/route";
import { undoAction } from "@/services/ops";
import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import {
  composerDraft,
  composerParse,
} from "@/components/needt3/composer/parse";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { ensureNewAccountDefaults } from "@/lib/auth/new-account-defaults";
import type { WorkspaceAccess } from "@/lib/auth/workspace-auth";
import { addDays, formatInTimeZone, newDate } from "@/lib/date-utils";
import { taskPatchToApi } from "@/lib/needt3/map";
import { withChosenDay, withPlacement } from "@/lib/needt3/placement";
import { prisma } from "@/lib/prisma";

import { planMyDay } from "../plan-day";

/**
 * A task typed in the app, from the line to its time, on real Postgres: the
 * composer's draft, the API route, Plan my day with the real scheduler. The
 * flag used to be missing, and the run answered "Nothing to place".
 * Run with SCHEDULING_INTEGRATION=1 and DATABASE_URL / DIRECT_URL pointing at
 * a migrated database.
 */
const describeIntegration =
  process.env.SCHEDULING_INTEGRATION === "1" ? describe : describe.skip;

jest.mock("@/lib/auth/api-auth", () => ({ authenticateRequest: jest.fn() }));
jest.mock("@/lib/queue/enqueue", () => ({
  isQueueConfigured: () => false,
  enqueueReschedule: jest.fn(async () => null),
}));
jest.mock("@/lib/realtime/publish", () => ({
  publishRealtimeEvent: jest.fn(async () => undefined),
  publishRealtimeEventSafe: jest.fn(async () => undefined),
}));

const TZ = "Europe/Zurich";

describeIntegration("a task typed in the app on Postgres", () => {
  const run = `${process.pid}-${newDate().getTime()}`;
  let userId: string;
  let workspace: WorkspaceAccess;

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: { email: `by-hand.${run}@example.test` },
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
      data: { timeZone: TZ },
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

  afterAll(async () => {
    await prisma.task.deleteMany({ where: { userId } });
    await prisma.workspace.deleteMany({ where: { personalOwnerId: userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  /** What `useCreateTask` sends for a line typed in the composer. */
  const type = async (line: string) => {
    const now = newDate();
    const draft = composerDraft(composerParse(line, now), now, "task");
    if (draft.kind !== "task") throw new Error("not a task");
    const response = await POST(
      new NextRequest("http://localhost:3000/api/tasks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          priority: "none",
          ...taskPatchToApi(withPlacement(withChosenDay(draft.task)), TZ),
          defaultReminders: false,
        }),
      })
    );
    expect(response?.status).toBe(200);
    return ((await response!.json()) as { id: string }).id;
  };
  const start = async (id: string) =>
    (await prisma.task.findUniqueOrThrow({ where: { id } })).scheduledStart;

  it("gets a time from Plan my day; one with a clock keeps its own", async () => {
    const plain = await type("Call the landlord tomorrow 15 min");
    const clock = await type("Standup tomorrow 15:00");
    const before = await start(clock);
    expect(await start(plain)).toBeNull();
    expect(before).not.toBeNull();

    const plan = await planMyDay({ userId, workspace, actor: "user" });

    expect(plan.placed).toBe(1);
    const placed = await start(plain);
    expect(placed).not.toBeNull();
    expect(placed!.getTime()).toBeLessThan(addDays(newDate(), 7).getTime());
    expect(await start(clock)).toEqual(before);
  }, 120_000);

  describe("tasks from before, with planning off", () => {
    const day = (n: number) =>
      newDate(
        `${formatInTimeZone(addDays(newDate(), n), TZ, "yyyy-MM-dd")}T00:00:00${formatInTimeZone(addDays(newDate(), n), TZ, "xxx")}`
      );
    const old = async (title: string, due: number | null, more = {}) =>
      (
        await prisma.task.create({
          data: {
            title,
            status: "todo",
            userId,
            assigneeId: userId,
            workspaceId: workspace.workspaceId,
            estimatedMinutes: 15,
            dueDate: due === null ? null : day(due),
            ...more,
          },
          select: { id: true },
        })
      ).id;
    const row = (id: string) =>
      prisma.task.findUniqueOrThrow({
        where: { id },
        select: { scheduledStart: true, isAutoScheduled: true },
      });
    const OFF = { scheduledStart: null, isAutoScheduled: false };

    beforeEach(() => prisma.task.deleteMany({ where: { userId } }));

    it("takes today's and overdue ones when the button is pressed; Undo lets go", async () => {
      const today = await old("Today", 0);
      const late = await old("Late", -20);
      const alone = await Promise.all([
        old("Tomorrow", 1),
        old("No day", null),
        old("Someday", 0, { somedayAt: newDate() }),
        old("Off the calendar", 0, { noSlot: true }),
        old("Pinned", 0, { scheduleLocked: true }),
        old("Stage", 0, { isMilestone: true }),
        old("From another app", 0, { externalTaskId: "x1" }),
        old("Started", 0, { status: "in_progress" }),
        old("Finished", 0, { status: "completed" }),
        old("In the bin", 0, { trashedAt: newDate() }),
      ]);

      // Anyone but the button: as before.
      await planMyDay({ userId, workspace, actor: "agent" });
      expect(await row(today)).toEqual(OFF);

      const plan = await planMyDay({
        userId,
        workspace,
        actor: "user",
        takeDue: true,
      });
      expect(plan.placed).toBe(2);
      for (const id of [today, late]) {
        const now = await row(id);
        expect(now.isAutoScheduled).toBe(true);
        expect(now.scheduledStart).not.toBeNull();
      }
      for (const id of alone) expect(await row(id)).toEqual(OFF);

      expect(plan.undoable).toBe(true);
      await undoAction(plan.actionId!, userId);
      expect(await row(today)).toEqual(OFF);
      expect(await row(late)).toEqual(OFF);
    }, 120_000);

    it("takes none on Just the day, and says why; one set to Auto is planned", async () => {
      const today = await old("Today", 0);
      const late = await old("Late", -1);
      await prisma.userSettings.update({
        where: { userId },
        data: { prefs: { newTasks: "day" } },
      });
      const press = () =>
        planMyDay({ userId, workspace, actor: "user", takeDue: true });
      try {
        const none = await press();
        expect(none.headline).toBe(
          "Your tasks have a day, not an hour. Pick Auto on a task to give it one"
        );
        expect(await row(today)).toEqual(OFF);
        expect(await row(late)).toEqual(OFF);

        const auto = await old("Auto", 0, { isAutoScheduled: true });
        expect((await press()).placed).toBe(1);
        expect((await row(auto)).scheduledStart).not.toBeNull();
        expect(await row(today)).toEqual(OFF);
      } finally {
        await prisma.userSettings.update({
          where: { userId },
          data: { prefs: {} },
        });
      }
    }, 120_000);

    it("takes ten at a time, today's first, and says how many are left", async () => {
      const late = await Promise.all(
        Array.from({ length: 11 }, (_, i) => old(`Late ${i}`, -1 - i))
      );
      const today = await old("Today", 0);

      const press = () =>
        planMyDay({ userId, workspace, actor: "user", takeDue: true });
      const first = await press();
      expect(first.headline).toMatch(/2 more to plan, press again$/);
      expect((await row(today)).isAutoScheduled).toBe(true);
      // The two oldest wait.
      expect(await row(late[9])).toEqual(OFF);
      expect(await row(late[10])).toEqual(OFF);

      const second = await press();
      expect(second.headline).not.toMatch(/press again/);
      expect((await row(late[10])).isAutoScheduled).toBe(true);
    }, 120_000);
  });
});
