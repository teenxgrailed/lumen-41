import { isPlanDateOpen, openPlanWhere, todayKeyIn } from "../open-plan";
import { dayDate } from "./helpers";

// 23:30Z on the 19th: the 19th in UTC and Los Angeles, the 20th in Zurich.
const AT = new Date("2026-11-19T23:30:00Z");

describe("open day plan rule", () => {
  it("reads today on the person's wall clock", () => {
    expect(todayKeyIn(AT, "UTC")).toBe("2026-11-19");
    expect(todayKeyIn(AT, "America/Los_Angeles")).toBe("2026-11-19");
    expect(todayKeyIn(AT, "Europe/Zurich")).toBe("2026-11-20");
    expect(todayKeyIn(AT, "Not/AZone")).toBe("2026-11-19");
  });

  it("calls a plan open from today on and over before it", () => {
    expect(isPlanDateOpen(dayDate("2026-11-18"), AT, "UTC")).toBe(false);
    expect(isPlanDateOpen(dayDate("2026-11-19"), AT, "UTC")).toBe(true);
    expect(isPlanDateOpen(dayDate("2026-11-20"), AT, "UTC")).toBe(true);
    expect(isPlanDateOpen(dayDate("2026-11-19"), AT, "Europe/Zurich")).toBe(
      false
    );
  });

  it("builds the filter from the same day", () => {
    expect(openPlanWhere(AT, "Europe/Zurich")).toEqual({
      status: { in: ["draft", "active"] },
      date: { gte: dayDate("2026-11-20") },
    });
    expect(openPlanWhere(AT, "UTC", ["active"])).toEqual({
      status: { in: ["active"] },
      date: { gte: dayDate("2026-11-19") },
    });
  });
});
