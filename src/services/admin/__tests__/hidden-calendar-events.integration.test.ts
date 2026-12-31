/**
 * The sums are SQL, so they run on a real Postgres. Skipped without one:
 *   TEST_DATABASE_URL=postgresql://… npx jest hidden-calendar-events
 */
import { getAdminHiddenCalendarEvents } from "@/services/admin/hidden-calendar-events";

import { prisma } from "@/lib/prisma";

const run = process.env.TEST_DATABASE_URL ? describe : describe.skip;
const now = new Date("2027-01-01T12:00:00Z");

run("hidden Google events", () => {
  const ids = { user: "hidden-sums-user", google: "hidden-sums-g" };

  const clean = async () => {
    await prisma.calendarFeed.deleteMany({ where: { userId: ids.user } });
    await prisma.user.deleteMany({ where: { id: ids.user } });
  };
  beforeAll(async () => {
    await clean();
    await prisma.user.create({ data: { id: ids.user } });
    const feed = (id: string, over: object) =>
      prisma.calendarFeed.create({
        data: { id, name: id, type: "GOOGLE", userId: ids.user, ...over },
      });
    await feed(ids.google, { syncToken: "2027-01|abc", lastSync: now });
    await feed("hidden-sums-old", { syncToken: "abc", error: "boom" });
    await feed("hidden-sums-off", { enabled: false });
    await feed("hidden-sums-caldav", { type: "CALDAV" });
    const event = (
      feedId: string,
      day: string,
      archived?: string,
      syncStatus?: string
    ) => ({
      feedId,
      externalEventId: `${feedId}-${day}-${archived}`,
      title: "x",
      start: new Date(`${day}T10:00:00Z`),
      end: new Date(`${day}T11:00:00Z`),
      archivedAt: archived ? new Date(`${archived}T09:00:00Z`) : null,
      syncStatus,
    });
    await prisma.calendarEvent.createMany({
      data: [
        event(ids.google, "2026-12-10"),
        event(ids.google, "2027-01-10"),
        // January, hidden in December; December, hidden in January.
        event(ids.google, "2027-01-11", "2026-12-20"),
        event("hidden-sums-old", "2026-12-11", "2027-01-01"),
        event(ids.google, "2026-12-12", "2026-12-20"),
        event(ids.google, "2026-12-13", "2027-01-01", "REMOVED_UPSTREAM"),
        event("hidden-sums-off", "2027-01-12", "2026-12-20"),
        event("hidden-sums-caldav", "2027-01-13", "2026-12-20"),
      ],
    });
  });
  afterAll(async () => {
    await clean();
    await prisma.$disconnect();
  });

  it("counts each hidden event once, of switched-on Google calendars", async () => {
    const sums = await getAdminHiddenCalendarEvents(now);
    expect(sums).toMatchObject({
      calendars: { total: 2, reread: 1, syncedToday: 1, withError: 1 },
      events: {
        shown: 2,
        shownFrom2027: 1,
        hiddenMarked: 1,
        hiddenByYear: 2,
        hiddenByYearFrom2027: 1,
        hiddenOther: 1,
      },
      peopleWithHiddenByYear: 1,
    });
    expect(JSON.stringify(sums)).not.toContain("hidden-sums");
  });
});
