import { PLAN_LIMITS } from "@/lib/plan-limits";

import {
  TRIAL_ENDED_WINDOW_MS,
  limitMoment,
  trialDaysLeft,
  trialMomentKey,
  trialMoments,
} from "../moments";
import { POPUP_LIMITS } from "../types";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-11-22T12:00:00Z");
const inFuture = (ms: number) => new Date(NOW.getTime() + ms);

describe("trial timeline", () => {
  it("says nothing while more than 3 days remain", () => {
    expect(trialMomentKey("TRIAL", inFuture(3 * DAY + 1000), NOW)).toBeNull();
  });

  it("is the 3-day moment from 3 days out", () => {
    expect(trialMomentKey("TRIAL", inFuture(3 * DAY), NOW)).toBe("trial:3d");
    expect(trialMomentKey("TRIAL", inFuture(2 * DAY), NOW)).toBe("trial:3d");
  });

  it("is the 1-day moment in the last day", () => {
    expect(trialMomentKey("TRIAL", inFuture(DAY), NOW)).toBe("trial:1d");
    expect(trialMomentKey("TRIAL", inFuture(60_000), NOW)).toBe("trial:1d");
  });

  it("is the ended moment after the trial lapses into Free, for a week", () => {
    expect(trialMomentKey("FREE", inFuture(-1000), NOW)).toBe("trial:ended");
    expect(trialMomentKey("FREE", inFuture(-TRIAL_ENDED_WINDOW_MS), NOW)).toBe(
      "trial:ended"
    );
    expect(
      trialMomentKey("FREE", inFuture(-TRIAL_ENDED_WINDOW_MS - 1000), NOW)
    ).toBeNull();
  });

  it("is silent for someone who paid", () => {
    expect(trialMomentKey("PRO", inFuture(-DAY), NOW)).toBeNull();
    expect(trialMomentKey("LIFETIME", inFuture(DAY), NOW)).toBeNull();
  });

  it("is silent without a trial", () => {
    expect(trialMomentKey("FREE", null, NOW)).toBeNull();
    expect(trialMoments("FREE", null, NOW)).toEqual([]);
  });

  it("counts midnights on the person's own clock, not blocks of 24 hours", () => {
    const now = new Date("2026-12-31T22:30:00Z"); // 23:30 in Zurich
    const ends = new Date("2027-01-02T08:00:00Z");
    expect(trialDaysLeft(ends, now, "Europe/Zurich")).toBe(2);
    // half an hour later it is already 1 January in Zurich
    const later = new Date("2026-12-31T23:10:00Z");
    expect(trialDaysLeft(ends, later, "Europe/Zurich")).toBe(1);
    expect(trialDaysLeft(ends, later, "America/New_York")).toBe(2);
    expect(trialDaysLeft(ends, later, null)).toBe(2);
    expect(trialDaysLeft(ends, new Date("2027-01-02T07:00:00Z"), "UTC")).toBe(
      0
    );
  });

  it.each([
    [3 * DAY, "Your trial ends in 3 days", 3],
    [2 * DAY, "Your trial ends in 2 days", 2],
    [DAY, "Your trial ends tomorrow", 1],
    [60 * 60 * 1000, "Your trial ends today", 0],
  ])("says the real day (%i ms left)", (left, title, daysLeft) => {
    const [c] = trialMoments("TRIAL", inFuture(left), NOW, "UTC");
    expect(c.view.title).toBe(title);
    expect(c.view.daysLeft).toBe(daysLeft);
  });

  it("gives a trial that ended no days", () => {
    const [c] = trialMoments("FREE", inFuture(-DAY), NOW, "UTC");
    expect(c.view.title).toBe("Your trial has ended");
    expect(c.view.daysLeft).toBeUndefined();
  });

  it("builds a trial candidate carrying no price", () => {
    const [c] = trialMoments("TRIAL", inFuture(DAY), NOW);
    expect(c.source).toBe("trial");
    expect(c.key).toBe("trial:1d");
    expect(c.view.id).toBe("moment:trial:trial:1d");
    expect(JSON.stringify(c.view)).not.toMatch(/\$\d/);
    expect(c.view.cards.map((x) => x.plan)).toEqual(["pro", "lifetime"]);
    expect(c.view.bullets.length).toBeGreaterThan(0);
  });
});

describe("limit moments", () => {
  it("exists only for a Free account", () => {
    expect(limitMoment("habits", "FREE")).not.toBeNull();
    expect(limitMoment("habits", "TRIAL")).toBeNull();
    expect(limitMoment("habits", "PRO")).toBeNull();
    expect(limitMoment("habits", "LIFETIME")).toBeNull();
  });

  it.each([...POPUP_LIMITS])("builds a card pair for %s", (limit) => {
    const c = limitMoment(limit, "FREE");
    expect(c?.source).toBe("limit");
    expect(c?.key).toBe(`limit:${limit}`);
    expect(c?.view.cards).toEqual([
      { plan: "pro", pick: "annual" },
      { plan: "lifetime", pick: "lifetime" },
    ]);
  });

  it("reads the Free limit from the plan table the server enforces", () => {
    const habits = limitMoment("habits", "FREE");
    expect(habits?.view.body).toContain(String(PLAN_LIMITS.FREE.habits));
    const schedule = limitMoment("auto_schedule", "FREE");
    expect(schedule?.view.body).toContain(
      String(PLAN_LIMITS.FREE.autoScheduledTasks)
    );
  });
});
