import { NextRequest } from "next/server";

import {
  type ApiTask,
  type V3TaskPatch,
  taskFromApi,
  taskPatchToApi,
} from "@/lib/needt3/map";
import { seenBefore } from "@/lib/needt3/seen-before";
import { offlineTaskConflict } from "@/lib/pwa/offline-task-conflict";

const ZONE = "Europe/Zurich";
const at = (time: string) => new Date(`2027-01-04T${time}:00.000Z`);
const ROW = {
  id: "t1",
  title: "Call Anna",
  status: "todo",
  source: null as string | null,
  isRecurring: false,
  // Typed elsewhere with an hour, which the app does not show.
  dueDate: at("18:20"),
  scheduledStart: at("09:00"),
  scheduledEnd: at("09:30"),
  estimatedMinutes: 30,
  scheduleLocked: false,
  isAutoScheduled: true,
  updatedAt: at("08:00"),
};
type Row = typeof ROW & Record<string, unknown>;

const request = (stamped = true) =>
  new NextRequest("http://localhost/api/tasks/t1", {
    method: "PUT",
    headers: {
      "if-match": ROW.updatedAt.toISOString(),
      ...(stamped ? { "x-needt-offline-scope": "2:u1:w1" } : {}),
    },
  });

/** The status of a change made on `before` and sent when the row is `now`. */
function send(patch: V3TaskPatch, now: Partial<Row>, before: object = {}) {
  const held = { ...ROW, ...before };
  const shown = taskFromApi(JSON.parse(JSON.stringify(held)) as ApiTask, ZONE);
  return (
    offlineTaskConflict(
      request(),
      { ...held, ...now, updatedAt: at("12:00") },
      seenBefore(shown, patch, ZONE),
      taskPatchToApi(patch, ZONE)
    )?.status ?? 200
  );
}

const moved = { scheduledStart: at("15:00"), scheduledEnd: at("15:30") };
const newTime: V3TaskPatch = {
  scheduledStart: "2027-01-05T10:00",
  scheduledEnd: "2027-01-05T10:30",
  isFixed: true,
};

it.each<[string, V3TaskPatch, Partial<Row>, object?]>([
  ["a tick, when the planner moved the task", { done: true }, moved],
  ["a tick, when somebody renamed it", { done: true }, { title: "Call Bob" }],
  [
    "a tick, when it was ticked elsewhere",
    { done: true },
    { status: "completed" },
  ],
  ["another day, when the planner moved it", { dueDate: "2027-01-08" }, moved],
  ["a time, when the planner moved it", newTime, moved],
  [
    "a length, when somebody changed the day",
    { estimatedMinutes: 45 },
    { dueDate: at("00:00") },
  ],
  [
    "a day somebody has chosen too",
    { dueDate: "2027-01-08" },
    { dueDate: new Date("2027-01-07T23:00:00.000Z") },
  ],
])("takes %s", (_, patch, now, before = {}) => {
  expect(send(patch, now, before)).toBe(200);
});

it.each<[string, V3TaskPatch, Partial<Row>, object?]>([
  [
    "a day somebody else changed",
    { dueDate: "2027-01-08" },
    { dueDate: new Date("2027-01-09T23:00:00.000Z") },
  ],
  [
    "a length somebody else changed",
    { estimatedMinutes: 45 },
    { estimatedMinutes: 60 },
  ],
  [
    "a time, when somebody pinned another",
    newTime,
    { ...moved, scheduleLocked: true },
  ],
  ["a tick of a task put in Trash", { done: true }, { trashedAt: at("11:00") }],
  [
    "a tick of a repeat that was ticked elsewhere",
    { done: true },
    { dueDate: new Date("2027-01-05T18:20:00.000Z") },
    { isRecurring: true, recurrenceRule: "FREQ=DAILY" },
  ],
])("refuses %s", (_, patch, now, before = {}) => {
  expect(send(patch, now, before)).toBe(409);
});

describe("a caller that does not say what it saw", () => {
  const ask = (body: object, row: Partial<Row> = {}, seen?: unknown) =>
    offlineTaskConflict(
      request(),
      { ...ROW, updatedAt: at("12:00"), ...row },
      seen,
      body as Record<string, unknown>
    )?.status ?? 200;

  it("still gets its plain tick, and its Undo, through", () => {
    expect(ask({ status: "completed" })).toBe(200);
    expect(ask({ status: "todo" })).toBe(200);
  });
  it("keeps the rule by revision for the rest", () => {
    expect(ask({ status: "completed" }, { isRecurring: true })).toBe(409);
    expect(ask({ title: "New" })).toBe(409);
    expect(ask({ title: "New" }, { updatedAt: ROW.updatedAt })).toBe(200);
    const nowhere = { zone: "No/Where", fields: { title: "Old" } };
    expect(ask({ title: "New" }, {}, nowhere)).toBe(409);
  });
});

it("asks nothing of a write the worker did not stamp", () => {
  expect(
    offlineTaskConflict(
      request(false),
      { ...ROW, updatedAt: at("12:00") },
      undefined,
      { title: "New" }
    )
  ).toBeNull();
});
