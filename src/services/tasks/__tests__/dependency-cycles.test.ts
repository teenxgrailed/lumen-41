import { tasksInCycles } from "../dependency-cycles";

const link = (id: string, dependsOnId: string | null = null) => ({
  id,
  dependsOnId,
});

describe("tasks that wait on each other", () => {
  it("finds a pair, a longer circle and a task waiting on itself", () => {
    const found = tasksInCycles([
      link("a", "b"),
      link("b", "a"),
      link("c", "d"),
      link("d", "e"),
      link("e", "c"),
      link("f", "f"),
    ]);
    expect([...found].sort()).toEqual(["a", "b", "c", "d", "e", "f"]);
  });

  it("leaves a chain, and a task that only leads into a circle, alone", () => {
    const found = tasksInCycles([
      link("tail", "a"),
      link("a", "b"),
      link("b", "a"),
      link("one", "two"),
      link("two", "three"),
      link("three"),
    ]);
    expect([...found].sort()).toEqual(["a", "b"]);
  });
});
