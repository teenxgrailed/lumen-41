import { type MoveSums, countMove } from "../reschedule-preview";

jest.mock("@/services/scheduling/TaskSchedulingService", () => ({
  planScheduleForUser: jest.fn(),
}));
jest.mock("@/lib/prisma", () => ({ prisma: {} }));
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
