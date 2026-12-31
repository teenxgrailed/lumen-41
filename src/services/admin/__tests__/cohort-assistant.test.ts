import {
  assistantFacts,
  computeAssistant,
} from "@/services/admin/cohort-assistant";

import { prisma } from "@/lib/prisma";

jest.mock("@/lib/prisma", () => ({
  prisma: {
    oAuthToken: { groupBy: jest.fn(async () => []) },
    personalApiToken: { groupBy: jest.fn(async () => []) },
    connectorSettings: { findMany: jest.fn(async () => []) },
    hubAgent: { findMany: jest.fn(async () => []) },
    agentAction: { groupBy: jest.fn(async () => []) },
    hubRecurrence: { findMany: jest.fn(async () => []) },
  },
}));

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-31T12:00:00Z");
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const person = (
  id: string,
  joined: number,
  seen: number | null,
  onboarded = true
) => ({
  id,
  createdAt: ago(joined),
  lastActiveAt: seen === null ? null : ago(seen),
  onboardingCompletedAt: onboarded ? ago(joined) : null,
});
const facts = (
  connected: [string, Date | null][],
  dailyAgent: string[] = []
) => ({ connected: new Map(connected), dailyAgent: new Set(dailyAgent) });

const connectedPeople = [
  person("a1", 20, 1), // came back, AI busy
  person("a2", 20, 19), // the AI works, the person has not been here
  person("a3", 10, 2),
  person("a4", 90, 1), // too old to compare: others like it may be forgotten
];
const others = [
  person("b1", 20, 20),
  person("b2", 20, 5),
  person("b3", 16, 15),
  person("b4", 2, 1), // too new for either day
  person("b5", 20, 20, false), // never got in, could not connect
  person("b6", 90, 1),
];
const ALL: [string, Date | null][] = [
  ["a1", ago(1)],
  ["a2", ago(3)],
  ["a3", null],
  ["a4", ago(30)],
  ["somebody-else", ago(1)],
];

describe("computeAssistant", () => {
  it("compares like with like and keeps visits and calls apart", () => {
    const result = computeAssistant(
      [...connectedPeople, ...others],
      facts(ALL, ["a2", "somebody-else"]),
      NOW
    );
    expect(result).toMatchObject({
      connectedAssistant: { people: 4, outOf: 10 },
      dailyAgentSetUp: { people: 1, outOf: 10 },
      last7Days: { visited: 3, called: 2, calledOnly: 1 },
      // Day 14 would rest on two connected people, so it is left out.
      cameBack: {
        connected: [{ day: 7, people: 2, outOf: 3 }],
        others: [{ day: 7, people: 1, outOf: 3 }],
      },
    });
    expect(result.warnings.at(-1)).toMatch(/fewer than 3/);
    expect(JSON.stringify(result)).not.toMatch(/a1|b1|somebody/);
  });

  it("shows both days once each has three people on both sides", () => {
    const result = computeAssistant(
      [...connectedPeople, person("a5", 15, 0), ...others],
      facts([...ALL, ["a5", null]]),
      NOW
    );
    expect(result.cameBack?.connected).toEqual([
      { day: 7, people: 3, outOf: 4 },
      { day: 14, people: 2, outOf: 3 },
    ]);
    expect(result.cameBack?.others.map((row) => row.day)).toEqual([7, 14]);
  });

  it("does not split a group of one or two", () => {
    const result = computeAssistant(
      [...connectedPeople.slice(0, 2), ...others],
      facts(ALL),
      NOW
    );
    expect(result.connectedAssistant.people).toBe(2);
    expect(result.cameBack).toBeNull();
  });

  it("answers an empty cohort", () => {
    expect(computeAssistant([], facts([]), NOW)).toMatchObject({
      connectedAssistant: { people: 0, outOf: 0 },
      cameBack: null,
    });
  });
});

describe("assistantFacts", () => {
  const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

  it("takes the latest call over every way in", async () => {
    db.oAuthToken.groupBy.mockResolvedValueOnce([
      { userId: "u1", _max: { lastUsedAt: ago(9) } },
      { userId: "u2", _max: { lastUsedAt: null } },
    ]);
    db.personalApiToken.groupBy.mockResolvedValueOnce([
      { userId: "u1", _max: { lastUsedAt: ago(2) } },
    ]);
    db.connectorSettings.findMany.mockResolvedValueOnce([
      { userId: "u3", tokenLastUsedAt: ago(4) },
    ]);
    db.hubAgent.findMany.mockResolvedValueOnce([
      { userId: "u3", lastSeenAt: ago(1), token: { lastUsedAt: ago(6) } },
      { userId: "u5", lastSeenAt: ago(70), token: null },
    ]);
    db.agentAction.groupBy.mockResolvedValueOnce([
      { userId: "u2", _max: { createdAt: ago(8) } },
      { userId: "u4", _max: { createdAt: ago(40) } },
    ]);
    db.hubRecurrence.findMany.mockResolvedValueOnce([{ userId: "u1" }]);
    const result = await assistantFacts(["u1", "u2", "u3", "u4", "u5"]);
    expect([...result.connected]).toEqual([
      ["u1", ago(2)],
      ["u2", ago(8)],
      ["u3", ago(4)],
      ["u5", ago(70)],
      ["u4", ago(40)],
    ]);
    expect([...result.dailyAgent]).toEqual(["u1"]);
  });

  it("does not take a sign-in without Needt scopes for an assistant", async () => {
    await assistantFacts(["u1"]);
    expect(db.oAuthToken.groupBy.mock.calls.at(-1)[0].where).toEqual({
      userId: { in: ["u1"] },
      scope: { contains: "needt." },
    });
  });

  it("reads nothing for nobody", async () => {
    jest.clearAllMocks();
    expect((await assistantFacts([])).connected.size).toBe(0);
    expect(db.oAuthToken.groupBy).not.toHaveBeenCalled();
  });
});
