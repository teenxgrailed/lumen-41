import { getGoogleCalendarClient } from "@/lib/google-calendar";
import { syncGoogleCalendar } from "@/lib/google-sync";
import { prisma } from "@/lib/prisma";

jest.mock("@/lib/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock("@/lib/google-calendar", () => ({
  getGoogleCalendarClient: jest.fn(),
}));
jest.mock("@/lib/prisma", () => ({ prisma: {} }));

type Row = {
  id: string;
  externalEventId: string;
  title: string;
  start: Date;
  end: Date;
  archivedAt: Date | null;
  syncStatus: string | null;
};
type Item = { id: string; at: string; status?: string; changed?: boolean };

const HOUR = 3_600_000;
const feedRow = {
  id: "feed-1",
  url: "me@example.com",
  accountId: "acct-1",
  userId: "user-1",
  syncToken: null as string | null,
};
let rows: Row[] = [];
/** What Google holds. */
let google: Item[] = [];
/** The window Google ties to each token it gave out. */
let tokens: Record<string, { min: number; max: number }> = {};
let requests: Record<string, unknown>[] = [];

const inside = (item: Item, w: { min: number; max: number }) => {
  const start = Date.parse(item.at);
  return start + HOUR > w.min && start < w.max;
};

/* eslint-disable @typescript-eslint/no-explicit-any */
function matches(row: any, where: any): boolean {
  return Object.entries(where).every(([key, want]: [string, any]) => {
    if (key === "feedId") return true;
    if (want === null || typeof want !== "object") return row[key] === want;
    if ("notIn" in want) return !want.notIn.includes(row[key]);
    if ("in" in want) return want.in.includes(row[key]);
    if ("not" in want) return row[key] !== want.not;
    if ("gt" in want) return row[key] > want.gt;
    if ("lt" in want) return row[key] < want.lt;
    throw new Error(`unknown filter ${key}`);
  });
}

beforeEach(() => {
  rows = [];
  google = [];
  tokens = {};
  requests = [];
  feedRow.syncToken = null;
  const calendarEvent = {
    updateMany: async ({ where, data }: any) =>
      rows
        .filter((r) => matches(r, where))
        .forEach((r) => Object.assign(r, data)),
    findMany: async ({ where }: any) =>
      rows.filter((r) => matches(r, where)).map((r) => ({ ...r })),
    findFirst: async ({ where }: any) =>
      rows.find((r) => matches(r, where)) ?? null,
    update: async ({ where, data }: any) =>
      Object.assign(rows.find((r) => r.id === where.id)!, data),
    create: async ({ data }: any) =>
      rows.push({
        id: `row-${rows.length}`,
        archivedAt: null,
        syncStatus: null,
        ...data,
      }),
  };
  Object.assign(prisma, {
    $transaction: async (run: any) => run({ calendarEvent }),
    calendarFeed: {
      update: async ({ data }: any) => {
        if ("syncToken" in data) feedRow.syncToken = data.syncToken;
        return { syncFailureCount: 1 };
      },
    },
  });
  (getGoogleCalendarClient as jest.Mock).mockResolvedValue({
    events: {
      get: jest.fn(),
      list: async (params: any) => {
        requests.push(params);
        let window = {
          min: Date.parse(params.timeMin),
          max: Date.parse(params.timeMax),
        };
        if (params.syncToken) {
          if (!tokens[params.syncToken]) throw { code: 410 };
          window = tokens[params.syncToken];
        }
        const token = `tok${Object.keys(tokens).length + 1}`;
        tokens[token] = window;
        return {
          data: {
            nextSyncToken: token,
            items: google
              .filter((i) => inside(i, window))
              .filter((i) =>
                params.syncToken ? i.changed : i.status !== "cancelled"
              )
              .map((i) => ({
                id: i.id,
                status: i.status ?? "confirmed",
                summary: i.id,
                start: { dateTime: i.at },
                end: {
                  dateTime: new Date(Date.parse(i.at) + HOUR).toISOString(),
                },
              })),
          },
        };
      },
    },
  });
  jest.useFakeTimers();
});
afterEach(() => jest.useRealTimers());

const syncAt = async (at: string, options?: { forceFullSync?: boolean }) => {
  jest.setSystemTime(new Date(at));
  await syncGoogleCalendar({ ...feedRow }, options);
};
const shown = () =>
  rows
    .filter((r) => !r.archivedAt)
    .map((r) => r.title)
    .sort();
const stored = (id: string, at: string, over: Partial<Row> = {}): Row => ({
  id: `row-${id}`,
  externalEventId: id,
  title: id,
  start: new Date(at),
  end: new Date(Date.parse(at) + HOUR),
  archivedAt: null,
  syncStatus: null,
  ...over,
});

const MOMENTS = [
  "2026-12-31T10:30:00Z", // already 1 January in Auckland
  "2026-12-31T23:59:59Z",
  "2027-01-01T00:00:00Z",
  "2027-01-01T08:30:00Z", // 1 January in Los Angeles too
];

describe(`Google sync when the year changes (${process.env.TZ ?? "local"})`, () => {
  it.each(MOMENTS)("shows both years at %s", async (at) => {
    google = [
      { id: "december", at: "2026-12-15T10:00:00Z" },
      { id: "january", at: "2027-01-05T10:00:00Z" },
    ];
    await syncAt(at);
    expect(shown()).toEqual(["december", "january"]);
  });

  it("never hides an event it did not ask Google about", async () => {
    rows = [
      stored("long-ago", "2024-05-01T10:00:00Z"),
      stored("far-ahead", "2029-05-01T10:00:00Z"),
    ];
    await syncAt("2027-01-01T00:00:00Z");
    expect(shown()).toEqual(["far-ahead", "long-ago"]);
  });

  it("asks for everything again once for a token of the old window", async () => {
    tokens = {
      old: { min: Date.parse("2026-01-01"), max: Date.parse("2027-01-01") },
    };
    feedRow.syncToken = "old";
    google = [{ id: "january", at: "2027-01-05T10:00:00Z", changed: true }];
    await syncAt("2027-01-01T00:10:00Z");
    expect(shown()).toEqual(["january"]);
    expect(requests[0].syncToken).toBeUndefined();

    await syncAt("2027-01-01T00:20:00Z");
    expect(requests[1].syncToken).toBe("tok2");
    // A new month moves the window on.
    await syncAt("2027-02-01T00:20:00Z");
    expect(requests[2].timeMax).toBe("2028-02-02T00:20:00.000Z");
  });

  it("brings back what the old window hid, and only that", async () => {
    rows = [
      stored("next-year", "2027-01-05T10:00:00Z", {
        archivedAt: new Date("2026-12-20T10:00:00Z"),
      }),
      stored("last-year", "2026-12-15T10:00:00Z", {
        archivedAt: new Date("2027-01-01T12:30:00Z"),
      }),
      stored("deleted-by-me", "2026-12-16T10:00:00Z", {
        archivedAt: new Date("2026-12-10T10:00:00Z"),
      }),
    ];
    google = rows.map((r) => ({ id: r.title, at: r.start.toISOString() }));
    await syncAt("2027-01-01T13:00:00Z");
    expect(shown()).toEqual(["last-year", "next-year"]);
  });

  it("leaves an event of another year deleted when the person deletes it later", async () => {
    rows = [
      stored("deleted-by-me", "2026-12-20T10:00:00Z", {
        archivedAt: new Date("2027-03-10T10:00:00Z"),
      }),
    ];
    google = [{ id: "deleted-by-me", at: "2026-12-20T10:00:00Z" }];
    await syncAt("2027-04-01T10:00:00Z");
    expect(shown()).toEqual([]);
  });

  it("hides what Google deleted, and shows it again when it returns", async () => {
    google = [{ id: "lunch", at: "2027-01-05T10:00:00Z" }];
    await syncAt("2027-01-01T00:10:00Z");
    google = [];
    await syncAt("2027-01-01T00:20:00Z", { forceFullSync: true });
    expect(shown()).toEqual([]);
    google = [{ id: "lunch", at: "2027-01-05T10:00:00Z" }];
    await syncAt("2027-01-01T00:30:00Z", { forceFullSync: true });
    expect(shown()).toEqual(["lunch"]);

    google[0] = { ...google[0], status: "cancelled", changed: true };
    await syncAt("2027-01-01T00:40:00Z");
    expect(requests[requests.length - 1].syncToken).toBeDefined();
    expect(shown()).toEqual([]);
  });

  it("stores an event Google listed twice once, as listed last", async () => {
    google = [
      { id: "lunch", at: "2027-01-05T10:00:00Z" },
      { id: "lunch", at: "2027-01-06T12:00:00Z" },
    ];
    await syncAt("2027-01-01T00:10:00Z");
    expect(rows.map((r) => r.start.toISOString())).toEqual([
      "2027-01-06T12:00:00.000Z",
    ]);
  });

  it("reads everything again when Google drops the token", async () => {
    google = [{ id: "december", at: "2026-12-15T10:00:00Z" }];
    await syncAt("2027-01-01T00:10:00Z");
    tokens = {};
    await syncAt("2027-01-01T00:20:00Z");
    expect(requests).toHaveLength(3);
    expect(shown()).toEqual(["december"]);
  });
});
