import { createDraft } from "@/lib/needt3/day";
import {
  dayWord,
  lateHead,
  newTasksMode,
  placementWord,
} from "@/lib/needt3/new-tasks";
import { overdueCount } from "@/lib/needt3/task-day";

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

  const task = (dueDate: string, more = {}) => ({
    done: false,
    dueDate,
    scheduledStart: null,
    deadline: null,
    ...more,
  });

  it("says where the past days' work was left, without a count", () => {
    expect(lateHead([task("2026-12-31")], TODAY, true).left).toBe(
      "Left from yesterday"
    );
    expect(
      lateHead([task("2026-12-31"), task("2026-12-20")], TODAY, true).left
    ).toBe("Left from earlier");
    expect(lateHead([task("2026-12-31")], TODAY, false)).toEqual({
      left: null,
      count: 1,
    });
  });

  it("counts only a passed deadline or an own hour on Just the day", () => {
    const rows = [
      task("2026-12-31"),
      task("2026-12-31", { deadline: "2026-12-31" }),
      task("2026-12-31", { scheduledStart: "2026-12-31T17:00" }),
      task("2026-12-31", { deadline: "2027-01-09" }),
    ];
    expect(overdueCount(rows, TODAY, true)).toBe(2);
    expect(overdueCount(rows, TODAY)).toBe(4);
    expect(overdueCount([rows[0]], TODAY, true)).toBe(0);
    expect(lateHead(rows, TODAY, true)).toEqual({ left: null, count: 2 });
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
