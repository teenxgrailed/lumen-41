import { getEmailProgramSettings } from "@/lib/email/program-settings";
import { prisma } from "@/lib/prisma";

import { loadPeople } from "../people";
import { readTrialReminderCutoff } from "../trial-cutoff";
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
jest.mock("../trial-cutoff", () => ({ readTrialReminderCutoff: jest.fn() }));

const NOW = TUESDAY_10_UTC;
const SINCE = daysBefore(NOW, 8);

/** A trial that started after the cut-off unless `trial` says otherwise. */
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
      startedAt: daysBefore(NOW, 7),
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
  options: {
    footer?: boolean;
    rows?: unknown[];
    off?: string[];
    cutoff?: { flagOn: boolean; since: Date | null };
  } = {}
) {
  jest
    .mocked(readTrialReminderCutoff)
    .mockResolvedValue(options.cutoff ?? { flagOn: true, since: SINCE });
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

it("splits running trials by what would happen to them", async () => {
  const preferences = makePerson().preferences;
  arrange(
    [
      person("aaa", 3), // due now
      person("bbb", 7), // eligible, due in four days
      person("old", 3, {}, { startedAt: daysBefore(SINCE, 1) }),
      person("sup", 3, { suppressed: true }),
      person("uns", 7, {
        preferences: {
          ...preferences,
          categories: { ...preferences.categories, offers: false },
        },
      }),
      person("leg", 3, {}, { legacyThreeDaySentAt: daysBefore(NOW, 1) }),
      person("got", 3),
      person("pay", 3, { paid: true }),
      person("all", 3, { flagOn: true }),
    ],
    {
      rows: [
        {
          userId: "got",
          ruleKey: "trial-ending-3d",
          dedupeKey: "",
          status: "sent",
        },
      ],
    }
  );

  await expect(planTrialReminders(NOW)).resolves.toEqual({
    footerNameAndAddressSet: true,
    cutOff: SINCE.toISOString(),
    cutOffFrom: "flag turned on",
    runningTrials: 9,
    eligible: 2,
    eligibleDueWithin24Hours: 1,
    skippedTooOld: 1,
    skippedSuppressedOrUnsubscribed: 2,
    alreadyMailed: 2,
    onTheWholeEmailProgramme: 1,
    skippedOther: { "paid-already": 1 },
  });
});

it("asks only for trials that have not ended", async () => {
  arrange([]);
  await planTrialReminders(NOW);
  expect(prisma.user.findMany).toHaveBeenCalledWith({
    where: { trialGrant: { endsAt: { gt: NOW } } },
    select: { id: true },
  });
});

it("counts every running trial as too old before the flag is on", async () => {
  arrange([person("aaa", 3), person("bbb", 7)], {
    cutoff: { flagOn: false, since: null },
  });
  const plan = await planTrialReminders(NOW);
  expect(plan.cutOff).toBe(NOW.toISOString());
  expect(plan.cutOffFrom).toBe("this run (the flag is off)");
  expect(plan.skippedTooOld).toBe(2);
  expect(plan.eligible).toBe(0);
});

it("reaches nobody when the flag is on with no cut-off stored", async () => {
  arrange([person("aaa", 3)], { cutoff: { flagOn: true, since: null } });
  const plan = await planTrialReminders(NOW);
  expect(plan.cutOff).toBeNull();
  expect(plan.cutOffFrom).toBe("none stored: nobody gets a mail");
  expect(plan.skippedTooOld).toBe(1);
  expect(plan.eligible).toBe(0);
});

it("says when the footer is unset", async () => {
  arrange([person("aaa", 3)], { footer: false });
  const plan = await planTrialReminders(NOW);
  expect(plan.footerNameAndAddressSet).toBe(false);
});

it("leaves out people whose own override is off", async () => {
  arrange([person("aaa", 3), person("bbb", 3)], { off: ["bbb"] });
  const plan = await planTrialReminders(NOW);
  expect(plan.eligible).toBe(1);
  expect(plan.skippedOther).toEqual({ "switched-off-for-them": 1 });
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
  expect(plan.alreadyMailed).toBe(0);
  expect(plan.skippedOther).toEqual({ "handled-before": 1 });
});

it("prints no address, name or id", async () => {
  arrange([person("usr-secret", 3), person("usr-other", 2, { paid: true })]);
  const printed = JSON.stringify(await planTrialReminders(NOW));
  expect(printed).not.toMatch(/usr-|@|Name usr|Example Operator|Street/);
});
