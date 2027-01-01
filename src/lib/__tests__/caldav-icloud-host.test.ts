/**
 * Where an account's password may go: its own origin, and for iCloud the
 * numbered calendar host, nothing else.
 */
import { ConnectedAccount } from "@prisma/client";

import {
  CalDAVCalendarService,
  assertCalDAVRequestUrl,
} from "@/lib/caldav-calendar";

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

const icloud = "https://caldav.icloud.com";

it.each([
  "https://caldav.icloud.com/1/calendars/home/",
  "https://p12-caldav.icloud.com/1/calendars/home/",
  "https://p1-caldav.icloud.com:443/x.ics",
])("lets an iCloud account reach %s", async (url) => {
  await expect(assertCalDAVRequestUrl(url, icloud)).resolves.toContain(
    "caldav.icloud.com"
  );
});

it.each([
  ["a look-alike suffix", "https://p12-caldav.icloud.com.evil.test/x", icloud],
  ["a look-alike prefix", "https://evil-caldav.icloud.com/x", icloud],
  ["four digits", "https://p1234-caldav.icloud.com/x", icloud],
  ["another iCloud host", "https://www.icloud.com/x", icloud],
  ["another port", "https://p12-caldav.icloud.com:8443/x", icloud],
  ["plain http", "http://p12-caldav.icloud.com/x", icloud],
  [
    "somebody else's account",
    "https://p12-caldav.icloud.com/x",
    "https://caldav.fastmail.com",
  ],
])("refuses %s", async (_, url, account) => {
  await expect(assertCalDAVRequestUrl(url, account)).rejects.toThrow(
    "points away"
  );
});

it("sends a write to the numbered host, without following redirects", async () => {
  const service = new CalDAVCalendarService({
    id: "a",
    email: "me@example.com",
    accessToken: "secret",
    caldavUrl: icloud,
  } as unknown as ConnectedAccount);
  const fetched = jest.fn(async () => {
    throw new Error("stop after the address");
  });
  global.fetch = fetched as unknown as typeof fetch;
  await expect(
    (
      service as unknown as {
        davFetch(url: string): Promise<unknown>;
      }
    ).davFetch("https://p12-caldav.icloud.com/1/calendars/home/new.ics")
  ).rejects.toThrow("stop after the address");
  expect(fetched).toHaveBeenCalledWith(
    "https://p12-caldav.icloud.com/1/calendars/home/new.ics",
    expect.objectContaining({ redirect: "manual" })
  );
});
