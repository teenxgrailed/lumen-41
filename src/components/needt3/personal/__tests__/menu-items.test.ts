import { personalMenuItems } from "../menu-items";

describe("personalMenuItems", () => {
  it("returns nothing, not even a lone rule, while the presets are hidden", () => {
    expect(personalMenuItems(() => undefined, false)).toEqual([]);
  });

  it("is a rule and the seven presets when they are shown", () => {
    const items = personalMenuItems(() => undefined, true);
    expect(items[0]).toEqual({ sep: true });
    expect(items.slice(1).map((i) => ("title" in i ? i.title : null))).toEqual([
      "Lunch",
      "Break",
      "Walk",
      "Dinner",
      "Gym",
      "Party",
      "Rest",
    ]);
  });
});
