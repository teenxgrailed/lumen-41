// One invented week for the landing "Planner" mockup. Throwaway CI database only.
//   npx tsx .github/design-shots/seed-planner.ts <out.json>   (run from the app checkout)
import fs from "node:fs";
import { encode } from "next-auth/jwt";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
// Europe/Zurich is UTC+1 in January.
const at = (day: number, hhmm: string) => new Date(`2027-01-${String(day).padStart(2, "0")}T${hhmm}:00+01:00`);

type Row = [day: number, from: string, to: string, title: string, project?: string];
const PROJECTS = [
  ["web", "Website", "#3B82F6"],
  ["shop", "Shop", "#10B981"],
  ["fit", "Fitness", "#E5484D"],
  ["de", "Spanish", "#8B5CF6"],
] as const;
const MEETINGS: Row[] = [
  [11, "10:00", "10:30", "Standup"],
  [11, "14:00", "15:00", "Client call"],
  [12, "10:00", "10:30", "Standup"],
  [12, "12:30", "13:30", "Lunch, Mia"],
  [13, "10:00", "10:30", "Standup"],
  [13, "15:00", "16:00", "Demo"],
  [14, "10:00", "10:30", "Standup"],
  [14, "11:00", "12:00", "1:1 Anna"],
  [15, "10:00", "10:30", "Standup"],
  [15, "14:00", "15:30", "Photo shoot"],
  [16, "11:00", "13:00", "Market"],
];
const TASKS: Row[] = [
  [11, "09:00", "09:45", "Answer mail", "shop"],
  [11, "11:00", "12:30", "Landing copy", "web"],
  [11, "17:00", "18:00", "Run 5 km", "fit"],
  [12, "09:00", "09:45", "Invoices", "shop"],
  [12, "10:45", "12:00", "Pitch deck", "web"],
  [12, "14:00", "15:00", "Packing", "shop"],
  [16, "17:00", "18:00", "Lesson 12", "de"],
  [13, "09:00", "09:45", "Read brief", "web"],
  [13, "11:00", "12:00", "Site review", "web"],
  [13, "13:00", "14:30", "New photos", "shop"],
  [13, "17:00", "18:00", "Gym", "fit"],
  [14, "09:00", "09:45", "List stock", "shop"],
  [14, "13:00", "15:00", "Contacts", "web"],
  [14, "17:00", "18:00", "Lesson 13", "de"],
  [15, "09:00", "09:45", "Returns", "shop"],
  [15, "11:00", "12:30", "Draft plan", "web"],
  [15, "16:00", "17:00", "Run 5 km", "fit"],
  [16, "14:00", "15:00", "Vocabulary", "de"],
  [17, "11:00", "12:00", "Long run", "fit"],
];

async function main() {
  const email = "shots-planner@needt.local";
  const user = await prisma.user.create({
    data: { email, name: "Alex", emailVerified: new Date(), onboardingCompletedAt: new Date() },
  });
  const ws = await prisma.workspace.create({ data: { name: "Personal", kind: "PERSONAL", personalOwnerId: user.id } });
  await prisma.workspaceMember.create({ data: { workspaceId: ws.id, userId: user.id, role: "OWNER" } });
  await prisma.subscription.create({
    data: { userId: user.id, plan: "LIFETIME", status: "ACTIVE", provider: "CREEM", creemCustomerId: "cus_planner" },
  });
  await prisma.userSettings.create({ data: { userId: user.id, theme: "light", timeZone: "Europe/Zurich", weekStartDay: "monday" } });
  const owner = { userId: user.id, workspaceId: ws.id };
  const ids = new Map<string, string>();
  for (const [key, name, color] of PROJECTS) {
    const p = await prisma.project.create({ data: { ...owner, name, color, status: "active" }, select: { id: true } });
    ids.set(key, p.id);
  }
  const feed = await prisma.calendarFeed.create({
    data: { name: "Meetings", type: "LOCAL", color: "#6B7280", userId: user.id },
  });
  for (const [day, from, to, title] of MEETINGS) {
    await prisma.calendarEvent.create({ data: { feedId: feed.id, title, start: at(day, from), end: at(day, to) } });
  }
  for (const [day, from, to, title, project] of TASKS) {
    const start = at(day, from);
    const end = at(day, to);
    await prisma.task.create({
      data: {
        ...owner,
        title,
        status: "todo",
        projectId: ids.get(project!)!,
        duration: (end.getTime() - start.getTime()) / 60_000,
        estimatedMinutes: (end.getTime() - start.getTime()) / 60_000,
        dueDate: at(day, "12:00"),
        isAutoScheduled: true,
        scheduledStart: start,
        scheduledEnd: end,
      },
    });
  }
  const token = await encode({ secret: process.env.NEXTAUTH_SECRET!, token: { sub: user.id, email, role: "user" } });
  fs.writeFileSync(process.argv[2], JSON.stringify({ planner: { id: user.id, email, token } }));
  console.log(`seeded ${MEETINGS.length} meetings, ${TASKS.length} tasks`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
