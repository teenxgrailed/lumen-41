import { claimConnectAiOffer, missedConnectAiPath } from "../connect-ai-offer";

/**
 * "Connect your AI" for the accounts that were offered it by the earlier
 * setup and have not seen it: flag on, no AI connected yet, and only once.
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

beforeEach(() => {
  prefs = {};
  mockEnabled.mockReset().mockResolvedValue(true);
  mockOAuth.mockReset().mockResolvedValue(null);
  mockTokens.mockReset().mockResolvedValue([]);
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

describe("an offer the earlier setup left open", () => {
  const SCREEN = "/start/ai?next=%2Fcalendar";

  it("shows the offer once when Needt is opened next", async () => {
    prefs = { connectAiOffer: "next-open" };
    expect(await missedConnectAiPath("u", "/calendar")).toBe(SCREEN);
    // Opened, but the screen was not drawn: still due.
    expect(await missedConnectAiPath("u", "/calendar")).toBe(SCREEN);
    expect(await claimConnectAiOffer("u")).toBe(true);
    expect(await missedConnectAiPath("u", "/calendar")).toBeNull();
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
