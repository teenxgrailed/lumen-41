import { createDraft } from "@/lib/needt3/day";
import {
  dayWord,
  leftWords,
  newTasksMode,
  placementWord,
} from "@/lib/needt3/new-tasks";

const TODAY = "2027-01-01";
const untimed = { isFixed: false, auto: false, scheduledStart: null };

describe("New tasks", () => {
  it("is At a time until the person says otherwise", () => {
    expect(newTasksMode(undefined)).toBe("time");
    expect(newTasksMode({ newTasks: "day" })).toBe("day");
  });

  it("names a day as a card does", () => {
    expect(dayWord(TODAY, TODAY)).toBe("Today");
    expect(dayWord("2027-01-02", TODAY)).toBe("Tomorrow");
    expect(dayWord("2027-01-04", TODAY)).toBe("Mon 4 Jan");
  });

  it("says the day, not Not planned, for a person on Just the day", () => {
    const task = { ...untimed, dueDate: "2027-01-04" };
    expect(placementWord(task, TODAY)).toBe("Mon 4 Jan");
    expect(placementWord(task, null)).toBe("Not planned");
    expect(placementWord({ ...untimed, dueDate: null }, TODAY)).toBe(
      "Not planned"
    );
    expect(placementWord({ ...task, auto: true }, TODAY)).toBe("Auto");
  });

  it("says where the past days' work was left, without a count", () => {
    const due = (dueDate: string) => ({ dueDate });
    expect(leftWords([due("2026-12-31")], TODAY)).toBe("Left from yesterday");
    expect(leftWords([due("2026-12-31"), due("2026-12-20")], TODAY)).toBe(
      "Left from earlier"
    );
  });

  it("marks a draft whose day nobody named", () => {
    expect(createDraft({ title: "Call" }, TODAY).dayByDefault).toBe(true);
    expect(
      createDraft({ title: "Call", date: "tomorrow" }, TODAY).dayByDefault
    ).toBeUndefined();
    expect(
      createDraft({ title: "Call", time: 17 }, TODAY).dayByDefault
    ).toBeUndefined();
  });
});
