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
const person = (id: string, joined: number, seen: number | null) => ({
  id,
  createdAt: ago(joined),
  lastActiveAt: seen === null ? null : ago(seen),
});
const facts = (
  connected: [string, Date | null][],
  dailyAgent: string[] = []
) => ({ connected: new Map(connected), dailyAgent: new Set(dailyAgent) });

const people = [
  person("a1", 20, 1), // came back, AI busy
  person("a2", 20, 19), // the AI works, the person has not been here
  person("a3", 10, 2),
  person("b1", 20, 20),
  person("b2", 20, 5),
  person("b3", 10, 9),
  person("b4", 2, 1), // too new for either day
];

describe("computeAssistant", () => {
  it("compares the two groups and keeps visits and calls apart", () => {
    const result = computeAssistant(
      people,
      facts(
        [
          ["a1", ago(1)],
          ["a2", ago(3)],
          ["a3", null],
          ["somebody-else", ago(1)],
        ],
        ["a2", "somebody-else"]
      ),
      NOW
    );
    expect(result).toMatchObject({
      connectedAssistant: { people: 3, outOf: 7 },
      dailyAgentSetUp: { people: 1, outOf: 7 },
      last7Days: { visited: 2, called: 2, calledOnly: 1 },
      cameBack: {
        connected: [
          { day: 7, people: 2, outOf: 3 },
          { day: 14, people: 1, outOf: 2 },
        ],
        others: [
          { day: 7, people: 1, outOf: 3 },
          { day: 14, people: 1, outOf: 2 },
        ],
      },
    });
    expect(JSON.stringify(result)).not.toMatch(/a1|b1|somebody/);
  });

  it("does not split a group of one or two", () => {
    const result = computeAssistant(
      people,
      facts([
        ["a1", ago(1)],
        ["a2", ago(3)],
      ]),
      NOW
    );
    expect(result.connectedAssistant.people).toBe(2);
    expect(result.cameBack).toBeNull();
    expect(result.warnings.at(-1)).toMatch(/fewer than 3/);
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
      { userId: "u3", token: { lastUsedAt: ago(6) } },
    ]);
    db.agentAction.groupBy.mockResolvedValueOnce([
      { userId: "u2", _max: { createdAt: ago(8) } },
      { userId: "u4", _max: { createdAt: ago(40) } },
    ]);
    db.hubRecurrence.findMany.mockResolvedValueOnce([{ userId: "u1" }]);
    const result = await assistantFacts(["u1", "u2", "u3", "u4"]);
    expect([...result.connected]).toEqual([
      ["u1", ago(2)],
      ["u2", ago(8)],
      ["u3", ago(4)],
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
