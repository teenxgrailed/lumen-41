import { execFileSync } from "child_process";
import { join } from "path";

import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { sendUmamiEvent } from "@/lib/umami-server";

import { sharesUsage } from "../usage-pref";
import { sendAccountEvent } from "../usage-sharing";

jest.mock("@/lib/prisma", () => ({
  prisma: { userSettings: { findUnique: jest.fn() } },
}));
jest.mock("@/lib/umami-server", () => ({ sendUmamiEvent: jest.fn() }));
jest.mock("@/lib/logger", () => ({
  logger: { warn: jest.fn(), debug: jest.fn() },
}));

const find = (prisma as unknown as { userSettings: { findUnique: jest.Mock } })
  .userSettings.findUnique;
const send = sendUmamiEvent as jest.Mock;

beforeEach(() => jest.clearAllMocks());

describe("sharesUsage", () => {
  it("is on unless the account stored an off", () => {
    expect(sharesUsage(undefined)).toBe(true);
    expect(sharesUsage(null)).toBe(true);
    expect(sharesUsage({})).toBe(true);
    expect(sharesUsage({ usage: true })).toBe(true);
    expect(sharesUsage({ usage: false })).toBe(false);
  });

  /* The Settings switch reads the value the same way (readPref): anything that
     is not a boolean shows as the default. */
  it("reads a non-boolean as the default, as the switch shows it", () => {
    expect(sharesUsage({ usage: "false" })).toBe(true);
  });
});

describe("sendAccountEvent", () => {
  const event = () =>
    sendAccountEvent("user_1", "task_created", { a: 1 }, "pseudonym");

  it("sends by default: an account with no settings row", async () => {
    find.mockResolvedValue(null);
    await event();
    expect(find).toHaveBeenCalledWith({
      where: { userId: "user_1" },
      select: { prefs: true },
    });
    expect(send).toHaveBeenCalledWith(
      "task_created",
      { a: 1 },
      "app",
      "pseudonym"
    );
  });

  it("sends nothing when the account turned sharing off", async () => {
    find.mockResolvedValue({ prefs: { usage: false } });
    await event();
    expect(send).not.toHaveBeenCalled();
  });

  it("sends nothing when the preference cannot be read", async () => {
    find.mockRejectedValue(new Error("down"));
    await expect(event()).resolves.toBeUndefined();
    expect(send).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
  });

  it("reads the preference again before every send", async () => {
    find.mockResolvedValueOnce({ prefs: {} });
    find.mockResolvedValueOnce({ prefs: { usage: false } });
    await event();
    await event();
    expect(send).toHaveBeenCalledTimes(1);
  });
});

/* A new account-tied event must go through the gate above, not around it. */
describe("callers of sendUmamiEvent", () => {
  it("are only the gate and the helpers that carry no account", () => {
    const root = join(__dirname, "..", "..", "..");
    const files = execFileSync(
      "grep",
      ["-rlw", "sendUmamiEvent", "src", "scripts", "--exclude-dir=__tests__"],
      { cwd: root, encoding: "utf8" }
    )
      .trim()
      .split("\n")
      .sort();
    expect(files).toEqual([
      "src/lib/umami-server.ts",
      "src/lib/usage-sharing.ts",
    ]);
  });
});
