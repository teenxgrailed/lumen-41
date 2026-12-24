import { applyResendEvent } from "@/lib/email/resend-webhook";
import { prisma } from "@/lib/prisma";

jest.mock("@/lib/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock("@/lib/email/suppression", () => ({
  normalizeMailbox: (value: string) => value,
  suppressAddress: jest.fn(),
}));
jest.mock("@/lib/prisma", () => ({
  prisma: { emailSend: { updateMany: jest.fn() } },
}));

it("records a bounce on a reminder the trial flag sent", async () => {
  await applyResendEvent({
    type: "email.bounced",
    data: {
      email_id: "re_1",
      to: ["person@example.com"],
      bounce: { type: "Permanent" },
    },
  });
  expect(prisma.emailSend.updateMany).toHaveBeenCalledWith({
    where: {
      resendId: "re_1",
      status: "sent",
      OR: [{ reason: null }, { reason: "trial-reminder-only" }],
    },
    data: { reason: "bounced" },
  });
});
