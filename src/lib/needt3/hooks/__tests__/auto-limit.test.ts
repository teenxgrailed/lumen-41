import { autoLimitOf } from "../auto-limit";

/** The sixteenth task on Free says why it has no time. */
const task = { isFixed: false, auto: true, scheduledStart: null, done: false };
const plan = (limit: number | null, used: number) => ({
  usage: { autoScheduledTasks: { limit, used } },
});

it("says it once the month's planned tasks are used, with the plan's number", () => {
  expect(autoLimitOf(task, plan(15, 15))).toEqual({
    line: "Not planned · 15 of 15 this month",
    hint: "Your plan places 15 tasks a month, and they are used. Set a time yourself, or it waits for next month",
  });
});

it("says nothing while there is room, without a limit, or before the plan is known", () => {
  expect(autoLimitOf(task, plan(15, 14))).toBeNull();
  expect(autoLimitOf(task, plan(null, 400))).toBeNull();
  expect(autoLimitOf(task, undefined)).toBeNull();
  expect(autoLimitOf(task, { usage: undefined })).toBeNull();
});

it("says nothing about a task that has its time, is off, or is done", () => {
  const full = plan(15, 15);
  const at = "2027-01-04T09:00";
  expect(autoLimitOf({ ...task, scheduledStart: at }, full)).toBeNull();
  expect(autoLimitOf({ ...task, auto: false }, full)).toBeNull();
  expect(autoLimitOf({ ...task, done: true }, full)).toBeNull();
});
