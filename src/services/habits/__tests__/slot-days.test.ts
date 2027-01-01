import { formatInTimeZone } from "@/lib/date-utils";

import {
  occurrenceAtOf,
  occurrenceDayKey,
  slotDayKeys,
  slotPlacement,
  slotWeekdays,
} from "../slot-days";

const FRIDAY = "2027-01-01";

describe("the days a habit holds", () => {
  const days = (daysOfWeek: number[], quota: number | null = null) =>
    slotDayKeys({ daysOfWeek, quota }, FRIDAY);

  it("is every day when none are chosen, today first", () => {
    expect(days([])).toEqual([
      "2027-01-01",
      "2027-01-02",
      "2027-01-03",
      "2027-01-04",
      "2027-01-05",
      "2027-01-06",
      "2027-01-07",
    ]);
  });

  it("is the chosen days", () => {
    expect(days([1, 4])).toEqual(["2027-01-04", "2027-01-07"]);
  });

  it("spreads a number of times over the week, the same days every week", () => {
    const week = (quota: number, daysOfWeek: number[] = []) =>
      [...slotWeekdays({ daysOfWeek, quota })].sort();
    expect(week(1)).toEqual([1]);
    expect(week(2)).toEqual([1, 5]);
    expect(week(3)).toEqual([1, 3, 5]);
    expect(week(4)).toEqual([1, 2, 4, 5]);
    expect(week(5)).toEqual([1, 2, 3, 4, 5]);
    expect(week(6)).toHaveLength(6);
    expect(week(7)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(week(2, [1, 2, 3, 4])).toEqual([1, 4]);
    expect(week(2, [0, 3, 6])).toEqual([0, 3]);
    expect(week(5, [1, 2])).toEqual([1, 2]);
    // Whatever day it is asked on, the week holds the same three.
    for (let d = 1; d <= 7; d++)
      expect(
        slotDayKeys({ daysOfWeek: [], quota: 3 }, `2027-01-0${d}`)
      ).toHaveLength(3);
  });

  it("keeps an occurrence on its day after a move to another zone", () => {
    const at = occurrenceAtOf(FRIDAY, "Europe/Zurich");
    for (const zone of [
      "Europe/Zurich",
      "UTC",
      "America/New_York",
      "Asia/Tokyo",
    ])
      expect(occurrenceDayKey(at, zone)).toBe(FRIDAY);
  });
});

describe("how a day stands in the plan", () => {
  it.each(["UTC", "Europe/Zurich", "Pacific/Auckland", "America/Los_Angeles"])(
    "is fixed at the habit's own time, %s",
    (zone) => {
      // 28 March 2027: the clocks change in Zurich.
      const slot = slotPlacement(
        { at: "18:00", estimatedMinutes: 45 },
        "2027-03-28",
        zone
      );
      expect(slot).toMatchObject({
        scheduleLocked: true,
        isAutoScheduled: false,
        autoScheduled: false,
        noSlot: false,
        dueDate: null,
      });
      const stamp = (date: Date | null) =>
        formatInTimeZone(date!, zone, "yyyy-MM-dd HH:mm");
      expect(stamp(slot.scheduledStart)).toBe("2027-03-28 18:00");
      expect(stamp(slot.scheduledEnd)).toBe("2027-03-28 18:45");
      expect(stamp(slot.deadline)).toBe("2027-03-28 23:59");
      // Midnight UTC would be read as a whole day by the scheduler.
      expect(slot.deadline.toISOString()).not.toMatch(/T00:00:00.000Z$/);
    }
  );

  it("is the scheduler's without one, and hidden until it has an hour", () => {
    expect(
      slotPlacement({ at: null, estimatedMinutes: 30 }, FRIDAY, "UTC")
    ).toMatchObject({
      scheduledStart: null,
      scheduledEnd: null,
      scheduleLocked: false,
      isAutoScheduled: true,
      hardDeadline: true,
      noSlot: true,
    });
  });
});
