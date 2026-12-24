import { getEmailProgramSettings } from "@/lib/email/program-settings";
import { prisma } from "@/lib/prisma";

import { loadPeople } from "../people";
import { planTrialReminders } from "../trial-reminder-plan";
import type { Person } from "../types";
import { TUESDAY_10_UTC, daysAfter, daysBefore, makePerson } from "./helpers";

jest.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findMany: jest.fn() },
    emailSend: { findMany: jest.fn() },
    featureFlagOverride: { findMany: jest.fn() },
  },
}));
jest.mock("@/lib/email/program-settings", () => ({
  getEmailProgramSettings: jest.fn(),
}));
jest.mock("../people", () => ({ loadPeople: jest.fn() }));

const NOW = TUESDAY_10_UTC;

function person(
  userId: string,
  endsInDays: number,
  patch: Partial<Person> = {},
  trial: Partial<NonNullable<Person["trial"]>> = {}
): Person {
  return makePerson({
    userId,
    email: `${userId}@example.com`,
    name: `Name ${userId}`,
    flagOn: false,
    trialReminderOn: false,
    trial: {
      startedAt: daysBefore(NOW, 10),
      endsAt: daysAfter(NOW, endsInDays),
      legacyThreeDaySentAt: null,
      legacyEndedSentAt: null,
      ...trial,
    },
    ...patch,
  });
}

function arrange(
  people: Person[],
  options: { footer?: boolean; rows?: unknown[]; off?: string[] } = {}
) {
  jest
    .mocked(prisma.featureFlagOverride.findMany)
    .mockResolvedValue(
      (options.off ?? []).map((userId) => ({ userId })) as never
    );
  jest
    .mocked(prisma.user.findMany)
    .mockResolvedValue(people.map((each) => ({ id: each.userId })) as never);
  jest
    .mocked(loadPeople)
    .mockResolvedValue(new Map(people.map((each) => [each.userId, each])));
  jest
    .mocked(prisma.emailSend.findMany)
    .mockResolvedValue((options.rows ?? []) as never);
  jest.mocked(getEmailProgramSettings).mockResolvedValue({
    footer:
      options.footer === false
        ? null
        : { name: "Example Operator", address: "1 Example Street" },
    footerMissing: [],
    promoCode: null,
    trackingEndsAt: null,
  });
}

beforeEach(() => jest.clearAllMocks());

it("counts who would get the reminder in the first 24 hours", async () => {
  arrange(
    [
      person("aaa", 3), // due now
      person("bbb", 3.5), // due in 12 hours
      person("ccc", 1), // a day left: named date
      person("ddd", 2.5, { suppressed: true }),
      person("eee", 2.5, {}, { legacyThreeDaySentAt: daysBefore(NOW, 1) }),
      person("fff", 2.5, { flagOn: true }),
      person("ggg", 2.5),
    ],
    {
      rows: [
        {
          userId: "ggg",
          ruleKey: "trial-ending-0d",
          dedupeKey: "",
          status: "sent",
        },
      ],
    }
  );

  const plan = await planTrialReminders(NOW);

  expect(plan).toEqual({
    windowHours: 24,
    footerNameAndAddressSet: true,
    trialsEndingWithin4Days: 7,
    wouldReceiveIfFooterSet: {
      total: 3,
      subjectEndsInThreeDays: 2,
      subjectNamesTheDate: 1,
    },
    wouldReceiveAsConfiguredNow: 3,
    notDueWithin24Hours: 0,
    onTheWholeEmailProgramme: 1,
    notReceiving: { suppressed: 1, "legacy-sent": 1, "already-mailed": 1 },
  });
});

it("asks only for trials that have not ended", async () => {
  arrange([]);
  await planTrialReminders(NOW);
  expect(prisma.user.findMany).toHaveBeenCalledWith({
    where: { trialGrant: { endsAt: { gt: NOW, lte: daysAfter(NOW, 4) } } },
    select: { id: true },
  });
});

it("reports nobody as configured while the footer is unset", async () => {
  arrange([person("aaa", 3)], { footer: false });
  const plan = await planTrialReminders(NOW);
  expect(plan.footerNameAndAddressSet).toBe(false);
  expect(plan.wouldReceiveAsConfiguredNow).toBe(0);
  expect(plan.wouldReceiveIfFooterSet.total).toBe(1);
});

it("leaves out people whose own override is off", async () => {
  arrange([person("aaa", 3), person("bbb", 3)], { off: ["bbb"] });
  const plan = await planTrialReminders(NOW);
  expect(plan.wouldReceiveIfFooterSet.total).toBe(1);
  expect(plan.notReceiving).toEqual({ "switched-off-for-them": 1 });
});

it("does not call a skipped row a mail", async () => {
  arrange([person("aaa", 3)], {
    rows: [
      {
        userId: "aaa",
        ruleKey: "trial-ending-3d",
        dedupeKey: "",
        status: "skipped",
      },
    ],
  });
  const plan = await planTrialReminders(NOW);
  expect(plan.notReceiving).toEqual({ "handled-before": 1 });
});

it("prints no address, name or id", async () => {
  arrange([person("usr-secret", 3), person("usr-other", 2, { paid: true })]);
  const printed = JSON.stringify(await planTrialReminders(NOW));
  expect(printed).not.toMatch(/usr-|@|Name usr|Example Operator|Street/);
});
