import { flagStates } from "@/services/email-lifecycle/people";
import { processTrialLifecycle } from "@/services/trials/trial-lifecycle";
import { SubscriptionPlan, SubscriptionStatus } from "@prisma/client";

import { newDate } from "@/lib/date-utils";
import { EmailService } from "@/lib/email/email-service";
import { prisma } from "@/lib/prisma";

jest.mock("@/services/email-lifecycle/people", () => ({
  flagStates: jest.fn(),
}));
jest.mock("@/lib/email/email-service", () => ({
  EmailService: { sendEmail: jest.fn() },
}));
jest.mock("@/lib/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    trialGrant: {
      findMany: jest.fn(),
      updateMany: jest.fn(),
      update: jest.fn(),
    },
  },
}));

const expiredGrant = {
  id: "trial-1",
  user: {
    id: "user-1",
    email: "person@example.com",
    commercialEmailsOptOutAt: null,
    notificationSettings: null,
    emailPreferences: [],
    emailVerified: newDate("2026-09-01T00:00:00.000Z"),
    subscription: {
      plan: SubscriptionPlan.FREE,
      status: SubscriptionStatus.ACTIVE,
      currentPeriodEnd: null,
    },
  },
};

describe("trial lifecycle worker", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.OPERATOR_POSTAL_ADDRESS = "1 Example Street, Kyiv, Ukraine";
    process.env.TRIAL_EMAILS_SINCE = "2026-09-01";
    jest.mocked(prisma.trialGrant.updateMany).mockResolvedValue({ count: 1 });
    jest.mocked(prisma.trialGrant.update).mockResolvedValue({} as never);
    jest.mocked(EmailService.sendEmail).mockResolvedValue({ jobId: "email-1" });
    jest.mocked(flagStates).mockResolvedValue(new Map());
  });

  it("keeps mailing the next grant when one email is rejected", async () => {
    const second = { ...expiredGrant, id: "trial-2" };
    jest
      .mocked(prisma.trialGrant.findMany)
      .mockResolvedValueOnce([expiredGrant, second] as never)
      .mockResolvedValueOnce([]);
    jest
      .mocked(EmailService.sendEmail)
      .mockRejectedValueOnce(new Error("Resend API error: 422"))
      .mockResolvedValueOnce({ jobId: "email-2" });

    await expect(
      processTrialLifecycle(newDate("2026-09-16T12:00:00.000Z"))
    ).resolves.toEqual({ day11: 0, day14: 1 });
    expect(EmailService.sendEmail).toHaveBeenCalledTimes(2);
    expect(prisma.trialGrant.update).toHaveBeenCalledWith({
      where: { id: "trial-2" },
      data: { day14SentAt: newDate("2026-09-16T12:00:00.000Z") },
    });
    expect(prisma.trialGrant.update).not.toHaveBeenCalledWith({
      where: { id: "trial-1" },
      data: { day14SentAt: expect.anything() },
    });
  });

  it("leaves a person on the email programme to the programme", async () => {
    jest.mocked(flagStates).mockResolvedValue(new Map([["user-1", true]]));
    jest
      .mocked(prisma.trialGrant.findMany)
      .mockResolvedValueOnce([expiredGrant] as never)
      .mockResolvedValueOnce([]);

    await expect(
      processTrialLifecycle(newDate("2026-09-16T12:00:00.000Z"))
    ).resolves.toEqual({ day11: 0, day14: 0 });
    expect(EmailService.sendEmail).not.toHaveBeenCalled();
    // Claimed so the loop moves on, never marked sent.
    expect(prisma.trialGrant.update).toHaveBeenCalledWith({
      where: { id: "trial-1" },
      data: { day14ClaimedAt: newDate("2026-09-16T12:00:00.000Z") },
    });
  });

  it("does not send the trial mail to someone who turned offers off", async () => {
    jest
      .mocked(prisma.trialGrant.findMany)
      .mockResolvedValueOnce([
        {
          ...expiredGrant,
          user: {
            ...expiredGrant.user,
            emailPreferences: [{ category: "offers", enabled: false }],
          },
        },
      ] as never)
      .mockResolvedValueOnce([]);

    await processTrialLifecycle(newDate("2026-09-16T12:00:00.000Z"));
    expect(EmailService.sendEmail).not.toHaveBeenCalled();
    expect(prisma.trialGrant.update).toHaveBeenCalledWith({
      where: { id: "trial-1" },
      data: { day14SentAt: newDate("2026-09-16T12:00:00.000Z") },
    });
  });

  it("sends the expiry email once after claiming the milestone", async () => {
    jest
      .mocked(prisma.trialGrant.findMany)
      .mockResolvedValueOnce([expiredGrant] as never)
      .mockResolvedValueOnce([]);

    await expect(
      processTrialLifecycle(newDate("2026-09-16T12:00:00.000Z"))
    ).resolves.toEqual({ day11: 0, day14: 1 });
    expect(EmailService.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "person@example.com",
        subject: "Your Pro trial has ended",
        commercial: true,
        unsubscribeUrl: expect.stringContaining("/api/email/unsubscribe?t="),
      })
    );
    expect(prisma.trialGrant.update).toHaveBeenCalledWith({
      where: { id: "trial-1" },
      data: { day14SentAt: newDate("2026-09-16T12:00:00.000Z") },
    });
  });

  it("does not email an account that already bought Pro", async () => {
    jest
      .mocked(prisma.trialGrant.findMany)
      .mockResolvedValueOnce([
        {
          ...expiredGrant,
          user: {
            ...expiredGrant.user,
            subscription: {
              plan: SubscriptionPlan.PRO,
              status: SubscriptionStatus.ACTIVE,
              currentPeriodEnd: null,
            },
          },
        },
      ] as never)
      .mockResolvedValueOnce([]);

    await processTrialLifecycle(newDate("2026-09-16T12:00:00.000Z"));
    expect(EmailService.sendEmail).not.toHaveBeenCalled();
  });

  it("advances past a full skipped batch to an eligible grant", async () => {
    const skipped = Array.from({ length: 100 }, (_, index) => ({
      ...expiredGrant,
      id: `skipped-${index}`,
      user: { ...expiredGrant.user, emailVerified: null },
    }));
    jest
      .mocked(prisma.trialGrant.findMany)
      .mockResolvedValueOnce(skipped as never)
      .mockResolvedValueOnce([expiredGrant] as never)
      .mockResolvedValueOnce([]);

    await expect(
      processTrialLifecycle(newDate("2026-09-16T12:00:00.000Z"))
    ).resolves.toEqual({ day11: 0, day14: 1 });
    expect(EmailService.sendEmail).toHaveBeenCalledTimes(1);
    expect(EmailService.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: "person@example.com" })
    );
  });

  it.each([undefined, "", "yes", "2026-02-31", "2026-13-01", "01.09.2026"])(
    "reads and mails nobody with an address but the start day %p",
    async (day) => {
      if (day === undefined) delete process.env.TRIAL_EMAILS_SINCE;
      else process.env.TRIAL_EMAILS_SINCE = day;

      await expect(
        processTrialLifecycle(newDate("2026-09-16T12:00:00.000Z"))
      ).resolves.toEqual({ day11: 0, day14: 0 });
      expect(prisma.trialGrant.findMany).not.toHaveBeenCalled();
      expect(EmailService.sendEmail).not.toHaveBeenCalled();
    }
  );

  it("asks only for trials that started on or after the start day", async () => {
    jest.mocked(prisma.trialGrant.findMany).mockResolvedValue([]);
    await processTrialLifecycle(newDate("2026-09-16T12:00:00.000Z"));

    const asked = jest
      .mocked(prisma.trialGrant.findMany)
      .mock.calls.map(([query]) => query?.where?.startedAt);
    expect(asked).toHaveLength(2);
    for (const startedAt of asked) {
      expect(startedAt).toMatchObject({
        gte: newDate("2026-09-01T00:00:00.000Z"),
      });
    }
  });

  it("asks for ended trials of the last three days only, however old the start day", async () => {
    process.env.TRIAL_EMAILS_SINCE = "1970-01-01";
    jest.mocked(prisma.trialGrant.findMany).mockResolvedValue([]);
    const now = newDate("2026-09-16T12:00:00.000Z");
    await processTrialLifecycle(now);

    const ended = jest.mocked(prisma.trialGrant.findMany).mock.calls[0][0];
    expect(ended?.where?.endsAt).toEqual({
      gt: newDate("2026-09-13T12:00:00.000Z"),
      lte: now,
    });
  });

  it("sends nothing and claims nothing while the postal address is unset", async () => {
    delete process.env.OPERATOR_POSTAL_ADDRESS;
    delete process.env.EMAIL_FOOTER_ADDRESS;

    await expect(
      processTrialLifecycle(newDate("2026-09-16T12:00:00.000Z"))
    ).resolves.toEqual({ day11: 0, day14: 0 });
    expect(prisma.trialGrant.findMany).not.toHaveBeenCalled();
    expect(EmailService.sendEmail).not.toHaveBeenCalled();
  });

  it.each([
    [
      "unsubscribed",
      { commercialEmailsOptOutAt: newDate("2026-09-10T00:00:00.000Z") },
    ],
    [
      "email notifications off",
      { notificationSettings: { emailNotifications: false } },
    ],
  ])(
    "does not email an account that is %s, and marks the milestone handled",
    async (_name, patch) => {
      jest
        .mocked(prisma.trialGrant.findMany)
        .mockResolvedValueOnce([
          { ...expiredGrant, user: { ...expiredGrant.user, ...patch } },
        ] as never)
        .mockResolvedValueOnce([]);

      await processTrialLifecycle(newDate("2026-09-16T12:00:00.000Z"));
      expect(EmailService.sendEmail).not.toHaveBeenCalled();
      expect(prisma.trialGrant.update).toHaveBeenCalledWith({
        where: { id: "trial-1" },
        data: { day14SentAt: newDate("2026-09-16T12:00:00.000Z") },
      });
    }
  );
});
