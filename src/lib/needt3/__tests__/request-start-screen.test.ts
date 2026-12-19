import { requestStartPath } from "../request-start-screen";

const findUnique = jest.fn();
jest.mock("@/lib/prisma", () => ({
  prisma: {
    userSettings: { findUnique: (...a: unknown[]) => findUnique(...a) },
  },
}));
jest.mock("@/lib/logger", () => ({
  logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() },
}));

const NOW = Date.UTC(2026, 11, 19, 12, 0, 0);

beforeEach(() => {
  findUnique.mockReset();
  jest.useFakeTimers().setSystemTime(NOW);
});
afterEach(() => jest.useRealTimers());

describe("requestStartPath", () => {
  it("opens Home for someone with no settings row", async () => {
    findUnique.mockResolvedValue(null);
    expect(await requestStartPath("u1")).toBe("/today");
  });

  it("restores a fresh last screen by default", async () => {
    findUnique.mockResolvedValue({
      prefs: { lastScreen: { path: "/pages/abc", at: NOW - 60_000 } },
    });
    expect(await requestStartPath("u1")).toBe("/pages/abc");
    expect(findUnique).toHaveBeenCalledWith({
      where: { userId: "u1" },
      select: { prefs: true },
    });
  });

  it("opens Home when the last screen is stale", async () => {
    findUnique.mockResolvedValue({
      prefs: {
        lastScreen: { path: "/pages/abc", at: NOW - 9 * 60 * 60 * 1000 },
      },
    });
    expect(await requestStartPath("u1")).toBe("/today");
  });

  it("honours a fixed start screen over a fresh last screen", async () => {
    findUnique.mockResolvedValue({
      prefs: {
        startScreen: "calendar",
        lastScreen: { path: "/pages/abc", at: NOW - 1000 },
      },
    });
    expect(await requestStartPath("u1")).toBe("/calendar");
  });

  it("opens Home when the settings cannot be read", async () => {
    findUnique.mockRejectedValue(new Error("db down"));
    expect(await requestStartPath("u1")).toBe("/today");
  });
});
