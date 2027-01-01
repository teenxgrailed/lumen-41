import { onlyReplannedSince, placeKey } from "../replan-trail";

jest.mock("@/lib/prisma", () => ({ prisma: {} }));

const place = (hour: number) => {
  const scheduledStart = new Date(Date.UTC(2027, 0, 4, hour));
  return {
    scheduledStart,
    scheduledEnd: new Date(scheduledStart.getTime() + 1_800_000),
    lastScheduled: new Date(Date.UTC(2027, 0, 1, hour)),
    scheduledBlocks: [],
  };
};
const [x, a, b, c] = [8, 9, 10, 11].map(place);
const trail = [x, a, b].map(placeKey).join(">");

it.each([
  ["where it was left, with no trail", a, a, null, true],
  ["moved on from there", a, b, trail, true],
  ["moved on from the first place", x, b, trail, true],
  ["put back by an undo to a later place", x, a, trail, true],
  ["standing before that place", b, a, trail, false],
  ["somewhere the trail does not know", a, c, trail, false],
  ["left somewhere the trail forgot", c, b, trail, false],
  ["moved with no trail", a, b, null, false],
])("a task %s", (_, left, now, replanTrail, expected) => {
  expect(onlyReplannedSince(placeKey(left), { ...now, replanTrail })).toBe(
    expected
  );
});
