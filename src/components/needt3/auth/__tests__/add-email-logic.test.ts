import {
  ADD_EMAIL_NOTES,
  addEmailFieldProblem,
  addEmailOutcome,
} from "../add-email-logic";

describe("what the add-email request answered", () => {
  it.each([
    [200, "sent"],
    [400, "invalid"],
    [409, "set"],
    [429, "limited"],
    [503, "error"],
    [500, "error"],
  ] as const)("%s means %s", (status, outcome) => {
    expect(addEmailOutcome(status)).toBe(outcome);
  });

  it("has a line for every refusal the screen shows", () => {
    expect(Object.keys(ADD_EMAIL_NOTES).sort()).toEqual([
      "error",
      "invalid",
      "limited",
    ]);
  });
});

describe("the line under the field", () => {
  it("says nothing before the first press", () => {
    expect(addEmailFieldProblem("", false)).toBeNull();
  });
  it("judges the trimmed text after it", () => {
    expect(addEmailFieldProblem("   ", true)).toBe("Enter your email.");
    expect(addEmailFieldProblem("ana", true)).toBe(
      "Include an @ in the address."
    );
    expect(addEmailFieldProblem(" ana@example.com ", true)).toBeNull();
  });
});
