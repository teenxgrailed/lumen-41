import { dailyAgentScreenEnabled } from "../feature-flags";
import {
  CACHEABLE_FLAGS,
  DAILY_AGENT_SCREEN,
  isKnownFeatureFlag,
} from "../feature-flags-keys";

/**
 * `daily_agent_screen` fails closed: no user, no row and a database error all
 * leave Agents without the status screen.
 */
const findUnique = jest.fn();
jest.mock("@/lib/prisma", () => ({
  prisma: {
    featureFlag: { findUnique: (...a: unknown[]) => findUnique(...a) },
  },
}));
jest.mock("@/lib/entitlements", () => ({
  canUseAgentHub: jest.fn(),
  canUseQuitHabits: jest.fn(),
}));

beforeEach(() => findUnique.mockReset());

describe("dailyAgentScreenEnabled", () => {
  it("is a known, cacheable flag key", () => {
    expect(DAILY_AGENT_SCREEN).toBe("daily_agent_screen");
    expect(isKnownFeatureFlag(DAILY_AGENT_SCREEN)).toBe(true);
    expect(CACHEABLE_FLAGS.has(DAILY_AGENT_SCREEN)).toBe(true);
  });

  it("is off with no user, without reading the database", async () => {
    expect(await dailyAgentScreenEnabled(null)).toBe(false);
    expect(await dailyAgentScreenEnabled(undefined)).toBe(false);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it("is off with no flag row, and on a read error", async () => {
    findUnique.mockResolvedValueOnce(null);
    expect(await dailyAgentScreenEnabled("u-off")).toBe(false);
    findUnique.mockRejectedValueOnce(new Error("db down"));
    expect(await dailyAgentScreenEnabled("u-err")).toBe(false);
  });

  it("is on for a per-user override", async () => {
    findUnique.mockResolvedValueOnce({
      enabled: false,
      overrides: [{ enabled: true }],
    });
    expect(await dailyAgentScreenEnabled("u-on")).toBe(true);
  });
});
