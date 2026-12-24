import { TRIAL_ENDING_EMAIL } from "@/lib/feature-flags-keys";
import { prisma } from "@/lib/prisma";

import { flagStates, loadPeople } from "../people";

jest.mock("@/lib/prisma", () => ({
  prisma: {
    featureFlag: { findUnique: jest.fn() },
    featureFlagChange: { findMany: jest.fn() },
    user: { findMany: jest.fn() },
    emailSuppression: { findMany: jest.fn() },
    task: { groupBy: jest.fn() },
    calendarFeed: { groupBy: jest.fn() },
    emailSend: { groupBy: jest.fn() },
  },
}));

const NOW = new Date("2026-11-03T10:00:00.000Z");

/** Only the new flag has a row, and it is on for everybody. */
function onlyTrialFlag(enabled: boolean) {
  jest
    .mocked(prisma.featureFlag.findUnique)
    .mockImplementation(((args: { where: { key: string } }) =>
      Promise.resolve(
        args.where.key === TRIAL_ENDING_EMAIL
          ? { enabled, rolloutPercentage: 100, overrides: [] }
          : null
      )) as never);
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(prisma.user.findMany).mockResolvedValue([
    {
      id: "user-1",
      email: "person@example.com",
      name: null,
      emailVerified: NOW,
      createdAt: NOW,
      lastActiveAt: null,
      sandboxKind: null,
      emailFewer: false,
      commercialEmailsOptOutAt: null,
      deletionRequest: null,
      emailPreferences: [],
      notificationSettings: null,
      userSettings: null,
      subscription: null,
      trialGrant: {
        startedAt: NOW,
        endsAt: NOW,
        day11SentAt: null,
        day14SentAt: NOW,
      },
      proGifts: [],
    },
  ] as never);
  jest
    .mocked(prisma.featureFlagChange.findMany)
    .mockResolvedValue([
      { before: { enabled: false }, after: { enabled: true }, createdAt: NOW },
    ] as never);
  jest.mocked(prisma.emailSuppression.findMany).mockResolvedValue([]);
  for (const table of [prisma.task, prisma.calendarFeed, prisma.emailSend]) {
    jest.mocked(table.groupBy).mockResolvedValue([] as never);
  }
});

it("reads a flag with no row as off", async () => {
  jest.mocked(prisma.featureFlag.findUnique).mockResolvedValue(null);
  const states = await flagStates(["user-1"], TRIAL_ENDING_EMAIL);
  expect(states.get("user-1")).toBe(false);
});

it("keeps the two flags apart", async () => {
  onlyTrialFlag(true);
  const person = (await loadPeople(["user-1"], NOW)).get("user-1");
  expect(person?.flagOn).toBe(false);
  expect(person?.trialReminderOn).toBe(true);
  expect(person?.trial?.legacyEndedSentAt).toEqual(NOW);
  expect(person?.trialReminderSince).toEqual(NOW);
});

it("is off for the person while the new flag is off", async () => {
  onlyTrialFlag(false);
  const person = (await loadPeople(["user-1"], NOW)).get("user-1");
  expect(person?.trialReminderOn).toBe(false);
  // The off flag costs no history read.
  expect(prisma.featureFlagChange.findMany).not.toHaveBeenCalled();
});
