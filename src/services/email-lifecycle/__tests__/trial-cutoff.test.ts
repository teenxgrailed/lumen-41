import { prisma } from "@/lib/prisma";

import { readTrialReminderCutoff } from "../trial-cutoff";

jest.mock("@/lib/prisma", () => ({
  prisma: {
    featureFlag: { findUnique: jest.fn() },
    featureFlagChange: { findMany: jest.fn() },
  },
}));

const at = (day: number) => new Date(Date.UTC(2026, 11, day));
const turnedOn = (day: number) => ({
  before: { enabled: false, rolloutPercentage: 0 },
  after: { enabled: true, rolloutPercentage: 100 },
  createdAt: at(day),
});
const turnedOff = (day: number) => ({
  before: { enabled: true, rolloutPercentage: 100 },
  after: { enabled: false, rolloutPercentage: 100 },
  createdAt: at(day),
});

/** `changes` newest first, as the query asks for them. */
function arrange(enabled: boolean | null, changes: unknown[] = []) {
  jest
    .mocked(prisma.featureFlag.findUnique)
    .mockResolvedValue((enabled === null ? null : { enabled }) as never);
  jest
    .mocked(prisma.featureFlagChange.findMany)
    .mockResolvedValue(changes as never);
}

beforeEach(() => jest.clearAllMocks());

it("is the moment the flag was last turned on", async () => {
  arrange(true, [
    // A rollout edit and a person's override are not a turn-on.
    {
      before: { enabled: true, rolloutPercentage: 10 },
      after: { enabled: true, rolloutPercentage: 100 },
      createdAt: at(20),
    },
    {
      before: { override: null },
      after: { override: { enabled: true } },
      createdAt: at(18),
    },
    turnedOn(15),
    turnedOff(10),
    turnedOn(5),
  ]);
  await expect(readTrialReminderCutoff()).resolves.toEqual({
    flagOn: true,
    since: at(15),
  });
});

it.each([
  ["no flag row", null, []],
  ["the flag off", false, [turnedOn(5)]],
  ["no record of the turn-on", true, []],
  ["a last record that switched it off", true, [turnedOff(10), turnedOn(5)]],
])("has no cut-off with %s", async (_name, enabled, changes) => {
  arrange(enabled, changes);
  await expect(readTrialReminderCutoff()).resolves.toEqual({
    flagOn: enabled === true,
    since: null,
  });
});
