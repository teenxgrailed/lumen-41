import { pushOwnerAlert } from "@/services/agent-hub/alerts";
import { sendChannelTouch } from "@/services/channels/touch";

import { prisma } from "@/lib/prisma";

import { sweepDailyAgentHealth } from "../alerts";
import { dailyAgentEnabled, getDailyAgent } from "../service";

jest.mock("@/lib/prisma", () => ({
  prisma: { hubRecurrence: { findMany: jest.fn(), updateMany: jest.fn() } },
}));
jest.mock("@/services/agent-hub/alerts", () => ({ pushOwnerAlert: jest.fn() }));
jest.mock("@/services/channels/touch", () => ({
  sendChannelTouch: jest.fn(),
}));
jest.mock("../service", () => ({
  dailyAgentEnabled: jest.fn(),
  getDailyAgent: jest.fn(),
}));
jest.mock("@/lib/logger", () => ({
  logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn() },
}));

const db = prisma as unknown as {
  hubRecurrence: { findMany: jest.Mock; updateMany: jest.Mock };
};
const row = {
  id: "rec1",
  userId: "u1",
  workspaceId: "ws1",
  healthAlertKey: null as string | null,
};
const view = (status: string, itemId = "item2") => ({
  health: {
    status,
    key: status === "green" ? null : `${status}:${itemId}`,
    reason: "The last run was missed: it was not finished in time.",
  },
  runs: [{ itemId }],
});

beforeEach(() => {
  jest.clearAllMocks();
  (dailyAgentEnabled as jest.Mock).mockResolvedValue(true);
  (pushOwnerAlert as jest.Mock).mockResolvedValue({ sent: 1, skipped: false });
  (sendChannelTouch as jest.Mock).mockResolvedValue(1);
});

describe("sweepDailyAgentHealth", () => {
  it("alerts once for a missed run: push and Telegram", async () => {
    db.hubRecurrence.findMany.mockResolvedValue([row]);
    (getDailyAgent as jest.Mock).mockResolvedValue(view("yellow"));
    db.hubRecurrence.updateMany.mockResolvedValue({ count: 1 });
    expect(await sweepDailyAgentHealth()).toEqual({ alerted: 1 });
    expect(db.hubRecurrence.updateMany).toHaveBeenCalledWith({
      where: { id: "rec1", healthAlertKey: null },
      data: { healthAlertKey: "yellow:item2" },
    });
    expect(pushOwnerAlert).toHaveBeenCalledTimes(1);
    expect(sendChannelTouch).toHaveBeenCalledWith(
      "u1",
      expect.objectContaining({ kind: "reply", actions: [] })
    );
  });

  it("does not alert again for the same occurrence", async () => {
    db.hubRecurrence.findMany.mockResolvedValue([
      { ...row, healthAlertKey: "yellow:item2" },
    ]);
    (getDailyAgent as jest.Mock).mockResolvedValue(view("yellow"));
    expect(await sweepDailyAgentHealth()).toEqual({ alerted: 0 });
    expect(pushOwnerAlert).not.toHaveBeenCalled();
  });

  it("sends nothing when another worker claimed the alert first", async () => {
    db.hubRecurrence.findMany.mockResolvedValue([row]);
    (getDailyAgent as jest.Mock).mockResolvedValue(view("red"));
    db.hubRecurrence.updateMany.mockResolvedValue({ count: 0 });
    expect(await sweepDailyAgentHealth()).toEqual({ alerted: 0 });
    expect(pushOwnerAlert).not.toHaveBeenCalled();
  });

  it("clears the key when health is green again", async () => {
    db.hubRecurrence.findMany.mockResolvedValue([
      { ...row, healthAlertKey: "yellow:item1" },
    ]);
    (getDailyAgent as jest.Mock).mockResolvedValue(view("green"));
    db.hubRecurrence.updateMany.mockResolvedValue({ count: 1 });
    await sweepDailyAgentHealth();
    expect(db.hubRecurrence.updateMany).toHaveBeenCalledWith({
      where: { id: "rec1", healthAlertKey: "yellow:item1" },
      data: { healthAlertKey: null },
    });
    expect(pushOwnerAlert).not.toHaveBeenCalled();
  });

  it("skips accounts with the kill switch off", async () => {
    db.hubRecurrence.findMany.mockResolvedValue([row]);
    (dailyAgentEnabled as jest.Mock).mockResolvedValue(false);
    await sweepDailyAgentHealth();
    expect(getDailyAgent).not.toHaveBeenCalled();
  });

  it("gives the key back when quiet hours held the push and no chat got it", async () => {
    db.hubRecurrence.findMany.mockResolvedValue([row]);
    (getDailyAgent as jest.Mock).mockResolvedValue(view("yellow"));
    db.hubRecurrence.updateMany.mockResolvedValue({ count: 1 });
    (pushOwnerAlert as jest.Mock).mockResolvedValue({ sent: 0, skipped: true });
    expect(await sweepDailyAgentHealth()).toEqual({ alerted: 0 });
    expect(sendChannelTouch).not.toHaveBeenCalled();
    expect(db.hubRecurrence.updateMany).toHaveBeenLastCalledWith({
      where: { id: "rec1", healthAlertKey: "yellow:item2" },
      data: { healthAlertKey: null },
    });
  });
});
