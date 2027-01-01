import { landedAway } from "../landed";
import { standsOff } from "../task-day";

const at = (scheduledStart: string | null) => ({ scheduledStart });
const FRIDAY = "2027-01-01";

describe("where a task typed for a day has landed", () => {
  it("says the day and the hour when it is another day", () => {
    expect(landedAway(at("2027-01-04T09:00"), FRIDAY, FRIDAY)).toEqual({
      from: FRIDAY,
      day: "2027-01-04",
      label: "Planned for Mon 09:00",
    });
    expect(landedAway(at("2027-01-02T10:30"), FRIDAY, FRIDAY)?.label).toBe(
      "Planned for tomorrow 10:30"
    );
    expect(landedAway(at("2027-01-11T09:00"), FRIDAY, FRIDAY)?.label).toBe(
      "Planned for Mon 11 09:00"
    );
  });

  it("counts the words from today, not from the day it was typed for", () => {
    const MONDAY = "2027-01-04";
    const label = (typedFor: string, start: string) =>
      landedAway(at(start), typedFor, MONDAY)?.label;
    // Typed on Monday for Tuesday, and Tuesday was full.
    expect(label("2027-01-05", "2027-01-06T09:00")).toBe(
      "Planned for Wed 09:00"
    );
    expect(label("2027-01-08", "2027-01-11T09:00")).toBe(
      "Planned for Mon 11 09:00"
    );
    // A limit from elsewhere may put it earlier.
    expect(label("2027-01-06", "2027-01-04T15:00")).toBe(
      "Planned for today 15:00"
    );
    expect(label("2027-01-06", "2027-01-05T15:00")).toBe(
      "Planned for tomorrow 15:00"
    );
  });

  it("is silent on its own day and while there is no time", () => {
    expect(landedAway(at("2027-01-01T13:15"), FRIDAY, FRIDAY)).toBeNull();
    expect(landedAway(at(null), FRIDAY, FRIDAY)).toBeNull();
  });

  it("only a time on another day takes it off this one", () => {
    expect(standsOff(at("2027-01-04T09:00"), FRIDAY)).toBe(true);
    expect(standsOff(at("2027-01-01T09:00"), FRIDAY)).toBe(false);
    expect(standsOff(at(null), FRIDAY)).toBe(false);
  });
});
