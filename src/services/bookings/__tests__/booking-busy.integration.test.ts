/**
 * A booking page against PostgreSQL: a guest is only offered, and can only
 * take, time the owner really has free. Runs with BOOKING_INTEGRATION=1.
 * Email is replaced; nothing is sent.
 */
import { NextRequest } from "next/server";

import * as pagesRoute from "@/app/api/booking-pages/route";
import * as tasksRoute from "@/app/api/tasks/route";
import {
  createBooking,
  getBookingSlots,
} from "@/services/bookings/booking-service";

import { addDays, addMinutes, fromZonedTime, newDate } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";

let currentUser = "";
jest.mock("next-auth/jwt", () => ({
  getToken: jest.fn(async () => ({ sub: currentUser, sessionVersion: 0 })),
}));
jest.mock("@/lib/email/email-service", () => ({
  EmailService: { sendEmail: jest.fn(async () => ({ jobId: "test" })) },
}));
jest.mock("@/lib/logger", () => ({
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

const describeIntegration =
  process.env.BOOKING_INTEGRATION === "1" ? describe : describe.skip;
const PREFIX = "booking-integration-";

/** The first Monday at least a week out, so notice never hides a slot. */
const monday = (() => {
  let day = addDays(newDate(), 7);
  while (day.getUTCDay() !== 1) day = addDays(day, 1);
  return newDate(`${day.toISOString().slice(0, 10)}T00:00:00.000Z`);
})();
const day = (n: number) => addDays(monday, n).toISOString().slice(0, 10);
const at = (n: number, time: string) => newDate(`${day(n)}T${time}:00.000Z`);

let counter = 0;

async function owner(timeZone = "UTC") {
  counter += 1;
  const id = `${PREFIX}${Date.now()}-${counter}`;
  await prisma.user.create({
    data: {
      id,
      email: `${id}@example.test`,
      emailVerified: newDate(),
      userSettings: { create: { timeZone } },
    },
  });
  const workspace = await prisma.workspace.create({
    data: { name: "p", kind: "PERSONAL", personalOwnerId: id },
  });
  await prisma.workspaceMember.create({
    data: { workspaceId: workspace.id, userId: id, role: "OWNER" },
  });
  const feed = await prisma.calendarFeed.create({
    data: { userId: id, name: "Needt", type: "LOCAL", enabled: true },
  });
  const hours = [{ start: "09:00", end: "17:00" }];
  const page = await prisma.bookingPage.create({
    data: {
      userId: id,
      slug: id,
      title: "Call",
      timeZone,
      bookingHorizonDays: 400,
      availability: Object.fromEntries(
        [0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), hours])
      ),
    },
  });
  currentUser = id;
  return { id, slug: page.slug, feedId: feed.id, workspaceId: workspace.id };
}
type Owner = Awaited<ReturnType<typeof owner>>;

async function offered(o: Owner, start: Date) {
  const result = await getBookingSlots(o.slug, {
    from: addMinutes(start, -1),
    days: 1,
  });
  return result!.slots.some((slot) => slot.start === start.toISOString());
}

const book = (o: Owner, start: Date, key = `k-${(counter += 1)}`) =>
  createBooking({
    slug: o.slug,
    idempotencyKey: key,
    guestName: "Guest",
    guestEmail: "guest@example.test",
    start,
    timeZone: "UTC",
  });

/** Neither listed nor bookable. */
async function expectTaken(o: Owner, start: Date) {
  expect(await offered(o, start)).toBe(false);
  await expect(book(o, start)).rejects.toThrow("INVALID_SLOT");
}

const event = (o: Owner, start: Date, end: Date, data: object = {}) =>
  prisma.calendarEvent.create({
    data: { feedId: o.feedId, title: "Busy", start, end, ...data },
  });

const createPage = (body: object) =>
  pagesRoute.POST(
    new NextRequest("http://localhost/api/booking-pages", {
      method: "POST",
      body: JSON.stringify({ title: "Call", ...body }),
    })
  );

describeIntegration("booking page busy time with PostgreSQL", () => {
  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { startsWith: PREFIX } } });
    await prisma.$disconnect();
  });

  it("keeps a task that has a time but no scheduled block", async () => {
    const o = await owner();
    const res = await tasksRoute.POST(
      new NextRequest("http://localhost/api/tasks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: "Timed",
          status: "todo",
          scheduledStart: at(0, "10:00"),
          scheduledEnd: at(0, "11:00"),
        }),
      })
    );
    expect(res!.status).toBe(200);
    await expectTaken(o, at(0, "10:00"));
  });

  it("keeps personal time, its repeats included", async () => {
    const o = await owner();
    await prisma.personalBlock.create({
      data: {
        userId: o.id,
        workspaceId: o.workspaceId,
        title: "Gym",
        start: at(0, "12:00"),
        end: at(0, "13:00"),
        rrule: "FREQ=WEEKLY",
      },
    });
    await expectTaken(o, at(0, "12:00"));
    await expectTaken(o, at(7, "12:00"));
  });

  it("keeps every week of a repeating event of the Needt calendar", async () => {
    const o = await owner();
    await event(o, at(0, "13:00"), at(0, "14:00"), {
      isRecurring: true,
      recurrenceRule: "FREQ=WEEKLY",
    });
    await expectTaken(o, at(7, "13:00"));
    await expectTaken(o, at(14, "13:00"));
    expect(await offered(o, at(8, "13:00"))).toBe(true);
  });

  it("repeats that event at the same wall-clock time across a clock change", async () => {
    const o = await owner("Europe/Zurich");
    const year =
      newDate().getUTCFullYear() + (newDate().getUTCMonth() > 1 ? 1 : 0);
    // A Sunday in early March and the first Sunday of summer time.
    const march = newDate(`${year}-03-31T12:00:00.000Z`);
    const change = addDays(march, -march.getUTCDay());
    const before = addDays(change, -14).toISOString().slice(0, 10);
    const after = addDays(change, 7).toISOString().slice(0, 10);
    const wall = (date: string, time: string) =>
      fromZonedTime(`${date}T${time}:00`, "Europe/Zurich");
    if (addDays(newDate(), 300) < wall(after, "13:00")) return;
    await event(o, wall(before, "13:00"), wall(before, "14:00"), {
      isRecurring: true,
      recurrenceRule: "FREQ=WEEKLY",
    });
    await expectTaken(o, wall(after, "13:00"));
    expect(await offered(o, wall(after, "14:00"))).toBe(true);
  });

  it.each([
    ["BLOCK_WHOLE_DAY", {}, "10:00", null],
    ["BLOCK_HOURS", { startTime: "10:00", endTime: "11:00" }, "10:00", "12:00"],
    ["START_LATER", { startTime: "11:00" }, "10:00", "12:00"],
    ["STOP_EARLY", { endTime: "15:00" }, "15:00", "12:00"],
  ] as const)(
    "follows a %s override of that date, in the owner's zone",
    async (kind, times, taken, free) => {
      const o = await owner("Asia/Tokyo");
      const local = (time: string) =>
        fromZonedTime(`${day(2)}T${time}:00`, "Asia/Tokyo");
      await prisma.flexibleHoursOverride.create({
        data: { userId: o.id, date: at(2, "00:00"), kind, ...times },
      });
      await expectTaken(o, local(taken));
      if (free) expect(await offered(o, local(free))).toBe(true);
    }
  );

  it("keeps the buffer after an existing booking", async () => {
    const o = await owner();
    await book(o, at(0, "10:00"));
    // 30 minutes long with 10 after: 10:30 is too close, 10:45 is not.
    await expectTaken(o, at(0, "10:30"));
    expect(await offered(o, at(0, "10:45"))).toBe(true);
  });

  it("is not closed by free, declined or all-day free events", async () => {
    const o = await owner();
    await event(o, at(0, "10:00"), at(0, "11:00"), { transparent: true });
    await event(o, at(0, "12:00"), at(0, "13:00"), { selfDeclined: true });
    await event(o, at(1, "00:00"), at(2, "00:00"), {
      allDay: true,
      transparent: true,
    });
    await event(o, at(2, "00:00"), at(3, "00:00"), { allDay: true });
    expect(await offered(o, at(0, "10:00"))).toBe(true);
    expect(await offered(o, at(0, "12:00"))).toBe(true);
    expect(await offered(o, at(1, "10:00"))).toBe(true);
    // An all-day event that is not "free" still closes its day.
    expect(await offered(o, at(2, "10:00"))).toBe(false);
  });

  it("is not closed by a calendar switched off for scheduling", async () => {
    const o = await owner();
    const other = await prisma.calendarFeed.create({
      data: { userId: o.id, name: "Other", type: "CALDAV", enabled: true },
    });
    await prisma.autoScheduleSettings.create({
      data: {
        userId: o.id,
        workHourStart: 9,
        workHourEnd: 17,
        excludedCalendars: JSON.stringify([other.id]),
      },
    });
    await prisma.calendarEvent.create({
      data: {
        feedId: other.id,
        title: "Elsewhere",
        start: at(0, "10:00"),
        end: at(0, "11:00"),
      },
    });
    expect(await offered(o, at(0, "10:00"))).toBe(true);
  });

  it("gives two guests asking for one slot exactly one booking", async () => {
    const o = await owner();
    const results = await Promise.allSettled([
      book(o, at(0, "10:00")),
      book(o, at(0, "10:00")),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const refused = results.find((r) => r.status === "rejected");
    expect(String((refused as PromiseRejectedResult).reason)).toMatch(
      /SLOT_UNAVAILABLE|INVALID_SLOT/
    );
    expect(await prisma.booking.count({ where: { ownerId: o.id } })).toBe(1);
  });

  it("still books a free slot when Postgres cancels the first attempt", async () => {
    const o = await owner();
    const task = await prisma.task.create({
      data: { title: "Elsewhere", status: "todo", userId: o.id },
    });
    let booking!: ReturnType<typeof book>;
    // Another serializable writer, like a scheduler run: it has read the
    // calendar, changes a task, and commits while the booking is being written.
    // The row lock on the calendar holds the booking's insert until then.
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "CalendarFeed" WHERE id = ${o.feedId} FOR UPDATE`;
        await tx.calendarEvent.findMany({ where: { feedId: o.feedId } });
        await tx.task.update({
          where: { id: task.id },
          data: { title: "Changed" },
        });
        booking = book(o, at(0, "10:00"));
        booking.catch(() => undefined);
        await new Promise((resolve) => setTimeout(resolve, 1500));
      },
      { isolationLevel: "Serializable", timeout: 10_000 }
    );
    await expect(booking).resolves.toMatchObject({ status: "SUCCEEDED" });
    expect(await prisma.booking.count({ where: { ownerId: o.id } })).toBe(1);
  }, 20_000);

  it("holds the Free limit against pages created at once", async () => {
    const o = await owner();
    await prisma.bookingPage.deleteMany({ where: { userId: o.id } });
    const answers = await Promise.all(
      ["a", "b", "c"].map((s) => createPage({ slug: `${o.id}-${s}` }))
    );
    expect(answers.map((r) => r!.status).sort()).toEqual([201, 403, 403]);
    expect(await prisma.bookingPage.count({ where: { userId: o.id } })).toBe(1);
  });

  it("refuses a time zone that does not exist", async () => {
    const o = await owner();
    await prisma.bookingPage.deleteMany({ where: { userId: o.id } });
    const res = await createPage({
      slug: `${o.id}-z`,
      timeZone: "Nowhere/City",
    });
    expect(res!.status).toBe(400);
  });

  it("answers no slots, without failing, for a stored bad time zone", async () => {
    const o = await owner();
    await prisma.bookingPage.update({
      where: { slug: o.slug },
      data: { timeZone: "Nowhere/City" },
    });
    await expect(getBookingSlots(o.slug)).resolves.toMatchObject({
      slots: [],
    });
  });
});
