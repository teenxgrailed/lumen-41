import { prisma } from "@/lib/prisma";

import { dayPlanEveningCovers } from "../evening-owner";

const state = { enabled: true };

jest.mock("@/lib/prisma", () => ({
  prisma: { planSettings: { findUnique: jest.fn() } },
}));
jest.mock("@/lib/feature-flags", () => ({
  dayPlanTouchesEnabled: async () => state.enabled,
}));

const find = (prisma as unknown as { planSettings: { findUnique: jest.Mock } })
  .planSettings.findUnique;

/** Zurich is UTC+1 in November: 20:00Z is 21:00 local. */
const at = (hhmmZ: string) => new Date(`2026-11-19T${hhmmZ}:00Z`);
const ZONE = "Europe/Zurich";

beforeEach(() => {
  state.enabled = true;
  find.mockReset().mockResolvedValue(null);
});

describe("dayPlanEveningCovers", () => {
  it("covers the evening while the touch window is open and unsent", async () => {
    // 21:05 local, default 21:00 time, nothing stored.
    await expect(dayPlanEveningCovers("u1", ZONE, at("20:05"))).resolves.toBe(
      true
    );
  });

  it("does not cover an evening whose touch comes later", async () => {
    // 20:05 local: the habit push keeps its say, the touch will skip habits it
    // already told about.
    await expect(dayPlanEveningCovers("u1", ZONE, at("19:05"))).resolves.toBe(
      false
    );
  });

  it("covers the rest of the evening once the touch went out", async () => {
    find.mockResolvedValue({
      eveningOn: true,
      eveningTime: "21:00",
      // Sent at 21:01 local.
      lastEveningAt: at("20:01"),
    });
    await expect(dayPlanEveningCovers("u1", ZONE, at("21:30"))).resolves.toBe(
      true
    );
  });

  it("does not count yesterday's touch, nor a closed window with nothing sent", async () => {
    find.mockResolvedValue({
      eveningOn: true,
      eveningTime: "21:00",
      lastEveningAt: new Date("2026-11-18T20:01:00Z"),
    });
    await expect(dayPlanEveningCovers("u1", ZONE, at("21:30"))).resolves.toBe(
      false
    );
  });

  it("follows a custom evening time", async () => {
    find.mockResolvedValue({
      eveningOn: true,
      eveningTime: "22:15",
      lastEveningAt: null,
    });
    await expect(dayPlanEveningCovers("u1", ZONE, at("20:05"))).resolves.toBe(
      false
    );
    await expect(dayPlanEveningCovers("u1", ZONE, at("21:20"))).resolves.toBe(
      true
    );
  });

  it("covers nothing when the touch is off, the flag is off or the zone is unknown", async () => {
    find.mockResolvedValue({
      eveningOn: false,
      eveningTime: "21:00",
      lastEveningAt: null,
    });
    await expect(dayPlanEveningCovers("u1", ZONE, at("20:05"))).resolves.toBe(
      false
    );
    find.mockResolvedValue(null);
    state.enabled = false;
    await expect(dayPlanEveningCovers("u1", ZONE, at("20:05"))).resolves.toBe(
      false
    );
    state.enabled = true;
    await expect(dayPlanEveningCovers("u1", null, at("20:05"))).resolves.toBe(
      false
    );
    await expect(
      dayPlanEveningCovers("u1", "Not/AZone", at("20:05"))
    ).resolves.toBe(false);
  });
});
