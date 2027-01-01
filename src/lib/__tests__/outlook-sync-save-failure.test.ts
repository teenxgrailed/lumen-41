import { persistGoogleCalendarEvents } from "@/lib/calendar-db";
import { currentSyncToken, packSyncToken } from "@/lib/calendar-sync-window";
import { syncOutlookCalendar } from "@/lib/outlook-sync";

jest.mock("@/lib/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock("@/lib/calendar-db", () => ({
  persistGoogleCalendarEvents: jest.fn(),
}));
jest.mock("@/lib/prisma", () => ({
  prisma: { calendarEvent: { updateMany: jest.fn() } },
}));

const DELTA = "https://graph.microsoft.com/v1.0/delta?$deltatoken=";

/** A Graph client with one event and one change to report. */
function graph() {
  const asked: string[] = [];
  const api = (path: string) => {
    asked.push(path);
    const request = {
      header: () => request,
      get: async () =>
        path.includes("delta")
          ? { value: [{ id: "e1" }], "@odata.deltaLink": `${DELTA}new` }
          : {
              value: [
                {
                  id: "e1",
                  start: { dateTime: "2027-01-05T09:00:00", timeZone: "UTC" },
                  end: { dateTime: "2027-01-05T09:30:00", timeZone: "UTC" },
                },
              ],
            },
    };
    return request;
  };
  return { asked, client: { api } as never };
}

const feed = { id: "f", url: "cal" };
const save = jest.mocked(persistGoogleCalendarEvents);

describe("Outlook sync", () => {
  beforeEach(() => jest.clearAllMocks());

  it("fails when the events cannot be saved, so no new token is stored", async () => {
    save.mockRejectedValueOnce(new Error("db timeout"));
    await expect(
      syncOutlookCalendar(graph().client, feed, packSyncToken(`${DELTA}old`))
    ).rejects.toThrow("db timeout");
  });

  it("asks the stored delta link whole and returns the next one", async () => {
    const { asked, client } = graph();
    const result = await syncOutlookCalendar(
      client,
      feed,
      packSyncToken(`${DELTA}old`)
    );
    expect(asked[0]).toBe(`${DELTA}old`);
    expect(currentSyncToken(result.nextSyncToken)).toBe(`${DELTA}new`);
  });

  it("starts over from a token the earlier importer stored", async () => {
    const { asked, client } = graph();
    await syncOutlookCalendar(client, feed, packSyncToken("opaque"));
    expect(asked[0]).toContain("/me/calendars/cal/calendarView/delta?start");
  });
});
