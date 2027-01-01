import { NextRequest } from "next/server";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { prisma } from "@/lib/prisma";
import { pushAllTaskBlocks, removeAllTaskBlocks } from "@/lib/task-block-push";

import { PATCH } from "../route";

jest.mock("@/lib/auth/api-auth", () => ({ authenticateRequest: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    calendarFeed: { findFirst: jest.fn() },
    autoScheduleSettings: { findUnique: jest.fn(), upsert: jest.fn() },
  },
}));
jest.mock("@/lib/task-block-push", () => ({
  pushAllTaskBlocks: jest.fn(async () => undefined),
  removeAllTaskBlocks: jest.fn(async () => undefined),
}));
jest.mock("@/lib/work-week-server", () => ({
  loadWeekHours: jest.fn(async () => []),
  saveWeekHours: jest.fn(),
  weekAfterLegacyWrite: jest.fn(),
}));

type Push = { pushTasksToCalendar: boolean; pushTasksFeedId: string | null };

const change = async (before: Push, after: Push) => {
  jest
    .mocked(prisma.autoScheduleSettings.findUnique)
    .mockResolvedValue(before as never);
  jest
    .mocked(prisma.autoScheduleSettings.upsert)
    .mockResolvedValue(after as never);
  return PATCH(
    new NextRequest("http://localhost/api/auto-schedule-settings", {
      method: "PATCH",
      body: JSON.stringify(after),
    })
  );
};

const off = { pushTasksToCalendar: false, pushTasksFeedId: "f1" };
const on = { pushTasksToCalendar: true, pushTasksFeedId: "f1" };

describe("showing tasks in Google Calendar", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest
      .mocked(authenticateRequest)
      .mockResolvedValue({ userId: "u1" } as never);
    jest
      .mocked(prisma.calendarFeed.findFirst)
      .mockResolvedValue({ id: "f1" } as never);
  });

  it("turned on: pushes the blocks at once", async () => {
    expect((await change(off, on))?.status).toBe(200);
    expect(pushAllTaskBlocks).toHaveBeenCalledWith("u1");
  });

  it("another calendar picked: moves them", async () => {
    await change(on, { ...on, pushTasksFeedId: "f2" });
    expect(pushAllTaskBlocks).toHaveBeenCalledWith("u1");
  });

  it("turned off: removes them and pushes nothing", async () => {
    await change(on, off);
    expect(removeAllTaskBlocks).toHaveBeenCalledWith("u1");
    expect(pushAllTaskBlocks).not.toHaveBeenCalled();
  });

  it("unchanged: does neither", async () => {
    await change(on, on);
    expect(pushAllTaskBlocks).not.toHaveBeenCalled();
    expect(removeAllTaskBlocks).not.toHaveBeenCalled();
  });
});
