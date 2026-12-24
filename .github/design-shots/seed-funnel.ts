// Users for the sign-up -> payment shots (funnel.mjs). Throwaway CI database only.
//   npx tsx .github/design-shots/seed-funnel.ts <out.json>   (run from the app checkout)
import fs from "node:fs";
import { hash } from "bcryptjs";
import { encode } from "next-auth/jwt";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const DAY = 86_400_000;
const HOUR = 3_600_000;
const now = Date.now();
const at = (ms: number) => new Date(now + ms);
export const PASSWORD = "Needt-ci-Password1";

type Spec = {
  trialEnds?: number;
  sub?: Record<string, unknown>;
  fresh?: boolean; // not onboarded
  unverified?: boolean;
  data?: boolean;
  long?: boolean;
  newToday?: boolean;
};

const paid = (plan: string, extra: Record<string, unknown> = {}) => ({
  plan,
  status: "ACTIVE",
  provider: "CREEM",
  creemCustomerId: `cus_${plan}_${Math.random().toString(36).slice(2)}`,
  ...extra,
});

const SPECS: Record<string, Spec> = {
  unverified: { unverified: true, fresh: true },
  fresh: { fresh: true },
  empty: { trialEnds: 14 * DAY - HOUR, newToday: true },
  day1: { trialEnds: 14 * DAY - HOUR, newToday: true, data: true },
  left3: { trialEnds: 3 * DAY - HOUR, data: true },
  left1: { trialEnds: 23 * HOUR, data: true },
  ended: { trialEnds: -DAY, data: true },
  free: { data: true },
  monthly: { sub: paid("PRO", { interval: "month", currentPeriodEnd: at(20 * DAY) }), data: true },
  yearly: { sub: paid("PRO", { interval: "year", currentPeriodEnd: at(300 * DAY) }), data: true },
  cancelled: {
    sub: paid("PRO", { interval: "month", status: "CANCELED", cancelAtPeriodEnd: true, currentPeriodEnd: at(9 * DAY) }),
    data: true,
  },
  cancelsched: {
    // What Creem's subscription.scheduled_cancel stores: still ACTIVE, ends at period end.
    sub: paid("PRO", { interval: "month", cancelAtPeriodEnd: true, currentPeriodEnd: at(9 * DAY) }),
    data: true,
  },
  lifetime: { sub: paid("LIFETIME"), data: true },
  pastdue: { sub: paid("PRO", { interval: "month", status: "PAST_DUE", currentPeriodEnd: at(2 * DAY) }), data: true },
  failed: { sub: paid("PRO", { interval: "month", status: "PAYMENT_FAILED", currentPeriodEnd: at(-DAY) }), data: true },
  long: { trialEnds: 3 * DAY - HOUR, data: true, long: true },
};

const LONG = "Prepare the extremely detailed quarterly resale inventory reconciliation spreadsheet for the accountant before Friday";

async function main() {
  const out = process.argv[2];
  const secret = process.env.NEXTAUTH_SECRET!;
  const passwordHash = await hash(PASSWORD, 8);
  const sys = await prisma.systemSettings.updateMany({ data: { requireEmailVerificationBeforeAccess: true } });
  if (!sys.count) await prisma.systemSettings.create({ data: { id: "default", requireEmailVerificationBeforeAccess: true } });

  const users: Record<string, { id: string; email: string; token: string }> = {};
  for (const [key, s] of Object.entries(SPECS)) {
    const email = s.long
      ? "maximiliana.featherstonehaugh-wolfeschlegelstein@very-long-company-domain-name.example.com"
      : `shots-${key}@needt.local`;
    const createdAt = s.newToday ? new Date() : at(-12 * DAY);
    const user = await prisma.user.create({
      data: {
        email,
        name: s.long ? "Maximiliana Alexandrina Featherstonehaugh-Wolfeschlegelstein" : `Alex ${key}`,
        createdAt,
        emailVerified: s.unverified ? null : createdAt,
        onboardingCompletedAt: s.fresh ? null : createdAt,
        accounts: { create: { type: "credentials", provider: "credentials", providerAccountId: email, id_token: passwordHash } },
      },
    });
    const ws = await prisma.workspace.create({ data: { name: "Personal", kind: "PERSONAL", personalOwnerId: user.id } });
    await prisma.workspaceMember.create({ data: { workspaceId: ws.id, userId: user.id, role: "OWNER" } });
    if (s.sub) await prisma.subscription.create({ data: { userId: user.id, ...(s.sub as object) } as never });
    if (s.trialEnds !== undefined) {
      await prisma.trialGrant.create({
        data: { userId: user.id, emailKey: `shots:${key}`, startedAt: at(s.trialEnds - 14 * DAY), endsAt: at(s.trialEnds) },
      });
    }
    if (s.data) {
      const owner = { userId: user.id, workspaceId: ws.id };
      const titles = s.long
        ? [LONG, LONG + " and then send every single attachment again", "Supercalifragilisticexpialidocioussupercalifragilisticexpialidocious"]
        : ["Reply to the landlord", "List 3 jackets", "German vocabulary", "Gym", "Send invoice"];
      const day = new Date();
      day.setUTCHours(0, 0, 0, 0);
      for (const [i, title] of titles.entries()) {
        const start = new Date(day.getTime() + (8 + i * 2) * HOUR);
        await prisma.task.create({
          data: {
            ...owner,
            title,
            status: "todo",
            duration: 45,
            dueDate: i === titles.length - 1 ? new Date(day.getTime() - 2 * DAY) : day,
            ...(i < 3 ? { scheduledStart: start, scheduledEnd: new Date(start.getTime() + 45 * 60_000) } : {}),
          },
        });
      }
      for (const title of ["Stretch", "Read 20 pages", "No phone after 22:00", "Walk"]) {
        await prisma.habit.create({
          data: { ...owner, title, at: "07:30", estimatedMinutes: 10, quota: 7, targetOccurrencesPerWeek: 7, daysOfWeek: [0, 1, 2, 3, 4, 5, 6] },
        });
      }
    }
    const token = await encode({ secret, token: { sub: user.id, email, role: "user" } });
    users[key] = { id: user.id, email, token };
  }
  fs.writeFileSync(out, JSON.stringify(users));
  console.log("seeded", Object.keys(users).join(" "));
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => prisma.$disconnect());
