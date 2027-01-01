import { wholeDayOfHints } from "../part-of-day-hint";

const schedules = [
  { id: "day", name: "Work Hours", isDefault: true },
  { id: "am", name: "Work mornings", isDefault: false },
  { id: "gym", name: "Personal evenings", isDefault: false },
  { id: "mine", name: "Before school", isDefault: false },
];
const wholeDay = wholeDayOfHints(schedules);

describe("which hours are only a hint", () => {
  it("the part of the working day the setup gave its own tasks", () => {
    expect(wholeDay({ source: "onboarding", scheduleId: "am" })).toBe("day");
  });

  it("not the person's task, an evening of their own, or hours they named", () => {
    expect(wholeDay({ source: null, scheduleId: "am" })).toBeNull();
    for (const scheduleId of ["gym", "mine", "day", null])
      expect(wholeDay({ source: "onboarding", scheduleId })).toBeNull();
  });
});
