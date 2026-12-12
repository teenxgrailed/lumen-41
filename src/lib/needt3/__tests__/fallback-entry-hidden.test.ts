/* The old generic fallback sentence is never shown (row title, "Step 1",
   flow "First step"): until the repair job rewrites the row, the line made
   from the task's title is shown in its place. */
import { flowSteps } from "@/components/needt3/work/flow";

import { LEGACY_FALLBACK_ENTRY } from "@/lib/easy-start-entry";
import { type ApiTask, taskFromApi } from "@/lib/needt3/map";
import { stepList } from "@/lib/needt3/step-list";

const parts = [
  { id: "p1", title: "Log in", done: false, position: 0 },
] as never[];

describe("the old generic entry is shown as the line made from the title", () => {
  it("the step list has the generated Step 1", () => {
    const steps = stepList({
      done: false,
      title: "Call the bank",
      entry: LEGACY_FALLBACK_ENTRY,
      parts,
    });
    expect(steps.map((s) => s.title)).toEqual([
      "Find the number and dial",
      "Log in",
    ]);
  });

  it("the flow has the generated First step", () => {
    expect(
      flowSteps({
        title: "Call the bank",
        entry: LEGACY_FALLBACK_ENTRY,
        parts,
        done: false,
      })?.entry
    ).toBe("Find the number and dial");
    expect(
      flowSteps({ entry: "Open the file", parts, done: false })?.entry
    ).toBe("Open the file");
  });

  it("the task read from the API carries the generated entry", () => {
    const row = {
      id: "t1",
      title: "Fix the leaking tap",
      status: "todo",
      entry: LEGACY_FALLBACK_ENTRY,
    } as unknown as ApiTask;
    expect(taskFromApi(row, "Europe/Zurich").entry).toBe("List what is broken");
    expect(
      taskFromApi({ ...row, entry: "Open the file" }, "Europe/Zurich").entry
    ).toBe("Open the file");
  });
});
