import { ApiError } from "../hooks/core";
import { makeStagesFailure } from "../hooks/roadmap";

jest.mock("@/lib/notifications", () => ({ notify: { error: jest.fn() } }));

describe("makeStagesFailure", () => {
  it("a 409 is 'changed' (no toast when the screen says it itself)", () => {
    const conflict = new ApiError(409, "changed");
    expect(makeStagesFailure(conflict, true)).toBeNull();
    expect(makeStagesFailure(conflict, false)).toMatch(/changed/);
  });

  it("any other failure is one plain error, never 'changed'", () => {
    for (const e of [
      new ApiError(500, "x"),
      new ApiError(404, "x"),
      new Error("offline"),
    ]) {
      for (const says of [true, false]) {
        const text = makeStagesFailure(e, says);
        expect(text).toBe("Could not make those stages. Nothing was saved.");
        expect(text).not.toMatch(/changed/);
      }
    }
  });
});
