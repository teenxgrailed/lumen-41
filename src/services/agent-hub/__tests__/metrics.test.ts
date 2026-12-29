import { prisma } from "@/lib/prisma";
import { sendUmamiEvent } from "@/lib/umami-server";

import { trackHub } from "../metrics";

jest.mock("@/lib/prisma", () => ({
  prisma: { userSettings: { findUnique: jest.fn() } },
}));
jest.mock("@/lib/umami-server", () => ({
  sendUmamiEvent: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("@/lib/logger", () => ({ logger: { warn: jest.fn() } }));

const find = (prisma as unknown as { userSettings: { findUnique: jest.Mock } })
  .userSettings.findUnique;
const flush = () => new Promise((resolve) => setImmediate(resolve));
const completed = {
  name: "hub_item_completed",
  itemId: "i1",
  outcome: "failed",
} as const;

describe("trackHub", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    find.mockResolvedValue(null);
  });

  it("sends the event name apart from its data: ids, kinds, outcomes only", async () => {
    trackHub("u1", completed);
    await flush();
    expect(sendUmamiEvent).toHaveBeenCalledWith(
      "hub_item_completed",
      {
        itemId: "i1",
        outcome: "failed",
      },
      "app",
      undefined
    );
    trackHub("u1", { name: "agent_registered", agentId: "a1", kind: "claude" });
    await flush();
    expect(sendUmamiEvent).toHaveBeenLastCalledWith(
      "agent_registered",
      {
        agentId: "a1",
        kind: "claude",
      },
      "app",
      undefined
    );
  });

  it("sends nothing when the hub owner turned sharing off", async () => {
    find.mockResolvedValue({ prefs: { usage: false } });
    trackHub("u1", completed);
    await flush();
    expect(find).toHaveBeenCalledWith({
      where: { userId: "u1" },
      select: { prefs: true },
    });
    expect(sendUmamiEvent).not.toHaveBeenCalled();
  });

  it("sends nothing when the preference cannot be read", async () => {
    find.mockRejectedValue(new Error("down"));
    expect(() => trackHub("u1", completed)).not.toThrow();
    await flush();
    expect(sendUmamiEvent).not.toHaveBeenCalled();
  });
});
