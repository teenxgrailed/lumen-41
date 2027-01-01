import { type OnboardingAnswers, openingAnswers } from "../answers";
import { planWeek } from "../plan";
import { placeOf } from "../server";

jest.mock("@/lib/prisma", () => ({ prisma: {} }));
jest.mock("@/services/ops", () => ({ runOp: jest.fn() }));

/* What becomes of the one line a new person types, before any area, hour or
   account is known. Friday 1 January 2027, 10:00 in Zurich. */
const timeZone = "Europe/Zurich";
const now = new Date("2027-01-01T09:00:00.000Z");
type Own = OnboardingAnswers["own"][number];
const own = (more: Partial<Own> = {}): Own => ({
  id: "own1",
  area: "home",
  title: "Call the landlord",
  minutes: 30,
  rep: 1,
  ...more,
});
const plan = (
  more: Partial<Own> = {},
  at = now,
  answers: Partial<OnboardingAnswers> = {}
) =>
  planWeek({
    answers: { ...openingAnswers(), own: [own(more)], ...answers },
    events: [],
    timeZone,
    now: at,
    fromNow: true,
  });

it("takes the first free half hour of today, with no made-up meetings", () => {
  const week = plan();
  expect(week.events).toEqual([]);
  expect(week.own).toEqual([
    {
      id: "own1",
      title: "Call the landlord",
      minutes: 30,
      date: "2027-01-01",
      time: "10:00",
      said: false,
    },
  ]);
});

it("says the next day when today is over", () => {
  const [place] = plan({}, new Date("2027-01-01T20:00:00.000Z")).own;
  expect(place).toMatchObject({ date: "2027-01-02", time: "10:00" });
});

it.each<[string, Partial<Own>, string, string]>([
  ["a time, today", { time: "17:00" }, "2027-01-01", "17:00"],
  ["a time that has passed", { time: "08:00" }, "2027-01-02", "08:00"],
  [
    "a day and a time",
    { day: "2027-01-05", time: "21:30" },
    "2027-01-05",
    "21:30",
  ],
  [
    "a day after this week",
    { day: "2027-01-20", time: "09:00" },
    "2027-01-20",
    "09:00",
  ],
])("keeps %s", (_, more, date, time) => {
  expect(plan(more).own[0]).toMatchObject({ date, time, said: true });
});

it("finds the hour on a day the person wrote", () => {
  const week = plan({ day: "2027-01-05" });
  expect(week.own[0]).toMatchObject({ date: "2027-01-05", said: false });
  expect(week.own[0].time).not.toBeNull();
  expect(plan({ day: "2027-01-20" }).own[0]).toMatchObject({
    date: "2027-01-20",
    time: null,
  });
});

it("plans the rest around a time the person wrote", () => {
  const week = plan({ time: "10:00", day: "2027-01-01" }, now, {
    areas: ["work"],
    picks: ["work1"],
  });
  const report = week.placed.find((p) => p.id === "work1")!;
  expect(report.day).toBe(4);
  expect(report.start).toBeGreaterThanOrEqual(10.5);
});

it("keeps the line when its area is not one of the chosen", () => {
  expect(plan({}, now, { areas: ["work"] }).own).toHaveLength(1);
});

describe("the row that is written", () => {
  const start = new Date("2026-12-31T23:00:00.000Z");
  const day = new Date("2027-01-04T23:00:00.000Z");
  const row = (
    said: { day: string; time: string | null } | null,
    just = false
  ) =>
    placeOf(
      { said, minutes: 30 },
      { date: "2027-01-05" },
      just,
      start,
      timeZone
    );

  it("leaves a free task to the scheduler", () => {
    expect(row(null)).toEqual({});
  });
  it("gives a day and no hour when the person wants just the day", () => {
    expect(row(null, true)).toEqual({
      autoScheduled: false,
      isAutoScheduled: false,
      dueDate: day,
      availableFrom: day,
    });
  });
  it("pins a time the person wrote, in both modes", () => {
    for (const just of [false, true])
      expect(row({ day: "2027-01-05", time: "17:00" }, just)).toMatchObject({
        isAutoScheduled: false,
        scheduleLocked: true,
        scheduledStart: new Date("2027-01-05T16:00:00.000Z"),
        scheduledEnd: new Date("2027-01-05T16:30:00.000Z"),
      });
  });
  it("keeps a day the person wrote, and lets the scheduler find the hour", () => {
    expect(row({ day: "2027-01-05", time: null })).toEqual({
      dueDate: day,
      availableFrom: day,
    });
  });
});
