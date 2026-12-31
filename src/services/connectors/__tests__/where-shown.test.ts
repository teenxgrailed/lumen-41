import { UPCOMING_DAYS } from "@/components/needt3/work/model";

import { UPCOMING_REACH_DAYS, whereShown } from "../where-shown";

const NOW = new Date("2027-01-01T20:30:00Z"); // 21:30 in Zurich
const at = (scheduledStart: string | null, dueDate: string | null = null) =>
  whereShown(
    {
      dueDate: dueDate ? new Date(dueDate) : null,
      scheduledStart: scheduledStart ? new Date(scheduledStart) : null,
    },
    "Europe/Zurich",
    NOW
  );

describe("where the person finds a task", () => {
  it("reaches as far as the Tasks screen's Upcoming", () => {
    expect(UPCOMING_REACH_DAYS).toBe(UPCOMING_DAYS);
  });

  it.each([
    ["no date and no time", null, null, "Tasks → Inbox: it has no day yet."],
    [
      "placed tomorrow by the scheduler",
      "2027-01-02T08:00:00Z",
      null,
      "Tasks → Upcoming, 2027-01-02 at 09:00. Not in Today.",
    ],
    [
      "placed today",
      "2027-01-01T21:00:00Z",
      null,
      "Home and Tasks → Today at 22:00.",
    ],
    [
      "due today without a time",
      null,
      "2027-01-01T00:00:00Z",
      "Home and Tasks → Today.",
    ],
    [
      "due on the last day of Upcoming",
      null,
      "2027-01-07T00:00:00Z",
      "Tasks → Upcoming, 2027-01-07. Not in Today.",
    ],
    [
      "due after that",
      null,
      "2027-01-08T00:00:00Z",
      "Tasks → All Tasks, 2027-01-08. Not in Today or Upcoming yet.",
    ],
    [
      "already overdue",
      null,
      "2026-12-30T00:00:00Z",
      "Tasks → Today, under Overdue.",
    ],
  ])("%s", (_name, start, due, said) => {
    expect(at(start, due)).toBe(said);
  });

  it("uses the person's day, not the server's", () => {
    // 23:30 UTC on the 1st is already the 2nd in Zurich.
    expect(at("2027-01-01T23:30:00Z")).toContain("2027-01-02 at 00:30");
  });
});
