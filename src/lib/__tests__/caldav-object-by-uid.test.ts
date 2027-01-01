/**
 * A server that does not name its files after the UID: the object is asked for
 * by UID, and its address is only followed on the calendar's own host.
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
const ics = (uid: string) =>
  `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:${uid}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
const entry = (href: string, uid: string) => ({
  href,
  status: 207,
  ok: true,
  props: { calendarData: ics(uid) },
});

function setup(answer: unknown[]) {
  const service = new CalDAVCalendarService({
    id: "a",
    email: "me@example.com",
    accessToken: "secret",
    caldavUrl: "https://dav.example.com",
  } as unknown as ConnectedAccount);
  const calendarQuery = jest.fn(async () => answer);
  jest
    .spyOn(service as unknown as { getClient(): Promise<unknown> }, "getClient")
    .mockResolvedValue({ calendarQuery });
  const fetched = jest.fn(async (url: string) =>
    url === `${calendar}abc.ics`
      ? new Response("", { status: 404 })
      : new Response("object", { status: 200, headers: { etag: '"1"' } })
  );
  global.fetch = fetched as unknown as typeof fetch;
  const read = () =>
    (
      service as unknown as {
        fetchObject(p: string, u: string): Promise<{ url: string }>;
      }
    ).fetchObject(calendar, "abc");
  return { read, fetched, calendarQuery };
}

it("follows a relative address of the object with this UID", async () => {
  const { read, calendarQuery } = setup([
    entry("/calendars/me/work/other.ics", "abc-not-this"),
    entry("/calendars/me/work/9f3.ics", "abc"),
  ]);
  expect((await read()).url).toBe(`${calendar}9f3.ics`);
  expect(JSON.stringify(calendarQuery.mock.calls)).toContain('"_text":"abc"');
});

it.each([
  ["another host", "https://elsewhere.example.net/9f3.ics"],
  ["plain http", "http://dav.example.com/calendars/me/work/9f3.ics"],
])("sends nothing to %s", async (_, href) => {
  const { read, fetched } = setup([entry(href, "abc")]);
  await expect(read()).rejects.toThrow("another host");
  // Only the first, guessed address was asked.
  expect(fetched).toHaveBeenCalledTimes(1);
});
