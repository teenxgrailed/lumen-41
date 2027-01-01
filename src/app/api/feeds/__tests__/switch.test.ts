import { NextRequest } from "next/server";

import { authenticateRequest } from "@/lib/auth/api-auth";
import { prisma } from "@/lib/prisma";
import { enqueueCalendarSync, enqueueReschedule } from "@/lib/queue/enqueue";

import { PATCH } from "../[id]/route";

jest.mock("@/lib/auth/api-auth", () => ({ authenticateRequest: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  prisma: { calendarFeed: { update: jest.fn() } },
}));
jest.mock("@/lib/queue/enqueue", () => ({
  enqueueCalendarSync: jest.fn(),
  enqueueReschedule: jest.fn(),
}));
jest.mock("@/lib/calendar-webhooks/register", () => ({
  registerCalendarWebhookBestEffort: jest.fn(),
}));
jest.mock("@/lib/calendar-webhooks/outlook", () => ({
  disableOutlookSubscription: jest.fn(),
}));

const patch = async (enabled: boolean, type = "GOOGLE") => {
  jest.mocked(prisma.calendarFeed.update).mockResolvedValue({
    id: "f1",
    type,
    enabled,
  } as never);
  return PATCH(
    new NextRequest("http://localhost/api/feeds/f1", {
      method: "PATCH",
      body: JSON.stringify({ enabled }),
    }),
    { params: Promise.resolve({ id: "f1" }) }
  );
};

describe("switching a calendar", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest
      .mocked(authenticateRequest)
      .mockResolvedValue({ userId: "u1" } as never);
  });

  it("off: re-plans, without reading the calendar again", async () => {
    expect((await patch(false))?.status).toBe(200);
    expect(enqueueReschedule).toHaveBeenCalledWith("u1");
    expect(enqueueCalendarSync).not.toHaveBeenCalled();
  });

  it("on: reads the calendar again", async () => {
    await patch(true);
    expect(enqueueCalendarSync).toHaveBeenCalledWith("f1");
  });

  it("saves even when the queue is down", async () => {
    jest.mocked(enqueueReschedule).mockRejectedValue(new Error("redis"));
    expect((await patch(false))?.status).toBe(200);
  });
});
