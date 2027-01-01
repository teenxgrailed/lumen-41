/**
 * "This event" changes the tapped occurrence; "all events" moves the series by
 * the difference, so earlier occurrences stay where they were.
 */
import { calendar_v3 } from "googleapis";

import { updateGoogleEvent } from "@/lib/google-calendar";
import { updateOutlookEvent } from "@/lib/outlook-calendar";
import { EventChangeRefusal, shiftSeries } from "@/lib/series-shift";

const graph: Record<string, unknown> = {};
const patched: Array<{ path: string; body: Record<string, unknown> }> = [];
jest.mock("@microsoft/microsoft-graph-client", () => ({
  Client: {
    init: () => ({
      api: (path: string) => {
        const request = {
          header: () => request,
          get: async () => graph[path.split("/").pop()!],
          patch: async (body: Record<string, unknown>) => {
            patched.push({ path, body });
            return body;
          },
        };
        return request;
      },
    }),
  },
}));
jest.mock("@/lib/token-manager", () => ({
  TokenManager: {
    getInstance: () => ({
      getTokens: async () => ({
        accessToken: "t",
        expiresAt: new Date(Date.now() + 3_600_000),
      }),
    }),
  },
}));
jest.mock("@/lib/prisma", () => ({ prisma: {} }));

const zone = "Europe/Zurich";
const at = (dateTime: string) => ({ dateTime, timeZone: zone });
// Weekly from 4 Jan 13:00; the third one (18 Jan) is tapped.
const master: calendar_v3.Schema$Event = {
  id: "series",
  start: at("2027-01-04T13:00:00+01:00"),
  end: at("2027-01-04T14:00:00+01:00"),
  recurrence: ["RRULE:FREQ=WEEKLY"],
};
const third: calendar_v3.Schema$Event = {
  id: "series_3",
  recurringEventId: "series",
  start: at("2027-01-18T13:00:00+01:00"),
  end: at("2027-01-18T14:00:00+01:00"),
};

function google(events: calendar_v3.Schema$Event[] = [master, third]) {
  const patch = jest.fn().mockResolvedValue({ data: {} });
  const calendar = {
    events: {
      get: jest.fn(async ({ eventId }) => ({
        data: events.find((e) => e.id === eventId),
      })),
      patch,
      instances: jest.fn(),
    },
  } as unknown as calendar_v3.Calendar;
  const update = (
    id: string,
    change: Parameters<typeof updateGoogleEvent>[4]
  ) => updateGoogleEvent("a", "u", "cal", id, change, async () => calendar);
  return { patch, update, calendar };
}

describe("Google", () => {
  it("'this event' patches the tapped occurrence, not the next one", async () => {
    const { patch, update, calendar } = google();
    await update("series_3", { title: "Only this", mode: "single" });
    expect(patch).toHaveBeenCalledWith(
      expect.objectContaining({ eventId: "series_3" })
    );
    expect(calendar.events.instances).not.toHaveBeenCalled();
  });

  it("'all events' moves the first occurrence by the difference", async () => {
    const { patch, update } = google();
    await update("series_3", {
      mode: "series",
      start: new Date("2027-01-18T14:00:00Z"),
      end: new Date("2027-01-18T15:30:00Z"),
    });
    const { eventId, requestBody } = patch.mock.calls[0][0];
    expect(eventId).toBe("series");
    expect(requestBody.start).toEqual(at("2027-01-04T14:00:00.000Z"));
    expect(requestBody.end).toEqual(at("2027-01-04T15:30:00.000Z"));
  });

  it("'all events' with a new title leaves the times alone", async () => {
    const { patch, update } = google();
    await update("series_3", { title: "Renamed", mode: "series" });
    expect(patch.mock.calls[0][0].requestBody.start).toBeUndefined();
  });

  const skipped = {
    ...master,
    recurrence: [
      "RRULE:FREQ=WEEKLY;UNTIL=20270329T110000Z",
      "EXDATE;TZID=Europe/Zurich:20270125T130000,20270201T130000",
      "EXDATE:20270405T110000Z",
      "RDATE;VALUE=DATE:20270210",
    ],
  };

  it("moves skipped and added dates with the series", async () => {
    const { patch, update } = google([skipped, third]);
    await update("series_3", {
      mode: "series",
      start: new Date("2027-01-18T14:00:00Z"),
      end: new Date("2027-01-18T15:00:00Z"),
    });
    expect(patch.mock.calls[0][0].requestBody.recurrence).toEqual([
      // 13:00 in Zurich is 12:00Z in winter and 11:00Z in summer.
      "RRULE:FREQ=WEEKLY;UNTIL=20270329T130000Z",
      "EXDATE;TZID=Europe/Zurich:20270125T150000,20270201T150000",
      "EXDATE:20270405T130000Z",
      "RDATE;VALUE=DATE:20270210",
    ]);
  });

  it("keeps skipped dates when the rule changes", async () => {
    const { patch, update } = google([skipped, third]);
    await update("series_3", {
      mode: "series",
      recurrenceRule: "FREQ=WEEKLY;INTERVAL=2",
    });
    const { recurrence } = patch.mock.calls[0][0].requestBody;
    expect(recurrence[0]).toBe("RRULE:FREQ=WEEKLY;INTERVAL=2");
    expect(recurrence.slice(1)).toEqual(skipped.recurrence.slice(1));
  });

  it("refuses to carry a weekday rule to another day", async () => {
    const { patch, update } = google([
      { ...master, recurrence: ["RRULE:FREQ=WEEKLY;BYDAY=MO"] },
      third,
    ]);
    await expect(
      update("series_3", {
        mode: "series",
        start: new Date("2027-01-19T12:00:00Z"),
        end: new Date("2027-01-19T13:00:00Z"),
      })
    ).rejects.toThrow(EventChangeRefusal);
    expect(patch).not.toHaveBeenCalled();
  });

  it("'this event' on the series itself is refused", async () => {
    const { update } = google();
    await expect(
      update("series", { title: "x", mode: "single" })
    ).rejects.toThrow(EventChangeRefusal);
  });
});

describe("Outlook", () => {
  const wall = (dateTime: string, timeZone = "UTC") => ({
    dateTime: `${dateTime}.0000000`,
    timeZone,
  });
  beforeEach(() => {
    patched.length = 0;
    graph.occ = {
      seriesMasterId: "head",
      type: "occurrence",
      start: wall("2027-01-18T12:00:00"),
      end: wall("2027-01-18T13:00:00"),
    };
    // The head answers in the series' zone when asked for it.
    graph.head = {
      originalStartTimeZone: zone,
      start: wall("2027-01-04T13:00:00", zone),
      end: wall("2027-01-04T14:00:00", zone),
    };
  });
  const change = (put: Parameters<typeof updateOutlookEvent>[4]) =>
    updateOutlookEvent("a", "u", "cal", "occ", put);

  it("moves the series by the difference and keeps its first date", async () => {
    await change({
      mode: "series",
      start: new Date("2027-01-18T14:00:00Z"),
      end: new Date("2027-01-18T15:00:00Z"),
    });
    expect(patched[0].path).toContain("/events/head");
    expect(patched[0].body.start).toEqual({
      dateTime: "2027-01-04T15:00:00",
      timeZone: zone,
    });
  });

  it("sends no time when only the title changes", async () => {
    await change({ mode: "series", title: "Renamed" });
    expect(patched[0].body.start).toBeUndefined();
  });

  it("'this event' patches the tapped occurrence", async () => {
    await change({ mode: "single", title: "Only this" });
    expect(patched[0].path).toContain("/events/occ");
  });
});

it("does nothing when the time did not change", () => {
  const span = { start: new Date(0), end: new Date(3_600_000) };
  expect(shiftSeries(span, span, {}, true)).toBeNull();
});
