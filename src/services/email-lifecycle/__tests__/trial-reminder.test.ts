/**
 * The `trial_ending_email` flag: the trial-ending reminder on its own, with
 * the rest of the programme off. The real `decide`, rules and templates run;
 * only the database and Resend are mocked.
 */
import { EmailService } from "@/lib/email/email-service";
import { isCategoryEnabled } from "@/lib/email/preferences";
import { getEmailProgramSettings } from "@/lib/email/program-settings";
import { prisma } from "@/lib/prisma";

import { candidateIds } from "../candidates";
import { runEmailSweep } from "../engine";
import { loadPeople } from "../people";
import { OPTIONAL_RULE_KEYS } from "../rules";
import type { Person } from "../types";
import { TUESDAY_10_UTC, daysAfter, daysBefore, makePerson } from "./helpers";

jest.mock("@/lib/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    emailSend: {
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      upsert: jest.fn(),
    },
    trialGrant: { updateMany: jest.fn() },
    task: { count: jest.fn() },
    habitCompletion: { count: jest.fn() },
  },
}));
jest.mock("@/lib/email/email-service", () => ({
  EmailService: { sendEmail: jest.fn() },
}));
jest.mock("@/lib/email/preferences", () => ({
  isCategoryEnabled: jest.fn(),
  switchOffAllOptional: jest.fn(),
}));
jest.mock("@/lib/email/program-settings", () => ({
  getEmailProgramSettings: jest.fn(),
}));
jest.mock("../candidates", () => ({ candidateIds: jest.fn() }));
jest.mock("../people", () => ({ loadPeople: jest.fn() }));

const NOW = TUESDAY_10_UTC;
/** The flag was turned on 12 days ago; the trials here started a day later. */
const SINCE = daysBefore(NOW, 12);
const FOOTER = { name: "Example Operator", address: "1 Example Street" };
const sendEmail = jest.mocked(EmailService.sendEmail);

/** A verified Free person, three days from the end, with only the new flag. */
function trialPerson(
  patch: Partial<Person> = {},
  trial: Partial<NonNullable<Person["trial"]>> = {}
): Person {
  return makePerson({
    flagOn: false,
    trialReminderOn: true,
    trialReminderSince: SINCE,
    lastActiveAt: daysBefore(NOW, 20),
    trial: {
      startedAt: daysBefore(NOW, 11),
      endsAt: daysAfter(NOW, 3),
      legacyThreeDaySentAt: null,
      legacyEndedSentAt: null,
      ...trial,
    },
    ...patch,
  });
}

function footer(value: typeof FOOTER | null) {
  jest.mocked(getEmailProgramSettings).mockResolvedValue({
    footer: value,
    footerMissing: value ? [] : ["name", "address"],
    promoCode: "SAVE20",
    trackingEndsAt: null,
  });
}

async function sweep(person: Person, now: Date = NOW) {
  jest.mocked(loadPeople).mockResolvedValue(new Map([[person.userId, person]]));
  return runEmailSweep({ now, dryRun: false });
}

const sentRow = (ruleKey: string) => ({
  id: "r0",
  userId: "user-1",
  ruleKey,
  dedupeKey: "",
  status: "sent",
  deferUntil: null,
  attempts: 1,
  claimedAt: daysBefore(NOW, 1),
  updatedAt: daysBefore(NOW, 1),
});

beforeEach(() => {
  jest.clearAllMocks();
  footer(FOOTER);
  /* Every rule offers the person as a candidate, so only the flag holds the
     other mails back. */
  jest.mocked(candidateIds).mockResolvedValue(["user-1"]);
  jest.mocked(prisma.emailSend.findMany).mockResolvedValue([]);
  jest.mocked(prisma.emailSend.create).mockResolvedValue({ id: "r1" } as never);
  jest.mocked(isCategoryEnabled).mockResolvedValue(true);
  sendEmail.mockResolvedValue({ jobId: "re_1" });
});

function expectNothingSent() {
  expect(sendEmail).not.toHaveBeenCalled();
  expect(prisma.emailSend.create).not.toHaveBeenCalled();
  expect(prisma.trialGrant.updateMany).not.toHaveBeenCalled();
}

describe("with the flag off", () => {
  it("sends nothing and writes nothing", async () => {
    await sweep(trialPerson({ trialReminderOn: false }));
    expectNothingSent();
    expect(prisma.emailSend.upsert).not.toHaveBeenCalled();
    expect(prisma.emailSend.updateMany).not.toHaveBeenCalled();
  });
});

describe("the age limit", () => {
  it("mails nothing for a trial that started a day before the cut-off", async () => {
    await sweep(trialPerson({}, { startedAt: daysBefore(SINCE, 1) }));
    expectNothingSent();
    expect(prisma.emailSend.upsert).not.toHaveBeenCalled();
  });

  it.each([
    ["at the cut-off", SINCE],
    ["after it", daysAfter(SINCE, 1)],
  ])("mails a trial that started %s exactly once", async (_name, startedAt) => {
    const person = trialPerson({}, { startedAt });
    await sweep(person);
    jest
      .mocked(prisma.emailSend.findMany)
      .mockResolvedValue([
        { ...sentRow("trial-ending-3d"), reason: "trial-reminder-only" },
      ] as never);
    await sweep(person, daysAfter(NOW, 1));
    await sweep(person, daysAfter(NOW, 2));
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("mails nobody when no cut-off is stored", async () => {
    await sweep(trialPerson({ trialReminderSince: null }));
    await sweep(trialPerson({ trialReminderSince: undefined }));
    expectNothingSent();
  });
});

describe("what the mail says", () => {
  const mail = () => jest.mocked(sendEmail).mock.calls[0]?.[0];

  it("says 3 days only when the calendar does, not by rounding hours up", async () => {
    // Tuesday 10:00 to Thursday 23:00 is 2.5 days, but two on the calendar.
    await sweep(trialPerson({}, { endsAt: new Date("2026-11-05T23:00:00Z") }));
    expect(mail()?.subject).toBe("Your Pro trial ends on 5 November 2026");
  });

  it("counts the calendar days in the person's time zone", async () => {
    // 23:00 UTC on Thursday is already Friday in Zurich: three days.
    await sweep(
      trialPerson(
        { timeZone: "Europe/Zurich" },
        { endsAt: new Date("2026-11-05T23:00:00Z") }
      )
    );
    expect(mail()?.subject).toBe("Your Pro trial ends in 3 days");
  });

  it("states only the published price", async () => {
    await sweep(trialPerson());
    expect(mail()?.text).toContain(
      "Pro is $7 a month or $59 a year, plus VAT or sales tax where it applies."
    );
    expect(mail()?.text).not.toMatch(/early/i);
  });
});

describe("with the flag on", () => {
  it("sends the trial reminder and no other optional mail", async () => {
    const summary = await sweep(trialPerson());
    expect(OPTIONAL_RULE_KEYS.length).toBeGreaterThan(1);
    expect(summary.sent).toBe(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(prisma.emailSend.create).toHaveBeenCalledTimes(1);
    expect(prisma.emailSend.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ ruleKey: "trial-ending-3d" }),
      })
    );
    // The other rules leave no trace either.
    expect(prisma.emailSend.upsert).not.toHaveBeenCalled();
  });

  it("is commercial mail with an unsubscribe link and the postal address", async () => {
    await sweep(trialPerson());
    const mail = sendEmail.mock.calls[0][0];
    expect(mail.commercial).toBe(true);
    expect(mail.unsubscribeUrl).toContain("/api/email/unsubscribe?t=");
    expect(mail.html).toContain(FOOTER.address);
    expect(mail.text).toContain(FOOTER.address);
    expect(mail.subject).toBe("Your Pro trial ends in 3 days");
  });

  it("sends nothing while the footer name and address are unset", async () => {
    footer(null);
    await sweep(trialPerson());
    expectNothingSent();
  });

  it("names the date when less than three days are left", async () => {
    await sweep(trialPerson({}, { endsAt: daysAfter(NOW, 1) }));
    expect(sendEmail.mock.calls[0][0].subject).toBe(
      "Your Pro trial ends on 4 November 2026"
    );
  });

  it("marks the grant, so the older sender never mails it again", async () => {
    await sweep(trialPerson());
    for (const field of ["day11SentAt", "day14SentAt"]) {
      expect(prisma.trialGrant.updateMany).toHaveBeenCalledWith({
        where: { userId: "user-1", [field]: null },
        data: { [field]: expect.any(Date) },
      });
    }
  });

  it("sends no ends-today mail if the whole programme is turned on later", async () => {
    await sweep(trialPerson());
    expect(prisma.emailSend.update).toHaveBeenCalledWith({
      where: { id: "r1" },
      data: expect.objectContaining({
        status: "sent",
        reason: "trial-reminder-only",
      }),
    });

    sendEmail.mockClear();
    jest
      .mocked(prisma.emailSend.findMany)
      .mockResolvedValue([
        { ...sentRow("trial-ending-3d"), reason: "trial-reminder-only" },
      ] as never);
    await sweep(
      trialPerson(
        { flagOn: true, lastActiveAt: null, verifiedAt: daysBefore(NOW, 40) },
        { endsAt: new Date("2026-11-03T20:00:00.000Z") }
      )
    );
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("retries with the same idempotency key, so a lost reply cannot double", async () => {
    jest.mocked(prisma.emailSend.findMany).mockResolvedValue([
      {
        ...sentRow("trial-ending-3d"),
        status: "failed",
        attempts: 1,
      },
    ] as never);
    jest.mocked(prisma.emailSend.updateMany).mockResolvedValue({ count: 1 });
    await sweep(trialPerson());
    expect(sendEmail.mock.calls[0][0].idempotencyKey).toBe("r0:1");
  });

  it("marks the grant before the row says sent", async () => {
    await sweep(trialPerson());
    const mark = jest.mocked(prisma.trialGrant.updateMany).mock
      .invocationCallOrder[0];
    const record = jest.mocked(prisma.emailSend.update).mock
      .invocationCallOrder[0];
    expect(mark).toBeLessThan(record);
  });

  it("names the date as the person's own calendar has it", async () => {
    // 5 November 03:00 UTC is the evening of 4 November in New York.
    await sweep(
      trialPerson(
        { timeZone: "America/New_York" },
        { endsAt: new Date("2026-11-05T03:00:00.000Z") }
      ),
      new Date("2026-11-03T15:00:00.000Z")
    );
    const mail = sendEmail.mock.calls[0][0];
    expect(mail.subject).toBe("Your Pro trial ends on 4 November 2026");
    expect(mail.text).toContain("ends on 4 November 2026");
    expect(mail.text).not.toContain("5 November");
  });

  it("marks nothing when the mail did not go out", async () => {
    sendEmail.mockRejectedValue(new Error("Resend API error"));
    await sweep(trialPerson());
    expect(prisma.trialGrant.updateMany).not.toHaveBeenCalled();
  });

  it("never mails a trial that already ended", async () => {
    await sweep(trialPerson({}, { endsAt: daysBefore(NOW, 1) }));
    expect(sendEmail).not.toHaveBeenCalled();
    await sweep(trialPerson({}, { endsAt: NOW }));
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it.each([
    ["the older 3-day mail", { legacyThreeDaySentAt: daysBefore(NOW, 1) }],
    ["the older ended mail", { legacyEndedSentAt: daysBefore(NOW, 1) }],
  ])("sends no second mail after %s", async (_name, trial) => {
    await sweep(trialPerson({}, trial));
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it.each(["trial-ending-3d", "trial-ending-0d"])(
    "sends no second mail after a sent %s",
    async (ruleKey) => {
      jest
        .mocked(prisma.emailSend.findMany)
        .mockResolvedValue([sentRow(ruleKey)] as never);
      await sweep(trialPerson());
      expect(sendEmail).not.toHaveBeenCalled();
    }
  );

  it("sends no ends-today mail after the reminder", async () => {
    jest
      .mocked(prisma.emailSend.findMany)
      .mockResolvedValue([sentRow("trial-ending-3d")] as never);
    await sweep(
      trialPerson({}, { endsAt: new Date("2026-11-03T20:00:00.000Z") })
    );
    expect(sendEmail).not.toHaveBeenCalled();
  });

  const preferences = makePerson().preferences;
  it.each<[string, Partial<Person>]>([
    ["a suppressed address", { suppressed: true }],
    [
      "offers switched off",
      {
        preferences: {
          ...preferences,
          categories: { ...preferences.categories, offers: false },
        },
      },
    ],
    [
      "email notifications off",
      { preferences: { ...preferences, paused: true } },
    ],
    ["an unverified address", { verifiedAt: null }],
    ["a paid plan", { paid: true }],
    ["a gift running", { gift: { endsAt: daysAfter(NOW, 30) } }],
    ["a scheduled deletion", { deleting: true }],
    ["a sandbox account", { sandbox: true }],
  ])("does not mail someone with %s", async (_name, patch) => {
    await sweep(trialPerson(patch));
    expect(sendEmail).not.toHaveBeenCalled();
    expect(prisma.trialGrant.updateMany).not.toHaveBeenCalled();
  });

  it("leaves a person on the whole programme exactly as before", async () => {
    await sweep(trialPerson({ flagOn: true }, { endsAt: daysAfter(NOW, 1) }));
    expect(sendEmail.mock.calls.map((call) => call[0].subject)).toContain(
      "Your Pro trial ends in 3 days"
    );
    expect(prisma.trialGrant.updateMany).not.toHaveBeenCalled();
  });
});
