/**
 * Deleting a CalDAV event: a 404 at `<uid>.ics` is not proof it is gone.
 */
import { ConnectedAccount } from "@prisma/client";

import { CalDAVCalendarService } from "@/lib/caldav-calendar";

jest.mock("@/lib/prisma", () => ({ prisma: {} }));
jest.mock("@/services/oauth/safe-fetch", () => ({
  UnsafeFetchError: class UnsafeFetchError extends Error {},
  assertPublicHost: jest.fn(async () => undefined),
}));
jest.mock("@/lib/logger", () => ({
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

const calendar = "https://dav.example.com/calendars/me/work/";

function setup(files: string[], found: string | null) {
  const service = new CalDAVCalendarService({
    id: "a",
    email: "me@example.com",
    accessToken: "secret",
    caldavUrl: "https://dav.example.com",
  } as unknown as ConnectedAccount);
  const calendarQuery = jest.fn(async () =>
    found
      ? [
          {
            href: found,
            status: 207,
            ok: true,
            props: {
              calendarData:
                "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:abc\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n",
            },
          },
        ]
      : []
  );
  jest
    .spyOn(service as unknown as { getClient(): Promise<unknown> }, "getClient")
    .mockResolvedValue({
      calendarQuery,
      propfind: async () => [{ ok: true }],
    });
  jest
    .spyOn(service, "syncCalendar")
    .mockResolvedValue({ added: [], updated: [], deleted: [] });
  const deleted: string[] = [];
  global.fetch = jest.fn(async (url: string) => {
    const path = new URL(url).pathname.split("/").pop()!;
    if (!files.includes(path)) return new Response(null, { status: 404 });
    deleted.push(path);
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;
  const run = () =>
    service.deleteEvent(
      { id: "e", feedId: "f", masterEventId: null } as never,
      calendar,
      "abc",
      "series",
      "u"
    );
  return { run, deleted, calendarQuery };
}

it("deletes the file named after the UID", async () => {
  const { run, deleted, calendarQuery } = setup(["abc.ics"], null);
  await run();
  expect(deleted).toEqual(["abc.ics"]);
  expect(calendarQuery).not.toHaveBeenCalled();
});

it("finds and deletes a file named otherwise", async () => {
  const { run, deleted } = setup(["9f3.ics"], "/calendars/me/work/9f3.ics");
  await run();
  expect(deleted).toEqual(["9f3.ics"]);
});

it("counts it as deleted only when no object has the UID", async () => {
  const { run, deleted } = setup([], null);
  await expect(run()).resolves.toBeUndefined();
  expect(deleted).toEqual([]);
});
