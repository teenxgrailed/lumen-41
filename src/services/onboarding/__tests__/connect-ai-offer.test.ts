import {
  claimConnectAiOffer,
  missedConnectAiPath,
  planConnectAiOffer,
} from "../connect-ai-offer";

/**
 * Who gets "Connect your AI": flag on, a first week, no AI connected yet, and
 * only once. A calendar picked in onboarding puts it off until that step is
 * done.
 */
const mockEnabled = jest.fn();
const mockOAuth = jest.fn();
const mockTokens = jest.fn();
let prefs: Record<string, unknown>;

jest.mock("@/lib/feature-flags", () => ({
  isFeatureEnabled: (...a: unknown[]) => mockEnabled(...a),
}));
jest.mock("@/services/connectors/personal-tokens", () => ({
  listPersonalTokens: (...a: unknown[]) => mockTokens(...a),
}));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    oAuthToken: { findFirst: (...a: unknown[]) => mockOAuth(...a) },
    userSettings: {
      upsert: jest.fn(async () => ({})),
      findUnique: jest.fn(async () => ({ prefs })),
    },
    // The one conditional write: merge, unless the offer is already spent.
    $executeRaw: jest.fn(async (_sql: unknown, patch: string) => {
      if (prefs.connectAiOffer === "shown") return 0;
      prefs = { ...prefs, ...JSON.parse(patch) };
      return 1;
    }),
  },
}));

const person = { calendarChosen: false, firstWeek: true };

beforeEach(() => {
  prefs = {};
  mockEnabled.mockReset().mockResolvedValue(true);
  mockOAuth.mockReset().mockResolvedValue(null);
  mockTokens.mockReset().mockResolvedValue([]);
});

describe("planConnectAiOffer (when onboarding ends)", () => {
  it("offers right away without a calendar, and notes it until it is shown", async () => {
    expect(await planConnectAiOffer("u", person)).toBe(true);
    expect(prefs).toEqual({ connectAiOffer: "next-open" });
    expect(mockEnabled).toHaveBeenCalledWith("connect_ai_offer", "u");
  });

  it("with a calendar picked, waits for the calendar step", async () => {
    expect(
      await planConnectAiOffer("u", { ...person, calendarChosen: true })
    ).toBe(false);
    expect(prefs).toEqual({ connectAiOffer: "after-calendar" });
  });

  it.each([
    ["the flag is off", () => mockEnabled.mockResolvedValue(false)],
    ["it was shown", () => (prefs = { connectAiOffer: "shown" })],
    ["an app signed in", () => mockOAuth.mockResolvedValue({ id: "t" })],
    ["a token exists", () => mockTokens.mockResolvedValue([{ id: "p" }])],
  ])("does nothing when %s", async (_n, arrange) => {
    arrange();
    const before = { ...prefs };
    for (const calendarChosen of [false, true])
      expect(await planConnectAiOffer("u", { ...person, calendarChosen })).toBe(
        false
      );
    expect(prefs).toEqual(before);
  });

  it("does nothing for an account that already planned here", async () => {
    expect(await planConnectAiOffer("u", { ...person, firstWeek: false })).toBe(
      false
    );
  });

  it("never breaks the end of onboarding", async () => {
    mockEnabled.mockRejectedValue(new Error("db down"));
    expect(await planConnectAiOffer("u", person)).toBe(false);
  });
});

describe("claimConnectAiOffer (when the screen opens)", () => {
  it("is true once, then never again", async () => {
    expect(await claimConnectAiOffer("u")).toBe(true);
    expect(prefs).toEqual({ connectAiOffer: "shown" });
    expect(await claimConnectAiOffer("u")).toBe(false);
  });

  it.each([
    ["the flag is off", () => mockEnabled.mockResolvedValue(false)],
    ["an AI is connected", () => mockOAuth.mockResolvedValue({ id: "t" })],
  ])("is false when %s, and drops a pending offer", async (_n, arrange) => {
    prefs = { connectAiOffer: "after-calendar" };
    arrange();
    expect(await claimConnectAiOffer("u")).toBe(false);
    // Left pending, Connections would send them here again and again.
    expect(prefs).toEqual({ connectAiOffer: "shown" });
  });
});

describe("the setup was closed before its last screen", () => {
  const SCREEN = "/start/ai?next=%2Fcalendar";

  it.each([
    ["without a calendar", false],
    ["with one picked", true],
  ])("shows the offer once when Needt is opened next, %s", async (_n, c) => {
    await planConnectAiOffer("u", {
      ...person,
      calendarChosen: c,
      early: true,
    });
    expect(await missedConnectAiPath("u", "/calendar")).toBe(SCREEN);
    // Opened, but the screen was not drawn: still due.
    expect(await missedConnectAiPath("u", "/calendar")).toBe(SCREEN);
    expect(await claimConnectAiOffer("u")).toBe(true);
    expect(await missedConnectAiPath("u", "/calendar")).toBeNull();
  });

  it("the end of the setup takes over: a calendar waits for its step", async () => {
    const picked = { ...person, calendarChosen: true };
    await planConnectAiOffer("u", { ...picked, early: true });
    expect(await planConnectAiOffer("u", picked)).toBe(false);
    expect(prefs).toEqual({ connectAiOffer: "after-calendar" });
    expect(await missedConnectAiPath("u", "/today")).toBeNull();
  });

  it("nothing for everybody else, for a connected AI, or when the read fails", async () => {
    expect(await missedConnectAiPath("u", "/today")).toBeNull();
    prefs = { connectAiOffer: "next-open" };
    mockOAuth.mockResolvedValue({ id: "t" });
    expect(await missedConnectAiPath("u", "/today")).toBeNull();
    mockOAuth.mockRejectedValue(new Error("db down"));
    expect(await missedConnectAiPath("u", "/today")).toBeNull();
  });
});
