// Invented data for the before/after pictures (copied from shots/socials-ci).
// (.github/workflows/polish-shots.yml). Throwaway CI database only.
// The whole process runs on the faked clock (libfaketime), so "now" is the
// story's Monday morning.
import {
  PrismaClient,
  SubscriptionPlan,
  SubscriptionStatus,
  WorkspaceKind,
  WorkspaceRole,
} from "@prisma/client";

export const prisma = new PrismaClient();

export const ZONE = "Europe/Zurich";
/** The story's today: a Monday in January. */
export const TODAY = "2027-01-11";

export function day(offset: number): string {
  const d = new Date(`${TODAY}T12:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}
/** Wall time in Zurich (UTC+1 in January). */
export const at = (date: string, time: string) =>
  new Date(`${date}T${time}:00+01:00`);
export const dateOnly = (date: string) => new Date(`${date}T00:00:00.000Z`);

export interface Person {
  id: string;
  email: string;
  workspaceId: string;
}

const EMAIL = "alex@example.com";

/** A fresh account for one scene; the last scene's account moves out of the way. */
export async function createPerson(
  plan: SubscriptionPlan = SubscriptionPlan.PRO
): Promise<Person> {
  const old = await prisma.user.findFirst({ where: { email: EMAIL } });
  if (old)
    await prisma.user.update({
      where: { id: old.id },
      data: { email: `alex-${old.id}@example.com` },
    });
  const user = await prisma.user.create({
    data: {
      email: EMAIL,
      name: "Alex Meyer",
      role: "user",
      emailVerified: new Date(),
      onboardingCompletedAt: new Date(),
      createdAt: at(day(-40), "09:00"),
    },
  });
  const workspace = await prisma.workspace.create({
    data: {
      name: "Personal",
      kind: WorkspaceKind.PERSONAL,
      personalOwnerId: user.id,
    },
  });
  await prisma.workspaceMember.create({
    data: {
      workspaceId: workspace.id,
      userId: user.id,
      role: WorkspaceRole.OWNER,
    },
  });
  await prisma.subscription.create({
    data: { userId: user.id, plan, status: SubscriptionStatus.ACTIVE },
  });
  const settings = {
    theme: "dark",
    timeZone: ZONE,
    weekStartDay: "monday",
    timeFormat: "24h",
    easyStartMode: "off",
    ideaCardsEnabled: true,
    productUpdates: false,
    feedbackPrompts: false,
    prefs: {
      view: "week",
      tzAutoSet: true,
      onboarded: true,
      seenIconPicker: true,
      // Today already had its "you can change this" tip.
      navTipAt: TODAY,
    },
  };
  await prisma.userSettings.upsert({
    where: { userId: user.id },
    update: settings,
    create: { userId: user.id, ...settings },
  });
  await prisma.starterGameState.create({
    data: { userId: user.id, neverShow: true },
  });
  return { id: user.id, email: EMAIL, workspaceId: workspace.id };
}

export const owner = (p: Person) => ({
  userId: p.id,
  workspaceId: p.workspaceId,
});

export async function project(p: Person, name: string, color: string) {
  return prisma.project.create({
    data: { ...owner(p), name, color, status: "active" },
  });
}

interface Slot {
  title: string;
  date?: string;
  time?: string;
  minutes?: number;
  projectId?: string;
  done?: boolean;
  id?: string;
}

/** A task at a fixed time (or only a due day) that the scheduler leaves alone. */
export async function task(p: Person, s: Slot) {
  const minutes = s.minutes ?? 30;
  const start = s.date && s.time ? at(s.date, s.time) : null;
  return prisma.task.create({
    data: {
      ...(s.id ? { id: s.id } : {}),
      ...owner(p),
      assigneeId: p.id,
      title: s.title,
      status: s.done ? "completed" : "todo",
      completedAt: s.done ? at(s.date!, s.time ?? "17:00") : null,
      estimatedMinutes: minutes,
      duration: minutes,
      dueDate: s.date ? dateOnly(s.date) : null,
      scheduledStart: start,
      scheduledEnd: start ? new Date(start.getTime() + minutes * 60_000) : null,
      isAutoScheduled: false,
      autoScheduled: false,
      projectId: s.projectId ?? null,
      createdAt: at(day(-3), "09:00"),
    },
  });
}

/** Scenes 2, 3 and 9: the working week. */
export async function seedWeek(p: Person) {
  const studio = await project(p, "Studio", "#8B5CF6");
  const s = studio.id;
  const rows: Slot[] = [
    {
      title: "Send invoice to Lena",
      date: day(0),
      time: "09:00",
      projectId: s,
    },
    {
      title: "Edit lookbook photos",
      date: day(0),
      time: "10:00",
      minutes: 90,
      projectId: s,
    },
    { title: "Call the landlord", date: day(0), time: "13:00" },
    {
      title: "Pack the orders",
      date: day(0),
      time: "14:30",
      minutes: 45,
      id: `pack-${p.id}`,
    },
    { title: "Gym", date: day(0), time: "18:00", minutes: 60 },
    { title: "Order shipping bags", date: day(1), time: "10:00" },
    {
      title: "Write product descriptions",
      date: day(1),
      time: "13:30",
      minutes: 90,
      projectId: s,
    },
    {
      title: "Photograph the products",
      date: day(2),
      time: "16:00",
      minutes: 60,
      projectId: s,
    },
    { title: "Pick the courier", date: day(2), time: "17:00" },
    {
      title: "Review the landing page draft",
      date: day(3),
      time: "11:00",
      minutes: 60,
      projectId: s,
    },
    { title: "Email the printer", date: day(3), time: "15:00" },
    {
      title: "Publish the landing page",
      date: day(4),
      time: "10:00",
      minutes: 90,
      projectId: s,
    },
    { title: "Gym", date: day(4), time: "18:00", minutes: 60 },
  ];
  for (const r of rows) await task(p, r);

  const feed = await prisma.calendarFeed.create({
    data: {
      userId: p.id,
      name: "Work",
      type: "LOCAL",
      enabled: true,
      color: "#3B82F6",
    },
  });
  await prisma.calendarEvent.create({
    data: {
      feedId: feed.id,
      title: "Client call",
      start: at(day(2), "10:00"),
      end: at(day(2), "11:00"),
    },
  });
  await prisma.goal.create({
    data: {
      ...owner(p),
      title: "Ship the landing page by Jan 15",
      area: "work",
      deadline: dateOnly(day(4)),
      manualPercent: 60,
    },
  });
}

export async function seedIdeas(p: Person) {
  // Six finished days behind today: the app counts its own day streak from them.
  const earlier = [
    "Reply to the wholesale orders",
    "Update the price list",
    "Book the photo studio",
    "Sort the fabric samples",
    "Post the lookbook teaser",
    "Count the stock",
  ];
  for (const [i, title] of earlier.entries())
    await task(p, { title, date: day(-1 - i), time: "11:00", done: true });
  // Room left in the day, so a taken idea is placed today.
  await prisma.planSettings.create({ data: { userId: p.id, taskLimit: 10 } });
  const titles = [
    "Read the AI news",
    "Watch a breakdown of a good landing page",
  ];
  for (const [i, title] of titles.entries()) {
    await prisma.task.create({
      data: {
        ...owner(p),
        assigneeId: p.id,
        kind: "IDEA",
        title,
        status: "todo",
        estimatedMinutes: 30,
        ideaSource: "user",
        createdAt: at(day(-5 + i), "09:00"),
      },
    });
  }
}

/**
 * Gym, Read 20 pages, Stretch with 20 days of history, each with its own
 * misses (days ago). 3 and 6 are 8 and 5 January: two habits are missed on
 * each, so those days stand out in the month grid.
 */
export async function seedHabits(p: Person, gymMissed: number[]) {
  const habits = [
    { title: "Gym", icon: "🏋️", minutes: 60, missed: gymMissed },
    {
      title: "Read 20 pages",
      icon: "📖",
      minutes: 30,
      missed: [2, 6, 11, 13],
    },
    { title: "Stretch", icon: "🧘", minutes: 10, missed: [3, 9] },
  ];
  for (const [i, h] of habits.entries()) {
    const done = Array.from({ length: 20 }, (_, k) => k + 1).filter(
      (ago) => !h.missed.includes(ago)
    );
    // Stretch is already done this morning.
    if (h.title === "Stretch") done.unshift(0);
    await prisma.habit.create({
      data: {
        ...owner(p),
        title: h.title,
        icon: h.icon,
        estimatedMinutes: h.minutes,
        targetOccurrencesPerWeek: 7,
        createdAt: at(day(-21), `0${7 + i}:00`),
        completions: {
          create: done.map((ago) => ({ date: dateOnly(day(-ago)) })),
        },
      },
    });
  }
}

export async function seedMail(p: Person) {
  const account = await prisma.mailAccount.create({
    data: {
      userId: p.id,
      provider: "GMAIL",
      address: "hello@studio.example",
      status: "ACTIVE",
      lastSyncAt: new Date(),
    },
  });
  const mails = [
    {
      id: "mail-lena",
      from: "Studio Lena",
      address: "lena@studio.example",
      subject: "Invoice for November, please confirm",
      text: "Hi Alex, I sent the November invoice last week. Could you confirm the amount so I can close the month? Thank you, Lena",
      minutesAgo: 35,
      needsReply: true,
    },
    {
      id: "mail-print",
      from: "Print Corner",
      address: "orders@printcorner.example",
      subject: "Your proofs are ready",
      text: "The hang tag proofs are ready. Reply with any changes by Wednesday.",
      minutesAgo: 140,
      needsReply: true,
    },
    {
      id: "mail-courier",
      from: "City Courier",
      address: "pickup@citycourier.example",
      subject: "Pickup window for Thursday",
      text: "We can collect your parcels between 14:00 and 16:00.",
      minutesAgo: 900,
      needsReply: false,
    },
    {
      id: "mail-mara",
      from: "Mara",
      address: "mara@mara.example",
      subject: "Photos from Saturday",
      text: "Uploaded the selects. The second set is my favourite.",
      minutesAgo: 2600,
      needsReply: false,
    },
  ];
  for (const m of mails) {
    await prisma.mailMessage.create({
      data: {
        id: `${m.id}-${p.id}`,
        accountId: account.id,
        externalId: m.id,
        threadId: m.id,
        fromName: m.from,
        fromAddress: m.address,
        toAddresses: ["hello@studio.example"],
        subject: m.subject,
        snippet: m.text,
        date: new Date(Date.now() - m.minutesAgo * 60_000),
        isRead: !m.needsReply,
        labels: [],
        bodyHtml: `<p>${m.text}</p>`,
        needsReply: m.needsReply,
      },
    });
  }
}
