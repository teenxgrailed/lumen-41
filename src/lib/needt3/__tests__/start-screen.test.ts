import {
  DEFAULT_START_SCREEN,
  HOME_PATH,
  LAST_SCREEN_MAX_AGE_MS,
  type StartScreen,
  decideStartScreen,
  lastScreenFrom,
  normalizeLastScreen,
  rememberableLocation,
  rememberablePath,
  startScreenFrom,
} from "../start-screen";

const NOW = Date.UTC(2026, 11, 19, 12, 0, 0);
const ago = (ms: number) => ({ path: "/pages/abc", at: NOW - ms });
const HOUR = 60 * 60 * 1000;

const decide = (
  choice: StartScreen,
  last: ReturnType<typeof ago> | null,
  explicitPath?: string | null
) => decideStartScreen({ choice, last, nowMs: NOW, explicitPath });

describe("decideStartScreen", () => {
  it("restores a last screen left less than 8 hours ago", () => {
    expect(decide("last", ago(10 * 60 * 1000))).toEqual({
      path: "/pages/abc",
      reason: "last",
    });
    expect(decide("last", ago(8 * HOUR - 1))).toEqual({
      path: "/pages/abc",
      reason: "last",
    });
  });

  it("falls back to Home once the last screen is 8 hours old or more", () => {
    expect(LAST_SCREEN_MAX_AGE_MS).toBe(8 * HOUR);
    expect(decide("last", ago(8 * HOUR))).toEqual({
      path: HOME_PATH,
      reason: "home",
    });
    expect(decide("last", ago(30 * HOUR)).path).toBe("/today");
  });

  it("falls back to Home when nothing is saved", () => {
    expect(decide("last", null)).toEqual({ path: "/today", reason: "home" });
  });

  it("treats a clock slightly ahead as fresh and a far-future stamp as stale", () => {
    expect(decide("last", ago(-60 * 1000)).reason).toBe("last");
    expect(decide("last", ago(-HOUR)).reason).toBe("home");
  });

  it.each([
    ["home", "/today"],
    ["tasks", "/tasks"],
    ["calendar", "/calendar"],
  ] as const)(
    "opens %s on its own screen, ignoring a fresh last screen",
    (choice, path) => {
      expect(decide(choice, ago(1000))).toEqual({
        path,
        reason: "start-screen",
      });
    }
  );

  it("never redirects away from an explicit URL", () => {
    for (const choice of ["last", "home", "tasks", "calendar"] as const) {
      expect(decide(choice, ago(1000), "/tasks?view=week")).toEqual({
        path: "/tasks?view=week",
        reason: "explicit",
      });
    }
    expect(decide("last", null, "/pages/xyz").path).toBe("/pages/xyz");
  });

  it("treats the bare root as no explicit URL", () => {
    expect(decide("last", ago(1000), "/").reason).toBe("last");
    expect(decide("last", ago(1000), null).reason).toBe("last");
  });
});

describe("startScreenFrom", () => {
  it("defaults to the last screen", () => {
    expect(DEFAULT_START_SCREEN).toBe("last");
    expect(startScreenFrom(null)).toBe("last");
    expect(startScreenFrom({})).toBe("last");
    expect(startScreenFrom({ startScreen: "nope" })).toBe("last");
    expect(startScreenFrom({ startScreen: 3 })).toBe("last");
  });

  it("reads each saved choice", () => {
    for (const v of ["last", "home", "tasks", "calendar"])
      expect(startScreenFrom({ startScreen: v })).toBe(v);
  });
});

describe("rememberablePath", () => {
  it.each([
    ["/today", "", "/today"],
    ["/tasks", "?view=week", "/tasks?view=week"],
    ["/pages/abc123", "", "/pages/abc123"],
    ["/projects/p1", "?tab=board", "/projects/p1?tab=board"],
    ["/mail", "", "/mail"],
    ["/calendar", "", "/calendar"],
  ])("remembers %s%s", (pathname, search, expected) => {
    expect(rememberablePath(pathname, search)).toBe(expected);
  });

  it.each([
    "/settings",
    "/settings/waitlist",
    "/auth/signin",
    "/setup",
    "/start",
    "/upgrade",
    "/admin",
    "/trash",
    "/templates",
    "/connections",
    "/todayish",
    "/api/user-settings",
    "//evil.example",
    "https://evil.example",
    "tasks",
    "",
  ])("never remembers %s", (pathname) => {
    expect(rememberablePath(pathname)).toBeNull();
  });

  it("drops the parameters of one-off flows and keeps the rest", () => {
    expect(rememberablePath("/today", "?launch=new-task")).toBe("/today");
    expect(rememberablePath("/tasks", "?new=1&view=week&checkout=pro")).toBe(
      "/tasks?view=week"
    );
  });

  it("refuses a path that is too long or smuggles a query or backslash", () => {
    expect(rememberablePath(`/pages/${"a".repeat(400)}`)).toBeNull();
    expect(rememberablePath("/tasks?x=1")).toBeNull();
    expect(rememberablePath("/tasks\\evil")).toBeNull();
  });
});

describe("stored values", () => {
  it("rememberableLocation checks a whole stored string", () => {
    expect(rememberableLocation("/tasks?view=week")).toBe("/tasks?view=week");
    expect(rememberableLocation("/settings?section=billing")).toBeNull();
    expect(rememberableLocation("https://evil.example/tasks")).toBeNull();
    expect(rememberableLocation(undefined)).toBeNull();
  });

  it("normalizeLastScreen accepts only a usable path with a time", () => {
    expect(normalizeLastScreen({ path: "/tasks", at: NOW })).toEqual({
      path: "/tasks",
      at: NOW,
    });
    expect(normalizeLastScreen({ path: "/tasks" })).toBeNull();
    expect(normalizeLastScreen({ path: "/settings", at: NOW })).toBeNull();
    expect(normalizeLastScreen({ path: "/tasks", at: "yesterday" })).toBeNull();
    expect(normalizeLastScreen("/tasks")).toBeNull();
    expect(normalizeLastScreen(null)).toBeNull();
  });

  it("lastScreenFrom reads it from prefs", () => {
    expect(lastScreenFrom({ lastScreen: { path: "/mail", at: NOW } })).toEqual({
      path: "/mail",
      at: NOW,
    });
    expect(lastScreenFrom({})).toBeNull();
    expect(lastScreenFrom(null)).toBeNull();
  });
});
