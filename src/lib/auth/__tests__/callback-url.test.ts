import { safeLink } from "@/services/notifications/feed";

import { safeHref } from "@/components/needt3/corner/nudge-tip";

import { localPath, safeCallbackPath } from "@/lib/auth/callback-url";
import { parseDesktopCommand } from "@/lib/desktop";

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

  it("does not throw on a repeated query parameter", () => {
    expect(safeCallbackPath(["/calendar", "/tasks"])).toBe("/");
  });
});

/* Each of these reads as a local path to a regex and resolves elsewhere. */
describe.each([
  "/..//other.example",
  "/%2e%2e//other.example",
  "/\\other.example",
  "/\t/other.example",
  "//other.example",
])("a link from data that leaves the site: %j", (link) => {
  it("is refused everywhere such a link is followed", () => {
    expect(localPath(link)).toBeNull();
    expect(safeHref(link)).toBe("/today");
    expect(safeLink(link)).toBe("/today");
    expect(parseDesktopCommand({ type: "navigate", path: link })).toBeNull();
  });
});

it("keeps a link from data exactly as written when it is local", () => {
  const link = "/tasks?task=a b#notes";
  expect(safeHref(link)).toBe(link);
  expect(safeLink(link)).toBe(link);
});
