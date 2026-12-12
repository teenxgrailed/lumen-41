import { nextStep, stepList } from "../step-list";

const part = (id: string, done = false) => ({ id, title: id, done });

describe("stepList entry", () => {
  const base = { done: false, entry: "Open it", parts: [part("a")] };

  it("is Step 1 and is done only when ticked", () => {
    expect(stepList(base)[0]).toMatchObject({
      key: "entry",
      n: 1,
      done: false,
    });
    expect(stepList({ ...base, entryDone: true })[0].done).toBe(true);
  });

  it("a ticked subtask no longer ticks it", () => {
    const items = stepList({ ...base, parts: [part("a", true)] });
    expect(items[0].done).toBe(false);
    expect(nextStep(items, false)?.key).toBe("entry");
  });

  it("a closed task counts it as done", () => {
    expect(stepList({ ...base, done: true })[0].done).toBe(true);
  });

  it("has no part, so the row writes entryDone for it", () => {
    expect(stepList(base)[0].part).toBeNull();
  });
});
