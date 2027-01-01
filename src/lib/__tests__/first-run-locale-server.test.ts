import { applyFirstRunLocale } from "@/lib/first-run-locale-server";
import { prisma } from "@/lib/prisma";

jest.mock("@/lib/prisma", () => ({
  prisma: {
    userSettings: { findUnique: jest.fn(), updateMany: jest.fn() },
  },
}));

const settings = prisma.userSettings as unknown as {
  findUnique: jest.Mock;
  updateMany: jest.Mock;
};

const fresh = {
  timeZone: "UTC",
  weekStartDay: "sunday",
  timeFormat: "12h",
  prefs: { keep: "me" },
};
const berlin = { timeZone: "Europe/Berlin", locale: "de-DE" };

describe("applyFirstRunLocale", () => {
  beforeEach(() => jest.resetAllMocks());

  it("gives an account still on UTC the browser's zone, week and clock", async () => {
    settings.findUnique.mockResolvedValue(fresh);
    await applyFirstRunLocale("u1", berlin);
    expect(settings.updateMany).toHaveBeenCalledWith({
      where: { userId: "u1", timeZone: "UTC" },
      data: {
        timeZone: "Europe/Berlin",
        weekStartDay: "monday",
        timeFormat: "24h",
        prefs: { keep: "me", tzAutoSet: true },
      },
    });
  });

  it.each([
    ["a zone the person has", { ...fresh, timeZone: "Asia/Tokyo" }, berlin],
    [
      "a UTC the person chose",
      { ...fresh, prefs: { tzAutoSet: true } },
      berlin,
    ],
    ["no settings row", null, berlin],
    ["an unknown zone", fresh, { timeZone: "Mars/Base", locale: "de-DE" }],
    ["no zone sent", fresh, { timeZone: null, locale: null }],
  ])("writes nothing for %s", async (_name, stored, browser) => {
    settings.findUnique.mockResolvedValue(stored);
    await applyFirstRunLocale("u1", browser);
    expect(settings.updateMany).not.toHaveBeenCalled();
  });

  it("does not stop the connection when the database fails", async () => {
    settings.findUnique.mockRejectedValue(new Error("down"));
    await expect(applyFirstRunLocale("u1", berlin)).resolves.toBeUndefined();
  });
});
