import {
  extractOutlookDeltaToken,
  getOutlookSyncWindow,
  syncOutlookCalendar,
} from "@/lib/outlook-sync";
import { prisma } from "@/lib/prisma";

jest.mock("@/lib/logger", () => ({
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    calendarEvent: {
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
  },
}));

const lunch = {
  id: "lunch",
  subject: "Lunch",
  start: { dateTime: "2027-01-05T09:00:00", timeZone: "UTC" },
  end: { dateTime: "2027-01-05T09:30:00", timeZone: "UTC" },
};

/** A Graph client that answers with these events and remembers what was asked. */
function graph(value: object[]) {
  const asked: string[] = [];
  const request = {
    header: () => request,
    get: async () => ({
      value,
      "@odata.deltaLink": "https://graph/delta?$deltatoken=next",
    }),
  };
  const api = (path: string) => {
    asked.push(path);
    return request;
  };
  return { asked, client: { api } as never };
}

describe("Outlook sync window", () => {
  it("is derived at call time instead of being frozen at module import", () => {
    const first = getOutlookSyncWindow(new Date(2025, 6, 1));
    const later = getOutlookSyncWindow(new Date(2027, 6, 1));

    expect(first.timeMin.getFullYear()).toBe(2024);
    expect(first.timeMax.getFullYear()).toBe(2026);
    expect(later.timeMin.getFullYear()).toBe(2026);
    expect(later.timeMax.getFullYear()).toBe(2028);
  });

  it("extracts an opaque encoded delta token without trailing parameters", () => {
    expect(
      extractOutlookDeltaToken(
        "https://graph.microsoft.com/v1.0/me/calendarView/delta?%24deltatoken=opaque%2Bvalue%3D&other=1"
      )
    ).toBe("opaque+value=");
  });

  it("returns undefined for a response without a delta token", () => {
    expect(
      extractOutlookDeltaToken(
        "https://graph.microsoft.com/v1.0/me/calendarView/delta?$skiptoken=next"
      )
    ).toBeUndefined();
  });
});

describe("Outlook sync as months go by", () => {
  const feed = { id: "f", url: "cal" };
  const events = jest.mocked(prisma.calendarEvent);

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: new Date("2027-01-02T12:00:00Z") });
    events.findFirst.mockResolvedValue(null);
  });
  afterEach(() => jest.useRealTimers());

  it("asks for the whole window again once a month, and for a token without a month", async () => {
    const first = graph([lunch]);
    const { nextSyncToken } = await syncOutlookCalendar(
      first.client,
      feed,
      "token-of-2026"
    );
    expect(first.asked[0]).toContain("endDateTime=2028-12-3");
    expect(first.asked[0]).not.toContain("deltatoken");

    const second = graph([]);
    await syncOutlookCalendar(second.client, feed, nextSyncToken);
    expect(second.asked[0]).toContain("$deltatoken=next");

    jest.setSystemTime(new Date("2027-02-02T12:00:00Z"));
    const third = graph([lunch]);
    await syncOutlookCalendar(third.client, feed, nextSyncToken);
    expect(third.asked[0]).not.toContain("deltatoken");
  });

  it("a full sync hides only what lies inside the window, and marks it", async () => {
    await syncOutlookCalendar(graph([lunch]).client, feed, null);
    const { where, data } = events.updateMany.mock.calls[0][0];
    expect(where?.OR).toEqual([
      { isMaster: true },
      { end: { gt: expect.any(Date) }, start: { lt: expect.any(Date) } },
    ]);
    expect(data).toMatchObject({ syncStatus: "REMOVED_UPSTREAM" });
  });

  it("brings back what the sync hid, not what the person deleted", async () => {
    const archivedAt = new Date("2026-12-20T10:00:00Z");
    events.findFirst.mockResolvedValue({
      id: "row",
      archivedAt,
      syncStatus: "REMOVED_UPSTREAM",
    } as never);
    await syncOutlookCalendar(graph([lunch]).client, feed, null);
    expect(events.update.mock.calls[0][0].data).toMatchObject({
      archivedAt: null,
      syncStatus: "SYNCED",
    });

    events.update.mockClear();
    events.findFirst.mockResolvedValue({
      id: "row",
      archivedAt,
      syncStatus: "SYNCED",
    } as never);
    await syncOutlookCalendar(graph([lunch]).client, feed, null);
    expect(events.update).not.toHaveBeenCalled();
  });
});
