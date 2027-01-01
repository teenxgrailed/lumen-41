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
    for (const s of ["verify", "plans", "card", "opening"] as const) {
      expect(clampStepForSession(at(s), false)).toBe(at("account"));
    }
  });

  it("leaves the screens before the account alone", () => {
    expect(clampStepForSession(at("welcome"), false)).toBe(at("welcome"));
    expect(clampStepForSession(at("notify"), false)).toBe(at("notify"));
    expect(clampStepForSession(at("account"), false)).toBe(at("account"));
  });

  it("lets a signed-in person go anywhere", () => {
    expect(clampStepForSession(at("opening"), true)).toBe(at("opening"));
  });
});

describe("the end of the flow", () => {
  it("goes from the plans and the card straight to the opening", () => {
    expect(STEPS3.slice(-4)).toEqual(["verify", "plans", "card", "opening"]);
    expect(STEPS3).toHaveLength(16);
    expect(COUNTED3).toHaveLength(13);
    expect(PHASES[PHASES.length - 1][1]).toEqual([
      "account",
      "verify",
      "plans",
      "card",
    ]);
  });

  it("addresses of the two screens that are gone still lead on", () => {
    expect(stepFromAddress("gift")).toBe("plans");
    expect(stepFromAddress("bar")).toBe("opening");
    expect(stepFromAddress("thinking")).toBe("week");
    expect(stepFromAddress("tasks")).toBe("tasks");
    expect(stepFromAddress(undefined)).toBeUndefined();
  });
});
