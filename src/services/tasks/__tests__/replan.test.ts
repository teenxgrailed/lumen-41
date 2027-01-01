import { changesPlan } from "../replan";

const planned = {
  status: "todo",
  isAutoScheduled: true,
  estimatedMinutes: 30,
  dueDate: new Date("2027-01-04T00:00:00.000Z"),
  scheduledStart: new Date("2027-01-04T09:00:00.000Z"),
  scheduledEnd: new Date("2027-01-04T09:30:00.000Z"),
};

describe("which changes start planning again", () => {
  it.each<[string, object]>([
    ["a longer estimate", { estimatedMinutes: 180 }],
    ["another day", { dueDate: new Date("2027-01-05T00:00:00.000Z") }],
    ["done", { status: "completed" }],
    ["Trash", { trashedAt: new Date() }],
    ["no time", { isAutoScheduled: false, scheduledStart: null }],
    ["pinned", { scheduleLocked: true }],
    ["a priority", { priorityLevel: "URGENT" }],
  ])("%s", (_, patch) => {
    expect(changesPlan(planned, { ...planned, ...patch })).toBe(true);
  });

  it("Auto picked for a task without a time", () => {
    const off = { status: "todo", isAutoScheduled: false };
    expect(changesPlan(off, { ...off, isAutoScheduled: true })).toBe(true);
  });

  it("not a new name, the same values, or a task outside the plan", () => {
    expect(
      changesPlan(planned, {
        ...planned,
        dueDate: new Date(planned.dueDate),
        ...{ title: "Call Bob" },
      })
    ).toBe(false);
    const outside = { status: "todo", isAutoScheduled: false };
    expect(changesPlan(outside, { ...outside, status: "completed" })).toBe(
      false
    );
  });
});
