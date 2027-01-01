import {
  ACCOUNT_STEP_INDEX,
  COUNTED3,
  PHASES,
  STEPS3,
  clampStepForSession,
  stepFromAddress,
} from "../ob3-steps";

describe("clampStepForSession", () => {
  const at = (s: (typeof STEPS3)[number]) => STEPS3.indexOf(s);

  it("stops a visitor without a session on the account screen", () => {
    expect(ACCOUNT_STEP_INDEX).toBe(at("account"));
    for (const s of ["verify", "opening"] as const) {
      expect(clampStepForSession(at(s), false)).toBe(at("account"));
    }
  });

  it("leaves the screens before the account alone", () => {
    for (const s of ["tasks", "days", "account"] as const)
      expect(clampStepForSession(at(s), false)).toBe(at(s));
  });

  it("lets a signed-in person go anywhere", () => {
    expect(clampStepForSession(at("opening"), true)).toBe(at("opening"));
  });
});

describe("the six screens", () => {
  it("are the task, the week, areas, days, the account and its address", () => {
    expect(STEPS3).toEqual([
      "tasks",
      "week",
      "cats",
      "days",
      "account",
      "verify",
      "opening",
    ]);
    expect(COUNTED3).toEqual(STEPS3.slice(0, 6));
    expect(PHASES.flatMap(([, steps]) => steps)).toEqual(COUNTED3);
  });

  it.each([
    ["welcome", "tasks"],
    ["name", "tasks"],
    ["repeats", "cats"],
    ["priority", "cats"],
    ["rhythm", "days"],
    ["calendar", "days"],
    ["thinking", "week"],
    ["notify", "days"],
    ["gift", "opening"],
    ["plans", "opening"],
    ["card", "opening"],
    ["bar", "opening"],
    ["tasks", "tasks"],
    ["account", "account"],
  ])("the address of %s leads to %s", (from, to) => {
    expect(stepFromAddress(from)).toBe(to);
  });

  it("no address is no step", () => {
    expect(stepFromAddress(undefined)).toBeUndefined();
  });
});
