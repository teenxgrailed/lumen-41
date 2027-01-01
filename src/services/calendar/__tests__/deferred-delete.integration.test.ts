/**
 * The waiting delete on real Postgres: Undo calls it off, the job makes it,
 * and a refusing provider brings the event back.
 * Runs with SCHEDULING_INTEGRATION=1.
 */
import { NextRequest } from "next/server";

import { PATCH } from "@/app/api/events/[id]/route";
import {
  DELETE_DONE,
  DELETE_RUNNING,
  DELETE_WAITING,
  holdProviderDelete,
  releaseStuckDeletes,
  runProviderDelete,
} from "@/services/calendar/deferred-delete";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { newDate } from "@/lib/date-utils";
import { deleteGoogleEvent } from "@/lib/google-calendar";
import { prisma } from "@/lib/prisma";
import { enqueueProviderDelete } from "@/lib/queue/enqueue";

const describeIntegration =
  process.env.SCHEDULING_INTEGRATION === "1" ? describe : describe.skip;

jest.mock("@/lib/auth/api-auth", () => ({ authenticateRequest: jest.fn() }));
jest.mock("@/lib/google-calendar", () => ({ deleteGoogleEvent: jest.fn() }));
jest.mock("@/lib/outlook-calendar", () => ({ deleteOutlookEvent: jest.fn() }));
jest.mock("@/lib/caldav-calendar", () => ({
  CalDAVCalendarService: jest.fn(),
}));
jest.mock("@/lib/queue/enqueue", () => ({
  enqueueProviderDelete: jest.fn(async () => ({ id: "job" })),
}));
jest.mock("@/services/reminders/reminders", () => ({
  rescheduleRemindersSoon: jest.fn(),
}));

describeIntegration("a delete that waits for Undo, on Postgres", () => {
  const email = `held-${process.pid}-${newDate().getTime()}@example.test`;
  let feedId = "";

  beforeAll(async () => {
    const user = await prisma.user.create({ data: { email } });
    const account = await prisma.connectedAccount.create({
      data: {
        provider: "GOOGLE",
        email,
        accessToken: "a",
        refreshToken: "r",
        expiresAt: newDate(),
        userId: user.id,
      },
    });
    feedId = (
      await prisma.calendarFeed.create({
        data: {
          name: "Work",
          type: "GOOGLE",
          url: "work@example.test",
          userId: user.id,
          accountId: account.id,
        },
      })
    ).id;
    jest.mocked(authenticateRequest).mockResolvedValue({ userId: user.id });
  });

  afterAll(async () => {
    await prisma.calendarEvent.deleteMany({ where: { feedId } });
    await prisma.calendarFeed.deleteMany({ where: { id: feedId } });
    await prisma.connectedAccount.deleteMany({ where: { email } });
    await prisma.user.deleteMany({ where: { email } });
    await prisma.$disconnect();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(deleteGoogleEvent).mockReset();
  });

  const event = () =>
    prisma.calendarEvent.create({
      data: {
        feedId,
        externalEventId: `g-${Math.random()}`,
        title: "Call",
        start: newDate("2027-01-05T10:00:00Z"),
        end: newDate("2027-01-05T11:00:00Z"),
      },
    });
  const row = (id: string) =>
    prisma.calendarEvent.findUniqueOrThrow({ where: { id } });
  /** What the queued job of the latest hold carries. */
  const queued = () => jest.mocked(enqueueProviderDelete).mock.calls.at(-1)![0];
  const undo = async (id: string) =>
    (
      await PATCH(
        new NextRequest(`http://localhost/api/events/${id}`, {
          method: "PATCH",
          body: JSON.stringify({ restore: true }),
        }),
        { params: Promise.resolve({ id }) }
      )
    )?.status;

  it("hides at once and deletes nothing until the job runs", async () => {
    const made = await event();
    expect(await holdProviderDelete(made, "single")).toBe(true);
    expect(await row(made.id)).toMatchObject({ syncStatus: DELETE_WAITING });
    expect((await row(made.id)).archivedAt).not.toBeNull();
    expect(deleteGoogleEvent).not.toHaveBeenCalled();
    expect(enqueueProviderDelete).toHaveBeenCalledWith(
      expect.objectContaining({ eventId: made.id, mode: "single" }),
      10_000
    );

    await runProviderDelete(queued(), false);
    expect(deleteGoogleEvent).toHaveBeenCalledTimes(1);
    expect(await row(made.id)).toMatchObject({ syncStatus: DELETE_DONE });
    // Undo after that says so instead of showing a ghost.
    expect(await undo(made.id)).toBe(409);
  });

  it("is called off by Undo", async () => {
    const made = await event();
    await holdProviderDelete(made, "single");
    expect(await undo(made.id)).toBe(200);
    await runProviderDelete(queued(), false);
    expect(deleteGoogleEvent).not.toHaveBeenCalled();
    expect(await row(made.id)).toMatchObject({
      archivedAt: null,
      syncStatus: null,
    });
  });

  it("stays hidden for a retry, and comes back after the last one", async () => {
    const made = await event();
    await holdProviderDelete(made, "single");
    jest.mocked(deleteGoogleEvent).mockRejectedValue(new Error("down"));
    const job = queued();

    await expect(runProviderDelete(job, false)).rejects.toThrow("down");
    expect(await row(made.id)).toMatchObject({ syncStatus: DELETE_WAITING });
    await expect(runProviderDelete(job, true)).rejects.toThrow("down");
    expect(await row(made.id)).toMatchObject({
      archivedAt: null,
      syncStatus: null,
    });
  });

  it("is finished by the job run again after a restart", async () => {
    const made = await event();
    await holdProviderDelete(made, "single");
    await prisma.calendarEvent.update({
      where: { id: made.id },
      data: { syncStatus: DELETE_RUNNING },
    });
    await runProviderDelete(queued(), false);
    expect(deleteGoogleEvent).toHaveBeenCalledTimes(1);
    expect(await row(made.id)).toMatchObject({ syncStatus: DELETE_DONE });
  });

  it.each([404, 410])(
    "counts %s from the provider as deleted",
    async (code) => {
      const made = await event();
      await holdProviderDelete(made, "single");
      jest
        .mocked(deleteGoogleEvent)
        .mockRejectedValueOnce(Object.assign(new Error("gone"), { code }));
      await runProviderDelete(queued(), false);
      expect(await row(made.id)).toMatchObject({ syncStatus: DELETE_DONE });
    }
  );

  it("does not run a newer hold early with an undone delete's job", async () => {
    const made = await event();
    await holdProviderDelete(made, "single");
    const old = queued();
    await undo(made.id);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await holdProviderDelete(made, "single");
    await runProviderDelete(old, false);
    expect(deleteGoogleEvent).not.toHaveBeenCalled();
    expect(await row(made.id)).toMatchObject({ syncStatus: DELETE_WAITING });
  });

  it("brings back a delete nothing finished for half an hour", async () => {
    const made = await event();
    await holdProviderDelete(made, "single");
    expect(await releaseStuckDeletes()).toBe(0);
    await prisma.calendarEvent.update({
      where: { id: made.id },
      data: { archivedAt: newDate(newDate().getTime() - 31 * 60_000) },
    });
    expect(await releaseStuckDeletes()).toBe(1);
    expect((await row(made.id)).archivedAt).toBeNull();
  });

  it("deletes at once when there is no queue", async () => {
    jest.mocked(enqueueProviderDelete).mockResolvedValueOnce(null);
    const made = await event();
    expect(await holdProviderDelete(made, "single")).toBe(false);
    expect((await row(made.id)).archivedAt).toBeNull();
  });
});
