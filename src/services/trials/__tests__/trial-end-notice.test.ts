import { loadPeople } from "@/services/email-lifecycle/people";
import type { Person } from "@/services/email-lifecycle/types";

import { EmailService } from "@/lib/email/email-service";
import { getTrialEndTemplate } from "@/lib/email/templates/trial-end";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { prisma } from "@/lib/prisma";

import {
  TRIAL_END_RULE,
  noNoticeReason,
  noticeAt,
  planTrialEndNotices,
  processTrialEndNotices,
} from "../trial-end-notice";

jest.mock("@/lib/prisma", () => ({
  prisma: {
    trialGrant: { findMany: jest.fn(), updateMany: jest.fn() },
    subscription: { findMany: jest.fn() },
    emailSend: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
  },
}));
jest.mock("@/services/email-lifecycle/people", () => ({
  loadPeople: jest.fn(),
}));
jest.mock("@/lib/email/email-service", () => ({
  EmailService: { sendEmail: jest.fn() },
}));
jest.mock("@/lib/email/unsubscribe", () => ({
  unsubscribeUrl: (id: string, category: string) =>
    `https://use.needt.app/u?${id}=${category}`,
}));
jest.mock("@/lib/feature-flags", () => ({ isFeatureEnabled: jest.fn() }));
jest.mock("@/lib/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));

const HOUR = 60 * 60 * 1000;
const NOW = new Date("2027-01-01T11:00:00Z"); // noon in Zurich
const later = (hours: number) => new Date(NOW.getTime() + hours * HOUR);

const person = (over: Partial<Person> = {}, endsIn = 48): Person => ({
  userId: "u1",
  email: "adi@person.dev",
  name: "Adi Example",
  verifiedAt: later(-300),
  createdAt: later(-300),
  lastActiveAt: later(-200),
  sandbox: false,
  deleting: false,
  timeZone: "Europe/Zurich",
  quiet: null,
  preferences: {
    categories: { tips: true, offers: true, updates: true, recap: false },
    fewer: false,
    paused: false,
  },
  suppressed: false,
  flagOn: false,
  paid: false,
  trial: {
    startedAt: later(-288),
    endsAt: later(endsIn),
    legacyThreeDaySentAt: null,
  },
  gift: null,
  facts: {
    connectedCalendar: false,
    taskCount: 0,
    scheduledTaskCount: 0,
    lastMonthActivity: 0,
  },
  lastMarketingSentAt: null,
  ...over,
});

const db = prisma as unknown as {
  trialGrant: { findMany: jest.Mock; updateMany: jest.Mock };
  subscription: { findMany: jest.Mock };
  emailSend: Record<
    "findUnique" | "findMany" | "create" | "update" | "updateMany",
    jest.Mock
  >;
};
const send = EmailService.sendEmail as jest.Mock;
const flag = isFeatureEnabled as jest.Mock;

function trials(...people: Person[]) {
  db.trialGrant.findMany.mockResolvedValue(
    people.map(({ userId }) => ({ userId }))
  );
  (loadPeople as jest.Mock).mockImplementation(
    async (ids: string[]) =>
      new Map(
        people.filter((p) => ids.includes(p.userId)).map((p) => [p.userId, p])
      )
  );
}

beforeEach(() => {
  jest.resetAllMocks();
  flag.mockResolvedValue(true);
  send.mockResolvedValue({ jobId: "re_1" });
  db.subscription.findMany.mockResolvedValue([]);
  db.emailSend.findUnique.mockResolvedValue(null);
  db.emailSend.findMany.mockResolvedValue([]);
  db.emailSend.create.mockResolvedValue({ id: "s1" });
  db.emailSend.updateMany.mockResolvedValue({ count: 1 });
});

describe("the mail", () => {
  const mail = getTrialEndTemplate({
    name: "Adi",
    endsAt: new Date("2027-01-03T23:30:00Z"), // already 4 January in Zurich
    timeZone: "Europe/Zurich",
    unsubscribeUrl: "https://use.needt.app/u",
  });

  it("gives the date on the person's own clock and what happens", () => {
    expect(mail.subject).toBe("Your Needt trial ends on January 4");
    expect(mail.text).toContain("Hi Adi,");
    expect(mail.text).toContain("moves to Free by itself");
    expect(mail.text).toContain("Nothing is charged");
    expect(mail.text).toContain("up to 15 tasks a month");
  });

  it("sells nothing: no price, offer, button or link but the unsubscribe", () => {
    expect(mail.text).not.toMatch(
      /[$€]|% off|\bupgrade\b|choose pro|keep pro/i
    );
    expect(mail.text.match(/https?:\/\/\S+/g)).toEqual([
      "https://use.needt.app/u",
    ]);
  });

  it("says just Hi without a name", () => {
    const { text } = getTrialEndTemplate({
      name: null,
      endsAt: NOW,
      timeZone: "UTC",
      unsubscribeUrl: "https://use.needt.app/u",
    });
    expect(text).toContain("\nHi,\n");
  });
});

describe("who gets it", () => {
  it("a person whose trial is running", () => {
    expect(noNoticeReason(person(), NOW)).toBeNull();
  });

  it.each<[string, Partial<Person>]>([
    ["no-running-trial", { trial: null }],
    ["sandbox", { sandbox: true }],
    ["no-email", { email: null }],
    ["unverified", { verifiedAt: null }],
    ["deleting", { deleting: true }],
    ["suppressed", { suppressed: true }],
    ["paid", { paid: true }],
    ["gift", { gift: { endsAt: later(900) } }],
    ["email-programme", { flagOn: true }],
    [
      "email-paused",
      { preferences: { ...person().preferences, paused: true } },
    ],
    [
      "unsubscribed",
      {
        preferences: {
          ...person().preferences,
          categories: { ...person().preferences.categories, offers: false },
        },
      },
    ],
    [
      "already-mailed",
      { trial: { ...person().trial!, legacyThreeDaySentAt: later(-2) } },
    ],
  ])("not: %s", (reason, over) => {
    expect(noNoticeReason(person(over), NOW)).toBe(reason);
  });

  it("not once the trial is over", () => {
    expect(noNoticeReason(person({}, -1), NOW)).toBe("no-running-trial");
  });
});

describe("when it goes out", () => {
  it("three days before, or at once when less is left", () => {
    expect(noticeAt(person({}, 24 * 10), NOW)).toEqual(later(24 * 7));
    expect(noticeAt(person({}, 5), NOW)).toEqual(NOW);
  });

  it("waits for the morning at night, but never past the end", () => {
    const night = new Date("2027-01-01T23:00:00Z"); // midnight in Zurich
    const ends = (at: string) =>
      person({ trial: { ...person().trial!, endsAt: new Date(at) } });
    expect(noticeAt(ends("2027-01-03T12:00:00Z"), night)).toEqual(
      new Date("2027-01-02T08:00:00Z")
    );
    expect(noticeAt(ends("2027-01-02T09:00:00Z"), night)).toEqual(night);
  });
});

describe("sending", () => {
  it("does nothing while the flag is off", async () => {
    flag.mockResolvedValue(false);
    trials(person());
    expect(await processTrialEndNotices(NOW)).toEqual({ sent: 0, failed: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(db.emailSend.create).not.toHaveBeenCalled();
  });

  it("sends one service mail with an unsubscribe link and a reply address", async () => {
    trials(person());
    expect(await processTrialEndNotices(NOW)).toEqual({ sent: 1, failed: 0 });
    const mail = send.mock.calls[0][0];
    expect(mail).toMatchObject({
      to: "adi@person.dev",
      replyTo: "hello@needt.app",
      unsubscribeUrl: "https://use.needt.app/u?u1=offers",
      idempotencyKey: "trial-end:s1",
    });
    expect(mail.commercial).toBeUndefined();
    expect(mail.text).toContain("Hi Adi,");
    expect(db.emailSend.update).toHaveBeenCalledWith({
      where: { id: "s1" },
      data: { status: "sent", sentAt: NOW, resendId: "re_1" },
    });
    expect(db.trialGrant.updateMany).toHaveBeenCalledWith({
      where: { userId: "u1", day11SentAt: null },
      data: { day11SentAt: NOW },
    });
  });

  it.each([
    ["sent", { status: "sent" }],
    ["being sent", { status: "claimed", claimedAt: later(-0.1) }],
    ["failed a moment ago", { status: "failed", updatedAt: later(-0.5) }],
    ["failed three times", { status: "failed", attempts: 3 }],
  ])("not again when it was %s", async (_name, row) => {
    trials(person());
    db.emailSend.findUnique.mockResolvedValue({
      id: "s1",
      attempts: 1,
      claimedAt: null,
      updatedAt: later(-5),
      ...row,
    });
    await processTrialEndNotices(NOW);
    expect(send).not.toHaveBeenCalled();
  });

  it("does not send when another worker took the slot first", async () => {
    trials(person());
    db.emailSend.create.mockRejectedValue({ code: "P2002" });
    await processTrialEndNotices(NOW);
    expect(send).not.toHaveBeenCalled();
  });

  it("repeats a crashed or failed send under the same key, so a lost answer is no second mail", async () => {
    trials(person());
    const row = { id: "s1", attempts: 1, updatedAt: later(-5) };
    db.emailSend.findUnique.mockResolvedValue({
      ...row,
      status: "claimed",
      claimedAt: later(-5),
    });
    await processTrialEndNotices(NOW);
    db.emailSend.findUnique.mockResolvedValue({
      ...row,
      status: "failed",
      claimedAt: later(-5),
    });
    await processTrialEndNotices(NOW);
    expect(send.mock.calls.map(([mail]) => mail.idempotencyKey)).toEqual([
      "trial-end:s1",
      "trial-end:s1",
    ]);
  });

  it("goes on with the next person after a failure, and marks it", async () => {
    trials(person(), person({ userId: "u2", email: "two@person.dev" }));
    send.mockRejectedValueOnce(new Error("Resend is down"));
    expect(await processTrialEndNotices(NOW)).toEqual({ sent: 1, failed: 1 });
    expect(db.emailSend.updateMany).toHaveBeenCalledWith({
      where: { id: "s1", status: "claimed" },
      data: { status: "failed", reason: "send-error" },
    });
  });

  it("looks again after the claim: whoever paid or left meanwhile gets nothing", async () => {
    trials(person());
    db.emailSend.create.mockImplementation(async () => {
      trials(person({ paid: true }));
      return { id: "s1" };
    });
    expect(await processTrialEndNotices(NOW)).toEqual({ sent: 0, failed: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(db.emailSend.updateMany).toHaveBeenCalledWith({
      where: { id: "s1" },
      data: { status: "cancelled", reason: "paid" },
    });
  });

  it("promises nothing about charges to someone with a payment open", async () => {
    trials(person());
    db.subscription.findMany.mockResolvedValue([{ userId: "u1" }]);
    await processTrialEndNotices(NOW);
    expect(send).not.toHaveBeenCalled();
    expect((await planTrialEndNotices(NOW)).skipped).toEqual({
      "payment-open": 1,
    });
  });

  it("does not call a dropped mail sent", async () => {
    trials(person());
    send.mockResolvedValue({ jobId: "" });
    expect(await processTrialEndNotices(NOW)).toEqual({ sent: 0, failed: 0 });
    expect(db.trialGrant.updateMany).not.toHaveBeenCalled();
  });
});

describe("the dry run", () => {
  it("counts by day, says why others get none, and sends and names nobody", async () => {
    trials(
      person({}, 5),
      person({ userId: "u2" }, 24 * 10),
      person({ userId: "u3", paid: true }),
      person({ userId: "u4" }, 24 * 2)
    );
    db.emailSend.findMany.mockResolvedValue([
      { userId: "u4", dedupeKey: later(48).toISOString() },
    ]);
    const plan = await planTrialEndNotices(NOW);
    expect(plan).toEqual({
      running: 4,
      wouldSend: 2,
      bySendDay: [
        { day: "2027-01-01", people: 1 },
        { day: "2027-01-08", people: 1 },
      ],
      byEndDay: [
        { day: "2027-01-01", people: 1 },
        { day: "2027-01-11", people: 1 },
      ],
      skipped: { paid: 1, "already-mailed": 1 },
      generatedAt: NOW.toISOString(),
    });
    expect(JSON.stringify(plan)).not.toMatch(/@|u1|Adi/);
    expect(send).not.toHaveBeenCalled();
    expect(db.emailSend.create).not.toHaveBeenCalled();
    expect(db.emailSend.findMany.mock.calls[0][0].where.ruleKey).toBe(
      TRIAL_END_RULE
    );
  });
});
