import { EmailService } from "@/lib/email/email-service";
import { prisma } from "@/lib/prisma";

import { deliverTaskReminder } from "../reminder-delivery";

jest.mock("@/lib/prisma", () => ({
  prisma: {
    taskReminder: {
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    notificationSettings: { findUnique: jest.fn() },
    userSettings: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/email/email-service", () => ({
  EmailService: { sendEmail: jest.fn() },
}));
jest.mock("@block65/webcrypto-web-push", () => ({
  buildPushPayload: jest
    .fn()
    .mockResolvedValue({ method: "POST", headers: {}, body: "x" }),
}));
jest.mock("@/lib/queue/enqueue", () => ({
  scheduleReminderDelivery: jest.fn(),
}));
jest.mock("@/lib/logger", () => ({
  logger: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn().mockResolvedValue(undefined),
    error: jest.fn(),
  },
}));

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const now = new Date("2026-10-27T13:50:00.000Z");
const start = new Date("2026-10-27T14:00:00.000Z");

function reminder(over: object = {}) {
  return {
    id: "r1",
    userId: "u1",
    taskId: "t1",
    eventId: null,
    title: null,
    kind: "BEFORE_START",
    offsetMinutes: 10,
    atTime: null,
    fireAt: null,
    snoozedUntil: null,
    channels: ["email"],
    deliveredAt: null,
    canceledAt: null,
    task: {
      id: "t1",
      title: "Write the brief",
      isArchived: false,
      status: "todo",
      scheduledStart: start,
      deadline: null,
      dueDate: null,
    },
    event: null,
    user: {
      email: "a@b.test",
      emailVerified: new Date(),
      pushSubscriptions: [],
      nativePushTokens: [],
      userSettings: { timeZone: "UTC" },
    },
    ...over,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  db.taskReminder.updateMany.mockResolvedValue({ count: 1 });
  db.userSettings.findUnique.mockResolvedValue({ timeZone: "UTC" });
  db.notificationSettings.findUnique.mockResolvedValue(null);
});

describe("deliverTaskReminder", () => {
  it("skips a job whose task has moved later, without claiming it", async () => {
    db.taskReminder.findUnique.mockResolvedValue(
      reminder({
        task: {
          ...reminder().task,
          scheduledStart: new Date("2026-10-27T16:00:00.000Z"),
        },
      })
    );
    await expect(deliverTaskReminder("r1", now)).resolves.toEqual({
      delivered: false,
      skipped: true,
    });
    expect(db.taskReminder.updateMany).not.toHaveBeenCalled();
  });

  it("cancels the reminder of a completed task", async () => {
    db.taskReminder.findUnique.mockResolvedValue(
      reminder({ task: { ...reminder().task, status: "completed" } })
    );
    await deliverTaskReminder("r1", now);
    expect(db.taskReminder.update).toHaveBeenCalledWith({
      where: { id: "r1" },
      data: { canceledAt: now },
    });
    expect(EmailService.sendEmail).not.toHaveBeenCalled();
  });

  it("cancels the reminder of a task in Trash", async () => {
    db.taskReminder.findUnique.mockResolvedValue(
      reminder({ task: { ...reminder().task, trashedAt: now } })
    );
    await deliverTaskReminder("r1", now);
    expect(db.taskReminder.update).toHaveBeenCalledWith({
      where: { id: "r1" },
      data: { canceledAt: now },
    });
    expect(EmailService.sendEmail).not.toHaveBeenCalled();
  });

  it("never reminds about an idea: the reminder is closed, nothing is sent", async () => {
    db.taskReminder.findUnique.mockResolvedValue(
      reminder({ task: { ...reminder().task, kind: "IDEA" } })
    );
    await expect(deliverTaskReminder("r1", now)).resolves.toEqual({
      delivered: false,
      skipped: true,
    });
    expect(db.taskReminder.update).toHaveBeenCalledWith({
      where: { id: "r1" },
      data: { canceledAt: now },
    });
    expect(db.taskReminder.updateMany).not.toHaveBeenCalled();
    expect(EmailService.sendEmail).not.toHaveBeenCalled();
  });

  it("sends no email for a deadline or reminder, even with an email channel", async () => {
    for (const channels of [["push", "email"], ["email"], null]) {
      db.taskReminder.findUnique.mockResolvedValue(
        reminder({
          channels,
          kind: "BEFORE_DEADLINE",
          task: { ...reminder().task, scheduledStart: null, deadline: start },
        })
      );
      await deliverTaskReminder("r1", now);
    }
    expect(EmailService.sendEmail).not.toHaveBeenCalled();
  });

  it("sends when due, and marks it delivered", async () => {
    db.taskReminder.findUnique.mockResolvedValue(reminder());
    await expect(deliverTaskReminder("r1", now)).resolves.toEqual({
      delivered: true,
      skipped: false,
    });
    expect(db.taskReminder.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ deliveryStatus: "DELIVERED" }),
      })
    );
  });

  it("stays quiet in quiet hours but still lands in the bell", async () => {
    db.notificationSettings.findUnique.mockResolvedValue({
      quietHours: true,
      quietStart: "13:00",
      quietEnd: "15:00",
    });
    db.taskReminder.findUnique.mockResolvedValue(reminder());
    await expect(deliverTaskReminder("r1", now)).resolves.toEqual({
      delivered: true,
      skipped: false,
    });
    expect(EmailService.sendEmail).not.toHaveBeenCalled();
  });

  describe("push delivery", () => {
    const fetchMock = jest.fn();
    const sub = (id: string) => ({
      id,
      endpoint: `https://push.example.test/${id}`,
      p256dh: "p",
      auth: "a",
    });
    const withSubs = (ids: string[]) =>
      reminder({
        user: {
          ...reminder().user,
          pushSubscriptions: ids.map(sub),
          nativePushTokens: [],
        },
      });
    const saved = { ...process.env };

    beforeEach(() => {
      process.env.VAPID_SUBJECT = "mailto:push@example.com";
      process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = "public-key";
      process.env.VAPID_PRIVATE_KEY = "private-key";
      fetchMock.mockReset();
      global.fetch = fetchMock as unknown as typeof fetch;
    });
    afterAll(() => {
      process.env = saved;
    });

    it("throws and marks FAILED when every push is rejected, so the job retries", async () => {
      fetchMock.mockResolvedValue({ ok: false, status: 500 });
      db.taskReminder.findUnique.mockResolvedValue(withSubs(["a", "b"]));
      await expect(deliverTaskReminder("r1", now)).rejects.toThrow(
        "Push provider returned 500"
      );
      expect(db.taskReminder.update).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ deliveryStatus: "FAILED" }),
        })
      );
    });

    it("is still delivered when at least one push got through", async () => {
      fetchMock
        .mockResolvedValueOnce({ ok: false, status: 500 })
        .mockResolvedValueOnce({ ok: true, status: 201 });
      db.taskReminder.findUnique.mockResolvedValue(withSubs(["a", "b"]));
      await expect(deliverTaskReminder("r1", now)).resolves.toEqual({
        delivered: true,
        skipped: false,
      });
    });
  });
});

// Web push goes through safeFetch; these tests drive it with a fetch mock.
jest.mock("@/services/oauth/safe-fetch", () => ({
  ...jest.requireActual("@/services/oauth/safe-fetch"),
  safeFetch: (...args: unknown[]) =>
    (global.fetch as unknown as (...a: unknown[]) => unknown)(...args),
}));
