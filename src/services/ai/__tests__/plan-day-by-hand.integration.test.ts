import { NextRequest } from "next/server";

import { POST } from "@/app/api/tasks/route";
import { WorkspaceKind, WorkspaceRole } from "@prisma/client";

import {
  composerDraft,
  composerParse,
} from "@/components/needt3/composer/parse";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { ensureNewAccountDefaults } from "@/lib/auth/new-account-defaults";
import type { WorkspaceAccess } from "@/lib/auth/workspace-auth";
import { addDays, newDate } from "@/lib/date-utils";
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
});
