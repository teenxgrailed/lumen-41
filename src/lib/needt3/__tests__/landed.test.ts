import { landedAway } from "../landed";
import { standsOff } from "../task-day";

const at = (scheduledStart: string | null) => ({ scheduledStart });
const FRIDAY = "2027-01-01";

describe("where a task typed for a day has landed", () => {
  it("says the day and the hour when it is another day", () => {
    expect(landedAway(at("2027-01-04T09:00"), FRIDAY)).toEqual({
      from: FRIDAY,
      day: "2027-01-04",
      label: "Planned for Mon 09:00",
    });
    expect(landedAway(at("2027-01-02T10:30"), FRIDAY)?.label).toBe(
      "Planned for tomorrow 10:30"
    );
    expect(landedAway(at("2027-01-11T09:00"), FRIDAY)?.label).toBe(
      "Planned for Mon 11 09:00"
    );
  });

  it("is silent on its own day and while there is no time", () => {
    expect(landedAway(at("2027-01-01T13:15"), FRIDAY)).toBeNull();
    expect(landedAway(at(null), FRIDAY)).toBeNull();
  });

  it("only a time on another day takes it off this one", () => {
    expect(standsOff(at("2027-01-04T09:00"), FRIDAY)).toBe(true);
    expect(standsOff(at("2027-01-01T09:00"), FRIDAY)).toBe(false);
    expect(standsOff(at(null), FRIDAY)).toBe(false);
  });
});
