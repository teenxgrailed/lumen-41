import { dayWords, readLine } from "../ob3-line";

// Friday 1 January 2027, 10:00 local.
const now = new Date(2027, 0, 1, 10, 0);

it.each<[string, object]>([
  [
    "Call the landlord",
    { title: "Call the landlord", minutes: 30, rep: 1, day: null, time: null },
  ],
  ["Call the landlord 15 min", { title: "Call the landlord", minutes: 15 }],
  [
    "Call Anna tomorrow at 5pm",
    { title: "Call Anna", day: "2027-01-02", time: "17:00" },
  ],
  ["call at 5", { title: "call", day: null, time: "17:00" }],
  ["Standup at 9", { title: "Standup", time: "09:00" }],
  ["Dinner at 19", { title: "Dinner", time: "19:00" }],
  [
    "Gym 3x a week 1h",
    { title: "Gym", minutes: 60, rep: 3, day: null, time: null },
  ],
  ["Stretch every day", { title: "Stretch", rep: 7 }],
  ["Позвонить маме", { title: "Позвонить маме", minutes: 30 }],
  ["tomorrow", { title: "tomorrow" }],
])("reads %s", (line, want) => {
  expect(readLine(line, now)).toMatchObject({ line, area: "home", ...want });
});

it("says the day in words", () => {
  const words = [
    "2027-01-01",
    "2027-01-02",
    "2027-01-04",
    "2027-01-08",
    "2027-01-20",
  ].map((d) => dayWords(d, now));
  expect(words).toEqual([
    "today",
    "tomorrow",
    "Monday",
    "8 January",
    "20 January",
  ]);
});
