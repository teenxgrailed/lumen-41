/**
 * The waiting delete on real Postgres: Undo calls it off, the job makes it,
 * and a refusing provider brings the event back.
 * Runs with SCHEDULING_INTEGRATION=1.
 */
import { NextRequest } from "next/server";

import { PATCH } from "@/app/api/events/[id]/route";
import {
  DELETE_DONE,
  DELETE_WAITING,
  holdProviderDelete,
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

  beforeEach(() => jest.clearAllMocks());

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
      { eventId: made.id, mode: "single" },
      10_000
    );

    await runProviderDelete({ eventId: made.id, mode: "single" }, false);
    expect(deleteGoogleEvent).toHaveBeenCalledTimes(1);
    expect(await row(made.id)).toMatchObject({ syncStatus: DELETE_DONE });
    // Undo after that says so instead of showing a ghost.
    expect(await undo(made.id)).toBe(409);
  });

  it("is called off by Undo", async () => {
    const made = await event();
    await holdProviderDelete(made, "single");
    expect(await undo(made.id)).toBe(200);
    await runProviderDelete({ eventId: made.id, mode: "single" }, false);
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
    const job = { eventId: made.id, mode: "single" as const };

    await expect(runProviderDelete(job, false)).rejects.toThrow("down");
    expect(await row(made.id)).toMatchObject({ syncStatus: DELETE_WAITING });
    await expect(runProviderDelete(job, true)).rejects.toThrow("down");
    expect(await row(made.id)).toMatchObject({
      archivedAt: null,
      syncStatus: null,
    });
  });

  it("deletes at once when there is no queue", async () => {
    jest.mocked(enqueueProviderDelete).mockResolvedValueOnce(null);
    const made = await event();
    expect(await holdProviderDelete(made, "single")).toBe(false);
    expect((await row(made.id)).archivedAt).toBeNull();
  });
});
