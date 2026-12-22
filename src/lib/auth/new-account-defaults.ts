import { prisma } from "@/lib/prisma";

/**
 * The two settings rows every new account gets: display settings and the
 * auto-schedule working hours. Written when an account first has a usable
 * email: at sign-in for providers that return one, and when an account that
 * signed in without one (X) confirms its address. Idempotent.
 */
export async function ensureNewAccountDefaults(userId: string) {
  await prisma.userSettings.upsert({
    where: { userId },
    update: {},
    create: { userId, theme: "dark", timeZone: "UTC" },
  });
  await prisma.autoScheduleSettings.upsert({
    where: { userId },
    update: {},
    create: {
      userId,
      workDays: "[1,2,3,4,5]",
      workHourStart: 9,
      workHourEnd: 17,
      bufferMinutes: 15,
    },
  });
}
