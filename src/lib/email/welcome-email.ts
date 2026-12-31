import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";

import { EmailService } from "./email-service";
import { getWelcomeTemplate } from "./templates/notifications";

const LOG_SOURCE = "WelcomeEmail";

/** Best effort: a failed welcome mail never undoes a confirmed address. */
export async function sendWelcomeEmail(input: {
  userId: string;
  email: string;
  trialStarted: boolean;
}) {
  try {
    const user = await prisma.user.findUnique({
      where: { id: input.userId },
      select: { name: true },
    });
    const baseUrl =
      process.env.NEXT_PUBLIC_APP_URL ||
      process.env.NEXTAUTH_URL ||
      "http://localhost:3000";
    await EmailService.sendEmail({
      to: input.email,
      ...getWelcomeTemplate({
        name: user?.name || "there",
        appUrl: baseUrl,
        trialStarted: input.trialStarted,
      }),
    });
  } catch (error) {
    await logger.warn(
      "Welcome email failed",
      {
        userId: input.userId,
        error: error instanceof Error ? error.message : "Unknown error",
      },
      LOG_SOURCE
    );
  }
}
