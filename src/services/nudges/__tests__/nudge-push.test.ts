import {
  MAX_NUDGE_PUSHES_PER_SWEEP,
  deliverNudgePushes,
  planNudgePushes,
} from "@/services/nudges/nudge-push";
import { deliverPush } from "@/services/reminders/reminder-delivery";

import { prisma } from "@/lib/prisma";

jest.mock("@/lib/prisma", () => ({
  prisma: {
    proactiveNudge: { findMany: jest.fn(), updateMany: jest.fn() },
    notificationSettings: {
      findUnique: jest.fn().mockResolvedValue({ nudges: true }),
    },
    userSettings: { findUnique: jest.fn().mockResolvedValue(null) },
  },
}));
jest.mock("@/lib/logger", () => ({
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));
jest.mock("@/services/reminders/reminder-delivery", () => ({
  deliverPush: jest.fn(),
}));

const nudges = jest.mocked(prisma.proactiveNudge);
const mockDeliver = jest.mocked(deliverPush);

const saved = {
  subject: process.env.VAPID_SUBJECT,
  publicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,
  privateKey: process.env.VAPID_PRIVATE_KEY,
};

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

const sub = { id: "s1", endpoint: "https://p.test/1", p256dh: "p", auth: "a" };
const nudge = (id: string, userId = "u1") => ({
  id,
  userId,
  title: `Title ${id}`,
  body: `Body ${id}`,
  deepLink: `/today?task=${id}`,
  user: { pushSubscriptions: [sub], nativePushTokens: [] },
});

beforeEach(() => {
  jest.clearAllMocks();
  process.env.VAPID_SUBJECT = "mailto:a@b.test";
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = "pub";
  process.env.VAPID_PRIVATE_KEY = "priv";
  // An APNs key alone would also count as a push channel.
  delete process.env.APNS_KEY_ID;
  delete process.env.APNS_TEAM_ID;
  delete process.env.APNS_PRIVATE_KEY;
  mockDeliver.mockResolvedValue(true);
});

afterAll(() => {
  restore("VAPID_SUBJECT", saved.subject);
  restore("NEXT_PUBLIC_VAPID_PUBLIC_KEY", saved.publicKey);
  restore("VAPID_PRIVATE_KEY", saved.privateKey);
});

describe("deliverNudgePushes", () => {
  it("does nothing without a VAPID or APNs key", async () => {
    delete process.env.VAPID_PRIVATE_KEY;
    await expect(deliverNudgePushes()).resolves.toEqual({ pushed: 0 });
    expect(nudges.findMany).not.toHaveBeenCalled();
  });

  it("asks only for unseen nudges of people who opted in and have a device", async () => {
    nudges.findMany.mockResolvedValue([]);
    await deliverNudgePushes();
    expect(nudges.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          deliveredAt: null,
          user: {
            notificationSettings: { is: { nudges: true } },
            OR: [
              { pushSubscriptions: { some: {} } },
              { nativePushTokens: { some: {} } },
            ],
          },
        }),
      })
    );
  });

  it("caps pushes per person and closes out the whole backlog", async () => {
    nudges.findMany.mockResolvedValue([
      nudge("a"),
      nudge("b"),
      nudge("c"),
      nudge("d"),
    ] as never);
    const result = await deliverNudgePushes(new Date("2026-10-19T10:00:00Z"));
    expect(result.pushed).toBe(MAX_NUDGE_PUSHES_PER_SWEEP);
    expect(mockDeliver).toHaveBeenCalledTimes(MAX_NUDGE_PUSHES_PER_SWEEP);
    expect(mockDeliver).toHaveBeenCalledWith(sub, {
      title: "Title a",
      body: "Body a",
      url: "/today?task=a",
      tag: "nudge:a",
    });
    expect(nudges.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["a", "b", "c", "d"] }, deliveredAt: null },
      data: { deliveredAt: new Date("2026-10-19T10:00:00Z") },
    });
  });

  it("counts each person separately", async () => {
    nudges.findMany.mockResolvedValue([
      nudge("a", "u1"),
      nudge("b", "u2"),
    ] as never);
    const result = await deliverNudgePushes();
    expect(result.pushed).toBe(2);
    expect(nudges.updateMany).toHaveBeenCalledTimes(2);
  });

  it("survives a failing push service and still closes the nudges", async () => {
    nudges.findMany.mockResolvedValue([nudge("a")] as never);
    mockDeliver.mockRejectedValue(new Error("Push provider returned 500"));
    await expect(deliverNudgePushes()).resolves.toEqual({ pushed: 0 });
    expect(nudges.updateMany).toHaveBeenCalledTimes(1);
  });
});

describe("one push per moment", () => {
  const overdue = (id: string, title: string, userId = "u1") => ({
    ...nudge(id, userId),
    type: "OVERDUE_TASK",
    title,
    body: "Overdue",
  });

  it("collapses several overdue tasks of one sweep into one push", async () => {
    nudges.findMany.mockResolvedValue([
      overdue("a", "Pay rent"),
      overdue("b", "Send the invoice"),
      overdue("c", "Book the dentist"),
    ] as never);
    const result = await deliverNudgePushes(new Date("2026-10-19T10:00:00Z"));
    expect(result.pushed).toBe(1);
    expect(mockDeliver).toHaveBeenCalledTimes(1);
    expect(mockDeliver).toHaveBeenCalledWith(sub, {
      title: "3 tasks overdue",
      body: "Pay rent, Send the invoice, Book the dentist",
      url: "/today",
      tag: "nudge:overdue",
    });
    expect(nudges.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["a", "b", "c"] }, deliveredAt: null },
      data: { deliveredAt: new Date("2026-10-19T10:00:00Z") },
    });
  });

  it("clips a long list of names to the body limit", () => {
    const [push] = planNudgePushes(
      ["a", "b", "c", "d"].map((id) =>
        overdue(id, `A long task name number ${id} that keeps going`)
      ) as never
    );
    expect(push.title).toBe("4 tasks overdue");
    // pushBody does the cutting when it is delivered.
    expect(push.body.startsWith("A long task name number a")).toBe(true);
  });

  it("leaves one overdue task as it is, with its own tag and link", () => {
    expect(planNudgePushes([overdue("a", "Pay rent")] as never)).toEqual([
      {
        title: "Pay rent",
        body: "Overdue",
        url: "/today?task=a",
        tag: "nudge:a",
      },
    ]);
  });

  it("keeps other nudges apart from the collapsed overdue push", () => {
    const planned = planNudgePushes([
      overdue("a", "Pay rent"),
      { ...nudge("f"), type: "FREE_TIME", title: "2 hours free today" },
      overdue("b", "Send the invoice"),
    ] as never);
    expect(planned.map((push) => push.title)).toEqual([
      "2 tasks overdue",
      "2 hours free today",
    ]);
  });

  it("drops an agent's task before counting, so one left is not collapsed", () => {
    expect(
      planNudgePushes([
        overdue("a", "[grok:Needt Social] Post: IG, X, Threads"),
      ] as never)
    ).toEqual([]);
    const planned = planNudgePushes([
      overdue("a", "[grok:Needt Social] Post"),
      overdue("b", "Pay rent"),
      overdue("c", "[claude] Review"),
    ] as never);
    expect(planned.map((push) => push.title)).toEqual(["Pay rent"]);
  });

  it("does not warn about devices when the only nudge was an agent's", async () => {
    nudges.findMany.mockResolvedValue([
      overdue("a", "[grok:Needt Social] Post"),
    ] as never);
    await expect(deliverNudgePushes()).resolves.toEqual({ pushed: 0 });
    expect(mockDeliver).not.toHaveBeenCalled();
    expect(nudges.updateMany).toHaveBeenCalledTimes(1);
  });
});
