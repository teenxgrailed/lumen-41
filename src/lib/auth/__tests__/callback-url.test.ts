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

  it.each([
    "/..//other.example",
    "/.//other.example",
    "/a/..//other.example",
    "/%2e%2e//other.example/x?y=1",
  ])("falls back when %s resolves to another host", (value) => {
    expect(safeCallbackPath(value)).toBe("/");
  });

  it("keeps a double slash inside a local path", () => {
    expect(safeCallbackPath("/a//b?next=//c")).toBe("/a//b?next=//c");
  });
});
