/**
 * Editing an event keeps everything the person did not change. The objects
 * below are written after what iCloud and Fastmail send (made up names).
 */
import ICAL from "ical.js";

import {
  IcsRefusal,
  excludeOccurrence,
  patchEvent,
} from "@/lib/caldav-ics-patch";

const crlf = (lines: string[]) => lines.join("\r\n") + "\r\n";

const ICLOUD = crlf([
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "CALSCALE:GREGORIAN",
  "PRODID:-//Apple Inc.//macOS 15.0//EN",
  "BEGIN:VTIMEZONE",
  "TZID:Europe/Zurich",
  "BEGIN:DAYLIGHT",
  "TZOFFSETFROM:+0100",
  "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU",
  "DTSTART:19810329T020000",
  "TZNAME:CEST",
  "TZOFFSETTO:+0200",
  "END:DAYLIGHT",
  "BEGIN:STANDARD",
  "TZOFFSETFROM:+0200",
  "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU",
  "DTSTART:19961027T030000",
  "TZNAME:CET",
  "TZOFFSETTO:+0100",
  "END:STANDARD",
  "END:VTIMEZONE",
  "BEGIN:VEVENT",
  "CREATED:20261201T101500Z",
  "UID:6F1A2B3C-1111-4444-8888-ABCDEF012345",
  "DTEND;TZID=Europe/Zurich:20270105T110000",
  'ATTENDEE;CN="Sample Guest";CUTYPE=INDIVIDUAL;PARTSTAT=ACCEPTED;ROLE=REQ-PAR',
  " TICIPANT:mailto:guest@example.test",
  "ATTENDEE;CN=Sample Owner;PARTSTAT=ACCEPTED;ROLE=CHAIR:mailto:owner@example.",
  " test",
  "ORGANIZER;CN=Sample Owner:mailto:owner@example.test",
  "SUMMARY:Fitting",
  "LOCATION:Studio",
  "X-APPLE-STRUCTURED-LOCATION;VALUE=URI;X-APPLE-RADIUS=70;X-TITLE=Studio:geo:",
  " 47.000000,8.000000",
  "DTSTART;TZID=Europe/Zurich:20270105T100000",
  "DTSTAMP:20261201T101500Z",
  "LAST-MODIFIED:20261201T101500Z",
  "SEQUENCE:2",
  "X-APPLE-TRAVEL-ADVISORY-BEHAVIOR:AUTOMATIC",
  "BEGIN:VALARM",
  "UID:ALARM-1",
  "X-WR-ALARMUID:ALARM-1",
  "TRIGGER:-PT15M",
  "ACTION:DISPLAY",
  "DESCRIPTION:Reminder",
  "END:VALARM",
  "END:VEVENT",
  "END:VCALENDAR",
]);

const FASTMAIL = crlf([
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "PRODID:-//CyrusIMAP.org/Cyrus 3.9//EN",
  "BEGIN:VTIMEZONE",
  "TZID:Europe/Zurich",
  "END:VTIMEZONE",
  "BEGIN:VEVENT",
  "UID:series-1@example.test",
  "SEQUENCE:0",
  "DTSTAMP:20261201T101500Z",
  "DTSTART;TZID=Europe/Zurich:20270104T130000",
  "DURATION:PT1H",
  "RRULE:FREQ=WEEKLY;COUNT=10",
  "EXDATE;TZID=Europe/Zurich:20270118T130000",
  "SUMMARY:Team weekly",
  'DESCRIPTION;ALTREP="data:text/html,old":Agenda\\, notes',
  "ORGANIZER:mailto:owner@example.test",
  "ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:guest@example.test",
  "X-JMAP-ID:abc",
  "BEGIN:VALARM",
  "TRIGGER:-PT5M",
  "ACTION:DISPLAY",
  "DESCRIPTION:Team weekly",
  "END:VALARM",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:series-1@example.test",
  "RECURRENCE-ID;TZID=Europe/Zurich:20270125T130000",
  "DTSTART;TZID=Europe/Zurich:20270125T150000",
  "DTEND;TZID=Europe/Zurich:20270125T160000",
  "SUMMARY:Team weekly (late)",
  "END:VEVENT",
  "END:VCALENDAR",
]);

const now = new Date("2027-01-01T12:00:00Z");
const stamps = ["DTSTAMP:20270101T120000Z", "LAST-MODIFIED:20270101T120000Z"];

/** Lines gone and lines new, as multisets. */
function diff(before: string, after: string) {
  const count = (text: string) => {
    const map = new Map<string, number>();
    for (const l of text.split("\r\n")) map.set(l, (map.get(l) ?? 0) + 1);
    return map;
  };
  const [a, b] = [count(before), count(after)];
  const only = (x: Map<string, number>, y: Map<string, number>) =>
    [...x]
      .flatMap(([l, n]) => Array(Math.max(0, n - (y.get(l) ?? 0))).fill(l))
      .sort();
  return { removed: only(a, b), added: only(b, a) };
}

const events = (ics: string) =>
  new ICAL.Component(ICAL.parse(ics)).getAllSubcomponents("vevent");

describe("changing an event in place", () => {
  it("rewrites the title line and the bookkeeping, nothing else", () => {
    const next = patchEvent(ICLOUD, { title: "Fitting, moved; ok" }, { now })!;
    expect(diff(ICLOUD, next)).toEqual({
      removed: [
        "DTSTAMP:20261201T101500Z",
        "LAST-MODIFIED:20261201T101500Z",
        "SEQUENCE:2",
        "SUMMARY:Fitting",
      ],
      added: [...stamps, "SEQUENCE:3", "SUMMARY:Fitting\\, moved\\; ok"].sort(),
    });
    expect(() => events(next)).not.toThrow();
  });

  it("moves the time in the object's own zone", () => {
    const next = patchEvent(
      ICLOUD,
      {
        start: new Date("2027-01-05T13:00:00Z"),
        end: new Date("2027-01-05T14:30:00Z"),
      },
      { now }
    )!;
    expect(diff(ICLOUD, next).added).toEqual(
      [
        ...stamps,
        "SEQUENCE:3",
        "DTSTART;TZID=Europe/Zurich:20270105T140000",
        "DTEND;TZID=Europe/Zurich:20270105T153000",
      ].sort()
    );
  });

  it("writes nothing when the object already says it", () => {
    expect(
      patchEvent(
        ICLOUD,
        {
          title: "Fitting",
          location: "Studio",
          start: new Date("2027-01-05T09:00:00Z"),
          end: new Date("2027-01-05T10:00:00Z"),
        },
        { now }
      )
    ).toBeNull();
  });

  it("removes an emptied place and adds a description before the alarm", () => {
    const next = patchEvent(
      ICLOUD,
      { location: "", description: "é".repeat(80) },
      { now }
    )!;
    expect(next).not.toContain("\r\nLOCATION:");
    const [event] = events(next);
    expect(event.getFirstPropertyValue("description")).toBe("é".repeat(80));
    expect(
      event.getFirstSubcomponent("valarm")!.getFirstPropertyValue("description")
    ).toBe("Reminder");
    for (const line of next.split("\r\n"))
      expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
  });

  it("changes one occurrence as a copy that keeps guests and alarm", () => {
    const next = patchEvent(
      FASTMAIL,
      { title: "Only this one" },
      { now, occurrence: new Date("2027-01-11T12:00:00Z") }
    )!;
    expect(diff(FASTMAIL, next).removed).toEqual([]);
    const made = events(next).find(
      (e) => e.getFirstPropertyValue("summary") === "Only this one"
    )!;
    expect(String(made.getFirstPropertyValue("recurrence-id"))).toContain(
      "2027-01-11T13:00"
    );
    expect(made.hasProperty("rrule")).toBe(false);
    expect(made.getAllProperties("attendee")).toHaveLength(1);
    expect(made.getAllSubcomponents("valarm")).toHaveLength(1);
    expect(events(next)).toHaveLength(3);
  });

  it("changes an occurrence that already has its own copy", () => {
    const next = patchEvent(
      FASTMAIL,
      { title: "Later still" },
      { now, occurrence: new Date("2027-01-25T12:00:00Z") }
    )!;
    expect(diff(FASTMAIL, next).removed).toEqual([
      "SUMMARY:Team weekly (late)",
    ]);
    expect(events(next)).toHaveLength(2);
  });

  it("shifts a series by the difference, from any of its occurrences", () => {
    // The third occurrence, 11 Jan 13:00 local, moved to 14:00.
    const next = patchEvent(
      FASTMAIL,
      {
        start: new Date("2027-01-11T13:00:00Z"),
        end: new Date("2027-01-11T14:00:00Z"),
      },
      { now, editedFrom: new Date("2027-01-11T12:00:00Z") }
    )!;
    // The first one stays on 4 Jan, so the past is still there.
    expect(next).toContain("DTSTART;TZID=Europe/Zurich:20270104T140000");
    expect(next).toContain("DTEND;TZID=Europe/Zurich:20270104T150000");
    expect(next).not.toContain("DURATION");
    expect(next).toContain("EXDATE;TZID=Europe/Zurich:20270118T140000");
    expect(next).toContain("RECURRENCE-ID;TZID=Europe/Zurich:20270125T140000");
    // The moved copy keeps its own time.
    expect(next).toContain("DTSTART;TZID=Europe/Zurich:20270125T150000");
  });

  it("refuses to carry a weekday rule to another day", () => {
    const rule = FASTMAIL.replace("COUNT=10", "BYDAY=MO");
    expect(() =>
      patchEvent(
        rule,
        { start: new Date("2027-01-12T12:00:00Z") },
        { now, editedFrom: new Date("2027-01-11T12:00:00Z") }
      )
    ).toThrow(IcsRefusal);
  });

  it("takes one occurrence out and leaves the rest as written", () => {
    const next = excludeOccurrence(FASTMAIL, new Date("2027-01-25T12:00:00Z"), {
      now,
    });
    const changed = diff(FASTMAIL, next);
    expect(changed.added).toContain(
      "EXDATE;TZID=Europe/Zurich:20270125T130000"
    );
    expect(events(next)).toHaveLength(1);
    expect(next).toContain("ATTENDEE;PARTSTAT=NEEDS-ACTION");
  });
});

describe("a zone only the server knows", () => {
  const custom = FASTMAIL.replace(/Europe\/Zurich/g, "Custom Zone");

  it("still takes a new title, and refuses a new time", () => {
    const next = patchEvent(custom, { title: "Renamed" }, { now })!;
    expect(next).toContain("DTSTART;TZID=Custom Zone:20270104T130000");
    expect(() =>
      patchEvent(
        custom,
        { start: new Date("2027-01-04T15:00:00Z") },
        { now, editedFrom: new Date("2027-01-04T12:00:00Z") }
      )
    ).toThrow(IcsRefusal);
  });
});

it("moves added dates and the rule's end with a series", () => {
  const dated = FASTMAIL.replace(
    "RRULE:FREQ=WEEKLY;COUNT=10",
    "RRULE:FREQ=WEEKLY;UNTIL=20270329T110000Z\r\nRDATE;TZID=Europe/Zurich:20270210T130000\r\nRDATE:20270405T110000Z"
  );
  const next = patchEvent(
    dated,
    {
      start: new Date("2027-01-11T13:00:00Z"),
      end: new Date("2027-01-11T14:00:00Z"),
    },
    { now, editedFrom: new Date("2027-01-11T12:00:00Z") }
  )!;
  expect(next).toContain("RRULE:FREQ=WEEKLY;UNTIL=20270329T120000Z");
  expect(next).toContain("RDATE;TZID=Europe/Zurich:20270210T140000");
  expect(next).toContain("RDATE:20270405T120000Z");
});
