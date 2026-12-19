import { safeCallbackPath } from "@/lib/auth/callback-url";

describe("safeCallbackPath", () => {
  it.each([
    ["/calendar", "/calendar"],
    ["/book/intro?slot=1#details", "/book/intro?slot=1#details"],
    [undefined, "/"],
    ["https://attacker.invalid", "/"],
    ["//attacker.invalid", "/"],
    ["/\\attacker.invalid", "/"],
    ["calendar", "/"],
  ])("accepts only a local callback path: %s", (value, expected) => {
    expect(safeCallbackPath(value)).toBe(expected);
  });

  it("falls back to the bare address, where the start screen is chosen", () => {
    expect(safeCallbackPath(null)).toBe("/");
  });
});
