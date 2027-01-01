/**
 * Outlook Calendar from sign-in to busy time, against PostgreSQL and a fake
 * Microsoft Graph answering over fetch. Runs with OUTLOOK_INTEGRATION=1.
 * Nothing reaches Microsoft.
 */
import { NextRequest } from "next/server";

import * as accountsRoute from "@/app/api/accounts/route";
import * as authRoute from "@/app/api/calendar/outlook/auth/route";
import * as callbackRoute from "@/app/api/calendar/outlook/route";
import * as webhookRoute from "@/app/api/webhooks/outlook/route";
import { ownerBusyTime } from "@/services/bookings/busy-time";
import { syncFeedByType } from "@/worker/feed-sync";

import { calendarOAuthStateCookieValue } from "@/lib/calendar-oauth";
import { addDays, createAllDayDate, newDate } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";
import { enqueueCalendarSync, enqueueWebhookRenew } from "@/lib/queue/enqueue";

let currentUser = "";
jest.mock("next-auth/jwt", () => ({
  getToken: jest.fn(async () => ({ sub: currentUser, sessionVersion: 0 })),
}));
jest.mock("@/lib/activation-events", () => ({ recordActivation: jest.fn() }));
// Not under test, and it pulls in an HTTP stack of its own.
jest.mock("@/lib/caldav-calendar", () => ({
  CalDAVCalendarService: jest.fn(),
}));
jest.mock("@/lib/queue/enqueue", () => ({
  isQueueConfigured: () => true,
  enqueueCalendarSync: jest.fn(async () => ({})),
  enqueueWebhookRenew: jest.fn(async () => ({})),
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
  process.env.OUTLOOK_INTEGRATION === "1" ? describe : describe.skip;
const PREFIX = "outlook-integration-";
const GRAPH = "https://graph.microsoft.com/v1.0";

/** Noon UTC, `days` from today, as Graph writes it with a UTC preference. */
const dayString = (days: number) =>
  addDays(newDate(), days).toISOString().slice(0, 10);
const time = (days: number, clock: string) => ({
  dateTime: `${dayString(days)}T${clock}:00.0000000`,
  timeZone: "UTC",
});
const at = (days: number, clock: string) =>
  newDate(`${dayString(days)}T${clock}:00.000Z`);

const meeting = (
  id: string,
  days: number,
  extra: Record<string, unknown> = {}
) => ({
  id,
  subject: id,
  body: { contentType: "text", content: "" },
  start: time(days, "10:00"),
  end: time(days, "11:00"),
  isAllDay: false,
  isCancelled: false,
  showAs: "busy",
  sensitivity: "normal",
  responseStatus: { response: "accepted" },
  type: "singleInstance",
  ...extra,
});

const FIRST_EVENTS = () => [
  meeting("busy", 2),
  meeting("free", 2, { showAs: "free" }),
  meeting("elsewhere", 2, { showAs: "workingElsewhere" }),
  meeting("tentative", 2, { showAs: "tentative" }),
  meeting("declined", 2, { responseStatus: { response: "declined" } }),
  meeting("cancelled", 2, { isCancelled: true }),
  meeting("private", 2, { sensitivity: "private" }),
  meeting("holiday", 5, {
    isAllDay: true,
    start: time(5, "00:00"),
    end: time(6, "00:00"),
  }),
  meeting("conference", 7, { end: time(9, "11:00"), showAs: "oof" }),
  // A series: Graph lists every occurrence, and no master.
  meeting("standup-1", 3, { type: "occurrence", seriesMasterId: "standup" }),
  meeting("standup-2", 4, { type: "occurrence", seriesMasterId: "standup" }),
  meeting("standup-3", 5, { type: "exception", seriesMasterId: "standup" }),
];

/** The mailbox, and what the fake was asked. */
const graph = {
  events: [] as ReturnType<typeof meeting>[],
  delta: "changed" as "changed" | "same" | "gone",
  token: "ok" as "ok" | "revoked" | "outage",
  asked: [] as { method: string; url: string; prefer: string; body: string }[],
  round: 0,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

async function fakeMicrosoft(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = init?.method ?? "GET";
  const headers = new Headers(init?.headers as HeadersInit | undefined);
  graph.asked.push({
    method,
    url: url.href,
    prefer: headers.get("Prefer") ?? "",
    body: typeof init?.body === "string" ? init.body : "",
  });

  if (url.host === "login.microsoftonline.com") {
    if (graph.token === "revoked") {
      return json(
        { error: "invalid_grant", error_description: "AADSTS50173" },
        400
      );
    }
    if (graph.token === "outage") return json({}, 503);
    return json({
      access_token: "access",
      refresh_token: "refresh",
      expires_in: 3600,
    });
  }

  const path = url.pathname.replace("/v1.0", "");
  if (path === "/me") {
    return json({
      id: "p",
      mail: null,
      userPrincipalName: `${currentUser}@outlook.com`,
    });
  }
  if (path === "/me/calendars") {
    return url.searchParams.has("$skip")
      ? json({ value: [{ id: "team=", name: "Team", hexColor: "" }] })
      : json({
          value: [
            { id: "main=", name: "Calendar", color: "auto", hexColor: "" },
          ],
          "@odata.nextLink": `${GRAPH}/me/calendars?$skip=1`,
        });
  }
  if (path === "/subscriptions" && method === "POST") {
    return json(
      {
        id: `sub-${currentUser}-${(graph.round += 1)}`,
        expirationDateTime: addDays(newDate(), 2).toISOString(),
      },
      201
    );
  }
  if (path.startsWith("/subscriptions/")) {
    return new Response(null, { status: 204 });
  }

  // Only the main calendar has anything on it.
  const events = path.includes("main") ? graph.events : [];
  const deltaLink = `${GRAPH}/delta-state?$deltatoken=${(graph.round += 1)}`;
  if (path.endsWith("/calendarView/delta")) {
    return json({ value: [], "@odata.deltaLink": deltaLink });
  }
  if (path === "/delta-state") {
    if (graph.delta === "gone") {
      return json({ error: { code: "syncStateNotFound" } }, 410);
    }
    return json({
      value:
        graph.delta === "same"
          ? []
          : [{ id: "x", "@removed": { reason: "deleted" } }],
      "@odata.deltaLink": deltaLink,
    });
  }
  if (path.endsWith("/calendarView")) {
    // Two pages.
    const page = url.searchParams.has("$skip") ? 1 : 0;
    return json({
      value: events.filter((_, i) => i % 2 === page),
      ...(page === 0 && {
        "@odata.nextLink": `${url.href}&$skip=1`,
      }),
    });
  }
  return json({ error: { code: "ErrorItemNotFound" } }, 404);
}

let counter = 0;

async function person() {
  counter += 1;
  const id = `${PREFIX}${Date.now()}-${counter}`;
  await prisma.user.create({
    data: {
      id,
      email: `${id}@example.test`,
      emailVerified: newDate(),
      userSettings: { create: { timeZone: "UTC" } },
    },
  });
  const workspace = await prisma.workspace.create({
    data: { name: "p", kind: "PERSONAL", personalOwnerId: id },
  });
  await prisma.workspaceMember.create({
    data: { workspaceId: workspace.id, userId: id, role: "OWNER" },
  });
  currentUser = id;
  return id;
}

const callback = (query = "code=c&state=s") =>
  callbackRoute.GET(
    new NextRequest(`http://localhost/api/calendar/outlook?${query}`, {
      headers: {
        cookie: `needt-calendar-oauth-state-outlook=${calendarOAuthStateCookieValue("s", currentUser)}`,
      },
    })
  );

const feedsOf = (userId: string) =>
  prisma.calendarFeed.findMany({
    where: { userId },
    orderBy: { name: "asc" },
  });

/** What the worker does with a queued feed. */
async function runSync(feedId: string) {
  const feed = await prisma.calendarFeed.findUniqueOrThrow({
    where: { id: feedId },
    include: { account: true },
  });
  await syncFeedByType({
    ...feed,
    userId: feed.userId!,
    url: feed.url!,
    account: feed.account!,
  });
}

async function connect() {
  const userId = await person();
  await callback();
  const feeds = await feedsOf(userId);
  for (const feed of feeds) await runSync(feed.id);
  return { userId, feeds, main: feeds.find((f) => f.url === "main=")! };
}

const live = (feedId: string) =>
  prisma.calendarEvent.findMany({
    where: { feedId, archivedAt: null },
    orderBy: { start: "asc" },
  });

const titles = async (feedId: string) =>
  (await live(feedId)).map((e) => e.title).sort();

const accounts = async () =>
  (
    await accountsRoute.GET(new NextRequest("http://localhost/api/accounts"))
  )!.json();

const expireAccessToken = (userId: string) =>
  prisma.connectedAccount.updateMany({
    where: { userId },
    data: { expiresAt: addDays(newDate(), -1) },
  });

describeIntegration("Outlook Calendar, connected to PostgreSQL", () => {
  const originalFetch = global.fetch;

  beforeAll(() => {
    process.env.NEXTAUTH_URL = "http://localhost";
    process.env.AZURE_AD_CLIENT_ID = "client";
    process.env.AZURE_AD_CLIENT_SECRET = "secret";
    global.fetch = fakeMicrosoft as typeof fetch;
  });
  beforeEach(() => {
    jest.clearAllMocks();
    graph.events = FIRST_EVENTS();
    graph.delta = "changed";
    graph.token = "ok";
    graph.asked = [];
  });
  afterAll(async () => {
    global.fetch = originalFetch;
    const mine = { userId: { startsWith: PREFIX } };
    await prisma.calendarFeed.deleteMany({ where: mine });
    await prisma.connectedAccount.deleteMany({ where: mine });
    await prisma.$disconnect();
  });

  it("makes a feed per calendar, subscribes, and queues the first import", async () => {
    const userId = await person();
    const response = await callback();

    expect(response?.headers.get("location")).toContain(
      "calendarSuccess=connected"
    );
    const feeds = await feedsOf(userId);
    expect(feeds.map((f) => [f.name, f.url, f.enabled])).toEqual([
      ["Calendar", "main=", true],
      ["Team", "team=", true],
    ]);
    // The request itself reads no events.
    expect(graph.asked.some((r) => r.url.includes("calendarView"))).toBe(false);
    expect(enqueueCalendarSync).toHaveBeenCalledTimes(2);
    expect(
      await prisma.calendarWebhook.count({ where: { feed: { userId } } })
    ).toBe(2);
    const subscribed = JSON.parse(
      graph.asked.find((r) => r.url.endsWith("/subscriptions"))!.body
    );
    expect(subscribed.lifecycleNotificationUrl).toBe(
      "http://localhost/api/webhooks/outlook"
    );

    // Signing in again adds nothing.
    await callback();
    expect(await feedsOf(userId)).toHaveLength(2);
  });

  it("imports busy time the way the scheduler reads it", async () => {
    const { userId, main } = await connect();

    expect(await titles(main.id)).toEqual(
      FIRST_EVENTS()
        .map((e) => e.id)
        .filter((id) => id !== "cancelled")
        .sort()
    );
    const rows = new Map((await live(main.id)).map((e) => [e.title, e]));
    expect(rows.get("busy")?.start).toEqual(at(2, "10:00"));
    expect(rows.get("holiday")).toMatchObject({
      allDay: true,
      // The same storage as a Google all-day event.
      start: createAllDayDate(dayString(5)),
      end: createAllDayDate(dayString(6)),
    });
    expect(rows.get("conference")?.end).toEqual(at(9, "11:00"));
    expect(rows.get("standup-2")).toMatchObject({
      isRecurring: true,
      recurringEventId: "standup",
      isMaster: false,
    });
    const free = [...rows.values()]
      .filter((e) => e.transparent || e.selfDeclined)
      .map((e) => e.title)
      .sort();
    expect(free).toEqual(["declined", "elsewhere", "free"]);
    expect(
      graph.asked.find((r) => r.url.includes("calendarView"))?.prefer
    ).toContain('outlook.timezone="UTC"');

    // busy, tentative and private on day 2; the three standups; all day; away.
    const busy = await ownerBusyTime(
      userId,
      at(1, "00:00"),
      at(12, "00:00"),
      "UTC"
    );
    expect(busy).toHaveLength(8);
  });

  it("follows moves, deletions and changed series, and an expired delta state", async () => {
    const { main } = await connect();

    // Nothing new: only the delta question is asked.
    graph.delta = "same";
    graph.asked = [];
    await runSync(main.id);
    expect(graph.asked.map((r) => new URL(r.url).pathname)).toEqual([
      "/v1.0/delta-state",
    ]);

    graph.delta = "changed";
    graph.events = FIRST_EVENTS()
      .filter((e) => e.id !== "standup-2" && e.id !== "private")
      .map((e) => (e.id === "busy" ? meeting("busy", 10) : e));
    await runSync(main.id);
    let rows = await live(main.id);
    expect(rows.map((e) => e.title)).not.toContain("standup-2");
    expect(rows.map((e) => e.title)).not.toContain("private");
    expect(rows.find((e) => e.title === "busy")?.start).toEqual(
      at(10, "10:00")
    );

    graph.delta = "gone";
    graph.events = [meeting("after-reset", 2)];
    await runSync(main.id);
    rows = await live(main.id);
    expect(rows.map((e) => e.title)).toEqual(["after-reset"]);
    const feed = await prisma.calendarFeed.findUniqueOrThrow({
      where: { id: main.id },
    });
    expect(feed.error).toBeNull();
    expect(feed.syncToken).toContain("delta-state");
  });

  it("queues a sync on a change notification, and renews on a lifecycle one", async () => {
    const { main } = await connect();
    const webhook = await prisma.calendarWebhook.findFirstOrThrow({
      where: { feedId: main.id },
    });
    jest.clearAllMocks();

    const response = await webhookRoute.POST(
      new NextRequest("http://localhost/api/webhooks/outlook", {
        method: "POST",
        body: JSON.stringify({
          value: [
            {
              subscriptionId: webhook.subscriptionId,
              clientState: webhook.clientState,
              lifecycleEvent: "subscriptionRemoved",
            },
          ],
        }),
      })
    );

    expect(response.status).toBe(202);
    expect(enqueueCalendarSync).toHaveBeenCalledWith(main.id);
    expect(enqueueWebhookRenew).toHaveBeenCalledWith({
      provider: "OUTLOOK",
      feedId: main.id,
    });
  });

  it("asks to reconnect on a revoked grant, not on an outage", async () => {
    const { userId, main } = await connect();
    await expireAccessToken(userId);

    graph.token = "outage";
    await expect(runSync(main.id)).rejects.toThrow(/unavailable/);

    graph.token = "revoked";
    await expect(runSync(main.id)).rejects.toThrow(/refresh tokens/);
  });

  it("repairs a signed-in account that got no calendars, without a new sign-in", async () => {
    const userId = await person();
    await prisma.connectedAccount.create({
      data: {
        userId,
        provider: "OUTLOOK",
        email: "old@outlook.com",
        accessToken: "old",
        refreshToken: "refresh",
        expiresAt: addDays(newDate(), -30),
        updatedAt: addDays(newDate(), -30),
      },
    });
    const mailbox = await prisma.connectedAccount.create({
      data: {
        userId,
        provider: "OUTLOOK",
        email: "mail@outlook.com",
        accessToken: "old",
        expiresAt: addDays(newDate(), -30),
        updatedAt: addDays(newDate(), -30),
        mailAccounts: {
          create: {
            userId,
            provider: "OUTLOOK",
            address: "mail@outlook.com",
          },
        },
      },
    });

    // Until it is repaired the card says so, and a mailbox is not a calendar.
    expect(await accounts()).toEqual([
      expect.objectContaining({
        email: "old@outlook.com",
        needsReconnect: true,
      }),
    ]);

    const { connectOutlookAccountsWithoutCalendars } = await import(
      "@/worker/outlook-repair"
    );
    await connectOutlookAccountsWithoutCalendars();

    expect((await feedsOf(userId)).map((f) => f.name)).toEqual([
      "Calendar",
      "Team",
    ]);
    expect(
      await prisma.calendarFeed.count({ where: { accountId: mailbox.id } })
    ).toBe(0);
  });

  it("stops the subscriptions when the account is disconnected", async () => {
    await connect();
    const [account] = await accounts();
    graph.asked = [];

    await accountsRoute.DELETE(
      new NextRequest("http://localhost/api/accounts", {
        method: "DELETE",
        body: JSON.stringify({ accountId: account.id }),
      })
    );

    expect(graph.asked.filter((r) => r.method === "DELETE")).toHaveLength(2);
  });

  it("says when an administrator has to approve, and does not force consent", async () => {
    await person();
    const refused = await callback(
      "state=s&error=access_denied&error_description=AADSTS90094%3A+admin"
    );
    expect(refused?.headers.get("location")).toContain(
      "calendarError=admin_approval"
    );

    const started = await authRoute.GET(
      new NextRequest("http://localhost/api/calendar/outlook/auth")
    );
    const url = new URL(started!.headers.get("location")!);
    expect(url.searchParams.get("prompt")).toBe("select_account");
    expect(url.searchParams.get("scope")).toContain("offline_access");
  });
});
