import {
  type AheadSums,
  type MoveSums,
  PREVIEW_BUDGET_MS,
  countAhead,
  countMove,
  getAdminReschedulePreview,
  workingMoments,
} from "../reschedule-preview";

const planFor = jest.fn<Promise<unknown>, [string, unknown?]>(async () => ({
  timeZone: "UTC",
  movableIds: [],
  cutIds: [],
  result: { blocks: [], unscheduled: [] },
}));
const people = ["a", "b", "c"].map((id) => ({
  id,
  name: id,
  email: `${id}@people.dev`,
  role: "user",
  sandboxKind: null,
  internal: false,
  // Only "b" has been in the app lately.
  lastActiveAt: id === "b" ? new Date(0) : null,
}));

jest.mock("@/services/scheduling/TaskSchedulingService", () => ({
  planScheduleForUser: (id: string, options?: unknown) => planFor(id, options),
}));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findMany: async () => people },
    task: { findMany: async () => [] },
  },
}));
jest.mock("@/lib/logger", () => ({ logger: { warn: jest.fn() } }));

const at = (iso: string) => new Date(iso);

it("sorts each task into one sum, by the person's own day", () => {
  const sums: MoveSums = {
    considered: 0,
    unchanged: 0,
    moved: { withinHour: 0, sameDay: 0, otherDay: 0 },
    gained: 0,
    lost: 0,
    stillWithout: 0,
  };
  const start = at("2027-01-04T14:00:00Z"); // 23:00 in Tokyo
  const changed = [
    { before: start, after: start },
    { before: start, after: at("2027-01-04T14:45:00Z") },
    { before: at("2027-01-04T00:00:00Z"), after: at("2027-01-04T05:00:00Z") },
    // The same UTC day, the next day in Tokyo.
    { before: at("2027-01-04T10:00:00Z"), after: at("2027-01-04T16:00:00Z") },
    { before: null, after: start },
    { before: start, after: null },
    { before: null, after: null },
  ].map((move) => countMove(sums, move, "Asia/Tokyo"));
  expect(changed).toEqual([false, true, true, true, true, true, false]);
  expect(sums).toEqual({
    considered: 7,
    unchanged: 1,
    moved: { withinHour: 1, sameDay: 1, otherDay: 1 },
    gained: 1,
    lost: 1,
    stillWithout: 1,
  });
});

it("stops after the time budget and goes on from the cursor", async () => {
  let now = 0;
  const clock = () => new Date(now);
  planFor.mockImplementation(async (_id, options) => {
    // The second look at an active person is not a person of its own.
    if (!options) now += PREVIEW_BUDGET_MS / 2 + 1;
    return {
      now: new Date(now),
      timeZone: "UTC",
      movableIds: [],
      cutIds: [],
      result: { blocks: [], unscheduled: [] },
    };
  });
  const first = await getAdminReschedulePreview({}, clock);
  expect(first.people).toMatchObject({ total: 3, planned: 2 });
  expect(first.nextCursor).toBe("b");
  const rest = await getAdminReschedulePreview(
    { cursor: first.nextCursor! },
    clock
  );
  expect(rest.people).toMatchObject({ total: 3, planned: 1 });
  expect(rest.nextCursor).toBeNull();
  // Active people get two more plans: the same moment and an hour later.
  expect(planFor.mock.calls.map(([id]) => id)).toEqual([
    "a",
    "b",
    "b",
    "b",
    "b",
    "b",
    "c",
  ]);
  expect(first.byActivity.active.people).toBe(1);
  expect(first.byActivity.other.people).toBe(1);
  expect(first.stability).toMatchObject({ people: 1, failed: 0 });
});

it("counts which way a task still ahead goes, and past its Deadline", () => {
  const sums: AheadSums = { earlier: 0, later: 0, laterPastDeadline: 0 };
  const now = at("2027-01-04T09:00:00Z");
  const noon = at("2027-01-05T12:00:00Z");
  const move = (before: string, after: string, deadline: string | null) =>
    countAhead(
      sums,
      {
        before: at(before),
        beforeEnd: at(before),
        after: at(after),
        afterEnd: at(after),
        deadline: deadline ? at(deadline) : null,
      },
      now,
      "UTC"
    );
  move("2027-01-05T10:00:00Z", "2027-01-04T10:00:00Z", null);
  move("2027-01-05T10:00:00Z", "2027-01-06T10:00:00Z", noon.toISOString());
  // A date alone is due at the end of that day.
  move("2027-01-05T10:00:00Z", "2027-01-05T20:00:00Z", "2027-01-05T00:00:00Z");
  // Already past it before: moving later does not make it newly late.
  move("2027-01-05T13:00:00Z", "2027-01-06T10:00:00Z", noon.toISOString());
  // Missed tasks are not counted here.
  move("2027-01-01T10:00:00Z", "2027-01-06T10:00:00Z", noon.toISOString());
  expect(sums).toEqual({ earlier: 1, later: 3, laterPastDeadline: 1 });
});

it("asks again at a time the person works, whenever the count is made", () => {
  // Monday to Friday, 9 to 17, UTC.
  const windowsOn = (date: Date) => {
    const day = date.toISOString().slice(0, 10);
    const weekday = date.getUTCDay();
    return weekday === 0 || weekday === 6
      ? []
      : [{ start: at(`${day}T09:00:00Z`), end: at(`${day}T17:00:00Z`) }];
  };
  const plan = (now: string) =>
    ({ now: at(now), timeZone: "UTC", windowsOn }) as never;
  // Friday night: Monday ten o'clock, then Tuesday eleven.
  expect(workingMoments(plan("2027-01-01T22:00:00Z"))).toEqual({
    hour: at("2027-01-04T10:00:00Z"),
    day: at("2027-01-05T11:00:00Z"),
  });
  // Inside a window it is the next one that starts.
  expect(workingMoments(plan("2027-01-04T12:00:00Z")).hour).toEqual(
    at("2027-01-05T10:00:00Z")
  );
  expect(
    workingMoments({
      now: at("2027-01-01T22:00:00Z"),
      timeZone: "UTC",
      windowsOn: () => [],
    } as never)
  ).toEqual({ hour: null, day: null });
});
