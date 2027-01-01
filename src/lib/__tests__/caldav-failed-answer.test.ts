import type { ConnectedAccount } from "@prisma/client";
import { DAVClient } from "tsdav";

import { CalDAVCalendarService } from "@/lib/caldav-calendar";
import { prisma } from "@/lib/prisma";

/* The real tsdav client against made-up server answers. */
jest.mock("@/lib/prisma", () => ({
  prisma: {
    calendarFeed: { findFirst: jest.fn(), update: jest.fn() },
    calendarEvent: { updateMany: jest.fn() },
  },
}));
jest.mock("@/lib/logger", () => ({
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

const PATH = "https://dav.example.com/home/";
const XML = { "content-type": "application/xml" };
const multistatus = (body = "") =>
  `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${body}</d:multistatus>`;
const found = multistatus(
  `<d:response><d:href>/home/</d:href><d:propstat><d:prop><d:resourcetype/></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`
);
const realFetch = global.fetch;
const report = jest.fn();
const propfind = jest.fn();

function sync() {
  const service = new CalDAVCalendarService({
    id: "acct-1",
    email: "me@example.com",
  } as unknown as ConnectedAccount);
  const client = new DAVClient({
    serverUrl: "https://dav.example.com",
    credentials: { username: "me", password: "x" },
    authMethod: "Basic",
    defaultAccountType: "caldav",
  });
  (service as unknown as { getClient: () => Promise<unknown> }).getClient =
    async () => client;
  return service.syncCalendar("feed-1", PATH, "user-1");
}

beforeEach(() => {
  jest.clearAllMocks();
  const feed = { id: "feed-1", syncToken: null };
  jest.mocked(prisma.calendarFeed.findFirst).mockResolvedValue(feed as never);
  global.fetch = (async (_url: string, init: { method: string }) =>
    init.method === "REPORT" ? report() : propfind()) as never;
});
afterAll(() => {
  global.fetch = realFetch;
});

describe("a CalDAV server that does not answer the query", () => {
  it.each([
    ["503 with a body", () => new Response("busy", { status: 503 })],
    ["429 without a body", () => new Response("", { status: 429 })],
    [
      "a sign-in page",
      () =>
        new Response("<html></html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        }),
    ],
  ])("%s fails the sync and hides nothing", async (_name, answer) => {
    report.mockImplementation(answer);
    propfind.mockImplementation(answer);
    await expect(sync()).rejects.toThrow(/CalDAV/);
    expect(prisma.calendarEvent.updateMany).not.toHaveBeenCalled();
    expect(prisma.calendarFeed.update).not.toHaveBeenCalled();
  });

  it("still empties a calendar that really is empty", async () => {
    report.mockImplementation(
      () => new Response(multistatus(), { status: 207, headers: XML })
    );
    propfind.mockImplementation(
      () => new Response(found, { status: 207, headers: XML })
    );
    await sync();
    expect(prisma.calendarEvent.updateMany).toHaveBeenCalledTimes(1);
  });
});
