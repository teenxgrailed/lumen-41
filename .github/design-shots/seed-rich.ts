// Extra sample data for design shots (.github/workflows/design-shots.yml), written
// on top of the App Review sample planner (.github/store-screenshots/seed.ts all)
// for the CI account. It makes the screens look like a real person's week: more
// projects with colours, goals with progress, a full day, a few overdue tasks and
// habits. Throwaway CI database only.
//
//   npx tsx .github/design-shots/seed-rich.ts      (run from the app checkout)
import { PrismaClient } from "@prisma/client";

import { shiftDay, taskData } from "../../src/services/onboarding/sample-service";

const prisma = new PrismaClient();
const ZONE = "Europe/Zurich";

const PROJECTS = [
  { key: "web", name: "Website redesign", color: "#3B82F6", description: "New landing and pricing pages." },
  { key: "fit", name: "Marathon training", color: "#10B981", description: "Sixteen weeks to the Zurich marathon." },
  { key: "de", name: "German B1", color: "#F59E0B", description: "Exam in March." },
  { key: "shop", name: "Online shop", color: "#EC4899", description: "Resale: listings, shipping, returns." },
  { key: "move", name: "Moving flat", color: "#8B5CF6", description: "Keys on the 1st." },
] as const;

type Key = (typeof PROJECTS)[number]["key"];

const GOALS: { title: string; area: string; days: number; target?: number; current?: number; unit?: string; percent?: number; projects: Key[] }[] = [
  { title: "Ship the new website", area: "work", days: 21, percent: 55, projects: ["web"] },
  { title: "Run a sub-4h marathon", area: "health", days: 90, target: 600, current: 312, unit: "km", projects: ["fit"] },
  { title: "Pass the German B1 exam", area: "learning", days: 120, percent: 35, projects: ["de"] },
  { title: "CHF 3,000 resale revenue this month", area: "money", days: 15, target: 3000, current: 1840, unit: "CHF", projects: ["shop"] },
  { title: "Move into the new flat", area: "home", days: 16, percent: 70, projects: ["move"] },
  { title: "Read 12 books this year", area: "personal", days: 46, target: 12, current: 9, unit: "books", projects: [] },
];

type T = { p: Key; title: string; estimate: number; due?: number; at?: string; priority?: "high" | "low"; done?: boolean };
const TASKS: T[] = [
  { p: "web", title: "Review homepage wireframes", estimate: 45, due: 0, at: "08:30", priority: "high" },
  { p: "de", title: "German: 20 min vocabulary", estimate: 20, due: 0, at: "09:15" },
  { p: "shop", title: "List 5 jackets on Vinted", estimate: 40, due: 0, at: "11:15" },
  { p: "web", title: "Write pricing page copy", estimate: 60, due: 0, at: "12:30", priority: "high" },
  { p: "move", title: "Call the moving company", estimate: 15, due: 0, at: "13:30" },
  { p: "shop", title: "Ship 3 parcels", estimate: 30, due: 0, at: "16:00" },
  { p: "fit", title: "Easy run 8 km", estimate: 50, due: 0, at: "18:15" },
  { p: "de", title: "Grammar: Konjunktiv II exercises", estimate: 30, due: 0 },
  { p: "move", title: "Order boxes", estimate: 10, due: 0 },
  { p: "web", title: "Send the design review notes", estimate: 20, due: 0 },
  { p: "shop", title: "Answer buyer questions", estimate: 15, due: -1 },
  { p: "move", title: "Cancel the internet contract", estimate: 15, due: -3, priority: "high" },
  { p: "web", title: "Fix the footer links", estimate: 20, due: -2 },
  { p: "fit", title: "Long run 24 km", estimate: 150, due: 2, at: "08:00" },
  { p: "de", title: "Mock exam: listening", estimate: 60, due: 3 },
  { p: "web", title: "Launch checklist sign-off", estimate: 30, due: 5 },
  { p: "shop", title: "Photograph new stock", estimate: 90, due: 1, at: "10:00" },
  { p: "web", title: "Moodboard for the hero", estimate: 30, due: -1, done: true },
  { p: "fit", title: "Intervals 6×800 m", estimate: 60, due: -1, done: true },
  { p: "de", title: "Podcast episode 14", estimate: 25, due: -2, done: true },
];

const HABITS = [
  { title: "Stretch", at: "07:30", minutes: 10, perWeek: 7, doneDaysAgo: [1, 2, 3, 4, 6] },
  { title: "No phone after 22:00", at: "22:00", minutes: 5, perWeek: 7, doneDaysAgo: [1, 3, 4] },
];

// The Roadmap (flag project_roadmap): "Shop launch" has five stages, one of each kind
// (done, now, next, two that wait, the last one empty) and "Studio notes" has dated
// tasks and no stages, which is what the suggested roadmap is made from. Fixed ids so
// a screen can be named: /roadmap?source=project&project=rm-shop.
const RM = { shop: "rm-shop", notes: "rm-notes" };
type Step = { id: string; title: string; stage: string; done?: boolean };
const RM_STAGES = [
  { id: "rm-m1", title: "Sign the lease", after: null, done: true },
  { id: "rm-m2", title: "Fit out the shop", after: "rm-m1" },
  { id: "rm-m5", title: "Shoot the first drop", after: "rm-m1" },
  { id: "rm-m3", title: "Open the web shop", after: "rm-m2" },
  { id: "rm-m4", title: "Launch week", after: "rm-m3" },
];
const RM_STEPS: Step[] = [
  { id: "rm-s0", title: "Read the contract", stage: "rm-m1", done: true },
  { id: "rm-s00", title: "Send the deposit", stage: "rm-m1", done: true },
  { id: "rm-s00b", title: "Collect the keys", stage: "rm-m1", done: true },
  { id: "rm-s1", title: "Order the shelving", stage: "rm-m2" },
  { id: "rm-s2", title: "Paint the walls", stage: "rm-m2", done: true },
  { id: "rm-s5", title: "Hang the rails", stage: "rm-m2" },
  { id: "rm-s5b", title: "Fit the lighting", stage: "rm-m2" },
  { id: "rm-s6", title: "Book the studio day", stage: "rm-m5" },
  { id: "rm-s7", title: "Pick the model", stage: "rm-m5" },
  { id: "rm-s7b", title: "Edit the lookbook", stage: "rm-m5" },
  { id: "rm-s3", title: "Write the product pages", stage: "rm-m3" },
  { id: "rm-s8", title: "Set up the payments", stage: "rm-m3" },
];
const RM_NOTES: { id: string; title: string; due?: number }[] = [
  { id: "rm-n1", title: "Reply to the printer", due: -8 },
  { id: "rm-n2", title: "Pick the sample colours", due: 1 },
  { id: "rm-n3", title: "Send the invoice", due: 2 },
  { id: "rm-n4", title: "Book the studio day", due: 6 },
  { id: "rm-n5", title: "Edit the lookbook", due: 13 },
  { id: "rm-n6", title: "Update the site", due: 18 },
  { id: "rm-n7", title: "Think about packaging" },
];

async function seedRoadmap(owner: { userId: string; workspaceId: string }, today: string, now: Date) {
  for (const [id, name, color] of [
    [RM.shop, "Shop launch", "#d1622a"],
    [RM.notes, "Studio notes", "#8b6cf0"],
  ] as const) {
    await prisma.project.create({ data: { ...owner, id, name, color, status: "active" } });
  }
  const make = (id: string, title: string, projectId: string, due?: number) => ({
    ...taskData({ title, estimate: 30, due }, today, ZONE),
    ...owner,
    id,
    title,
    isSample: false,
    projectId,
    isAutoScheduled: false,
    autoScheduled: false,
  });
  const done = { status: "completed", completedAt: new Date(now.getTime() - 86_400_000) };
  for (const [i, st] of RM_STAGES.entries()) {
    await prisma.task.create({
      data: {
        ...make(st.id, st.title, RM.shop),
        isMilestone: true,
        roadmapOrder: i,
        dependsOnId: st.after,
        ...(st.done ? done : {}),
      },
    });
  }
  for (const step of RM_STEPS) {
    await prisma.task.create({
      data: { ...make(step.id, step.title, RM.shop), ...(step.done ? done : {}) },
    });
  }
  // The link is a new column. On a checkout that does not have it yet (the "before"
  // shots) the same tasks hang off their stage the old way, by dependsOnId.
  let linked = true;
  try {
    for (const step of RM_STEPS) {
      await prisma.$executeRawUnsafe('UPDATE "Task" SET "roadmapStageId" = $1 WHERE "id" = $2', step.stage, step.id);
    }
  } catch {
    linked = false;
    for (const step of RM_STEPS) {
      await prisma.$executeRawUnsafe('UPDATE "Task" SET "dependsOnId" = $1 WHERE "id" = $2', step.stage, step.id);
    }
  }
  for (const n of RM_NOTES) {
    await prisma.task.create({ data: make(n.id, n.title, RM.notes, n.due) });
  }
  console.log(`roadmap seed: ${RM_STAGES.length} stages, ${RM_STEPS.length} steps ${linked ? "linked by roadmapStageId" : "by dependsOnId"}, ${RM_NOTES.length} notes`);
}

async function main() {
  const email = process.env.PROBE_EMAIL ?? "ci-pro@needt.local";
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  const member = await prisma.workspaceMember.findFirst({ where: { userId: user.id } });
  if (!member) throw new Error(`${email} has no workspace yet; sign in first`);
  const owner = { userId: user.id, workspaceId: member.workspaceId };
  const now = new Date();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

  const projectIds = new Map<Key, string>();
  for (const p of PROJECTS) {
    const row = await prisma.project.create({
      data: { ...owner, name: p.name, color: p.color, description: p.description, status: "active" },
      select: { id: true },
    });
    projectIds.set(p.key, row.id);
  }

  for (const [i, g] of GOALS.entries()) {
    const goal = await prisma.goal.create({
      data: {
        ...owner,
        title: g.title,
        area: g.area,
        position: i + 2,
        deadline: new Date(`${shiftDay(today, g.days)}T00:00:00.000Z`),
        targetValue: g.target ?? null,
        currentValue: g.current ?? null,
        unit: g.unit ?? null,
        manualPercent: g.percent ?? null,
      },
      select: { id: true },
    });
    for (const k of g.projects) {
      await prisma.goalProject.create({ data: { goalId: goal.id, projectId: projectIds.get(k)! } });
    }
  }

  for (const t of TASKS) {
    const base = taskData({ title: t.title, estimate: t.estimate, due: t.due, at: t.at, priority: t.priority }, today, ZONE);
    await prisma.task.create({
      data: {
        ...base,
        ...owner,
        isSample: false,
        projectId: projectIds.get(t.p)!,
        ...(t.done ? { status: "completed", completedAt: new Date(now.getTime() - 86_400_000) } : {}),
      },
    });
  }

  for (const h of HABITS) {
    await prisma.habit.create({
      data: {
        ...owner,
        title: h.title,
        at: h.at,
        estimatedMinutes: h.minutes,
        quota: h.perWeek,
        targetOccurrencesPerWeek: h.perWeek,
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        completions: { create: h.doneDaysAgo.map((ago) => ({ date: new Date(`${shiftDay(today, -ago)}T00:00:00.000Z`) })) },
      },
    });
  }

  await seedRoadmap(owner, today, now);

  console.log(`rich seed: ${PROJECTS.length} projects, ${GOALS.length} goals, ${TASKS.length} tasks, ${HABITS.length} habits for ${today}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
