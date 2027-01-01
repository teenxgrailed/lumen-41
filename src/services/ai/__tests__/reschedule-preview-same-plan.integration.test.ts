/**
 * The replan preview against the run it previews, on real Postgres: the same
 * times, by the person's own hours, and nothing written until Keep.
 * Runs with SCHEDULING_INTEGRATION=1.
 */
import { scheduleAllTasksForUser } from "@/services/scheduling/TaskSchedulingService";
import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import {
  type WorkspaceAccess,
  resolveWorkspaceAccess,
} from "@/lib/auth/workspace-auth";
import {
  addDays,
  formatInTimeZone,
  fromZonedTime,
  newDate,
} from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";

import {
  SchedulePreviewConflictError,
  applyReschedulePreview,
  createReschedulePreview,
} from "../reschedule-preview";

const describeIntegration =
  process.env.SCHEDULING_INTEGRATION === "1" ? describe : describe.skip;

jest.mock("@/lib/realtime/publish", () => ({
  publishRealtimeEvent: jest.fn(async () => undefined),
  publishRealtimeEventSafe: jest.fn(async () => undefined),
}));

const ZONE = "Asia/Tokyo";
const day = (n: number) =>
  formatInTimeZone(addDays(newDate(), n), ZONE, "yyyy-MM-dd");
const local = (n: number, time: string) =>
  fromZonedTime(`${day(n)}T${time}:00`, ZONE);

describeIntegration("replan preview and the real run on Postgres", () => {
  const prefix = `same-plan-${process.pid}-${newDate().getTime()}`;
  let counter = 0;

  /** Hours 09-17 in Tokyo; the next three days are personal time. */
  async function person() {
    counter += 1;
    const user = await prisma.user.create({
      data: {
        email: `${prefix}-${counter}@example.test`,
        userSettings: { create: { timeZone: ZONE } },
        autoScheduleSettings: {
          create: {
            workDays: "[0,1,2,3,4,5,6]",
            workHourStart: 9,
            workHourEnd: 17,
          },
        },
      },
    });
    const { id: workspaceId } = await prisma.workspace.create({
      data: {
        name: "Personal",
        kind: WorkspaceKind.PERSONAL,
        personalOwnerId: user.id,
        members: { create: { userId: user.id, role: WorkspaceRole.OWNER } },
      },
    });
    await prisma.personalBlock.create({
      data: {
        userId: user.id,
        workspaceId,
        title: "Away",
        start: local(1, "00:00"),
        end: local(4, "00:00"),
      },
    });
    const task = await prisma.task.create({
      data: {
        title: "One hour",
        status: "todo",
        userId: user.id,
        assigneeId: user.id,
        workspaceId,
        isAutoScheduled: true,
        duration: 60,
      },
    });
    const workspace = (await resolveWorkspaceAccess({
      userId: user.id,
    })) as WorkspaceAccess;
    return { userId: user.id, workspaceId, workspace, taskId: task.id };
  }

  const start = async (taskId: string) =>
    (await prisma.task.findUniqueOrThrow({ where: { id: taskId } }))
      .scheduledStart;

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: { startsWith: prefix } } });
    await prisma.$disconnect();
  });

  it("shows the time the run gives, creates nobody, and Keep writes it", async () => {
    const shown = await person();
    const users = await prisma.user.count();
    const preview = await createReschedulePreview(
      shown.userId,
      shown.workspace
    );
    expect(await prisma.user.count()).toBe(users);
    expect(await start(shown.taskId)).toBeNull();
    const toStart = new Date(preview.changes[0].toStart!);

    const run = await person();
    await scheduleAllTasksForUser(run.userId);
    const real = (await start(run.taskId))!;

    // Both start from "now", so a quarter hour may tick over between them.
    expect(Math.abs(toStart.getTime() - real.getTime())).toBeLessThanOrEqual(
      15 * 60_000
    );
    // Not in personal time, and inside working hours by the person's clock.
    expect(toStart >= local(1, "00:00") && toStart < local(4, "00:00")).toBe(
      false
    );
    const hour = Number(formatInTimeZone(toStart, ZONE, "H"));
    expect(hour).toBeGreaterThanOrEqual(9);
    expect(hour).toBeLessThan(17);

    await applyReschedulePreview(
      shown.userId,
      shown.workspace,
      preview.previewToken
    );
    expect((await start(shown.taskId))!.toISOString()).toBe(
      toStart.toISOString()
    );
  });

  it.each(["a meeting", "personal time"])(
    "refuses Keep when %s appeared after the preview",
    async (what) => {
      const p = await person();
      const preview = await createReschedulePreview(p.userId, p.workspace);
      const from = new Date(preview.changes[0].toStart!);
      const to = new Date(from.getTime() + 3_600_000);
      if (what === "a meeting") {
        const feed = await prisma.calendarFeed.create({
          data: {
            userId: p.userId,
            name: "Needt",
            type: "LOCAL",
            enabled: true,
          },
        });
        await prisma.calendarEvent.create({
          data: { feedId: feed.id, title: "New", start: from, end: to },
        });
      } else {
        await prisma.personalBlock.create({
          data: {
            userId: p.userId,
            workspaceId: p.workspaceId,
            title: "New",
            start: from,
            end: to,
          },
        });
      }
      await expect(
        applyReschedulePreview(p.userId, p.workspace, preview.previewToken)
      ).rejects.toBeInstanceOf(SchedulePreviewConflictError);
      expect(await start(p.taskId)).toBeNull();
    }
  );
});
