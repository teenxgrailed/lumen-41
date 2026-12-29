import { type OccurrenceRow, computeHealth } from "../health";

const H = 60 * 60 * 1000;
const now = new Date("2026-12-19T12:00:00Z");
const ago = (h: number) => new Date(now.getTime() - h * H);
const rec = { active: true, createdAt: ago(24 * 10) };
const occ = (
  id: string,
  status: string,
  createdH: number,
  closedH: number | null
): OccurrenceRow => ({
  id,
  status,
  createdAt: ago(createdH),
  closedAt: closedH === null ? null : ago(closedH),
});

describe("computeHealth", () => {
  it("is off when not set up, paused or switched off", () => {
    expect(
      computeHealth({ recurrence: null, occurrences: [], enabled: true, now })
        .status
    ).toBe("off");
    expect(
      computeHealth({
        recurrence: { ...rec, active: false },
        occurrences: [],
        enabled: true,
        now,
      }).status
    ).toBe("off");
    expect(
      computeHealth({ recurrence: rec, occurrences: [], enabled: false, now })
        .status
    ).toBe("off");
  });

  it("waits for the first run after setup", () => {
    const r = computeHealth({
      recurrence: { active: true, createdAt: ago(3) },
      occurrences: [occ("a", "open", 1, null)],
      enabled: true,
      now,
    });
    expect(r.status).toBe("waiting");
  });

  it("is green when the last run finished on time", () => {
    const r = computeHealth({
      recurrence: rec,
      occurrences: [occ("b", "open", 1, null), occ("a", "done", 25, 24)],
      enabled: true,
      now,
    });
    expect(r.status).toBe("green");
    expect(r.lastRunAt).toEqual(ago(24));
  });

  it("is yellow when the latest run was missed", () => {
    const r = computeHealth({
      recurrence: rec,
      occurrences: [occ("b", "cancelled", 25, 1), occ("a", "done", 49, 30)],
      enabled: true,
      now,
    });
    expect(r).toMatchObject({ status: "yellow", occurrenceId: "b" });
  });

  it("is yellow when the latest run failed", () => {
    const r = computeHealth({
      recurrence: rec,
      occurrences: [occ("b", "failed", 2, 1), occ("a", "done", 25, 24)],
      enabled: true,
      now,
    });
    expect(r).toMatchObject({ status: "yellow", occurrenceId: "b" });
  });

  it("is yellow when the run is late but under 48 h", () => {
    const r = computeHealth({
      recurrence: rec,
      occurrences: [occ("b", "open", 3, null), occ("a", "done", 31, 30)],
      enabled: true,
      now,
    });
    expect(r.status).toBe("yellow");
  });

  it("is red after 48 h without a finished run", () => {
    const r = computeHealth({
      recurrence: rec,
      occurrences: [occ("c", "cancelled", 26, 2), occ("a", "done", 60, 50)],
      enabled: true,
      now,
    });
    expect(r.status).toBe("red");
    // One alert per streak: the key follows the last good run, not each miss.
    expect(r.occurrenceId).toMatch(/^since-/);
  });

  it("stays waiting, with a hint and no alert key, before the first run ever", () => {
    const r = computeHealth({
      recurrence: { active: true, createdAt: ago(49) },
      occurrences: [occ("a", "cancelled", 26, 2)],
      enabled: true,
      now,
    });
    expect(r).toMatchObject({ status: "waiting", occurrenceId: null });
    expect(r.reason).toMatch(/^No run yet\. Add the prompt to your AI/);
  });

  it("says plainly when the very first run failed", () => {
    const r = computeHealth({
      recurrence: { active: true, createdAt: ago(10) },
      occurrences: [occ("a", "failed", 8, 7)],
      enabled: true,
      now,
    });
    expect(r.status).toBe("waiting");
    expect(r.reason).toMatch(/first run failed/);
  });

  it("never prints the hub's skip codes", () => {
    const codes = [
      "hub_disabled",
      "plan",
      "plan_limit",
      "previous_open",
      "assignee_unavailable",
      "creator_unavailable",
      "invalid_rule",
      "daily_agent_off",
      "a_code_added_later",
    ];
    for (const lastSkipReason of codes) {
      const r = computeHealth({
        recurrence: { ...rec, lastSkipReason, lastSkipAt: ago(1) },
        occurrences: [occ("a", "done", 60, 50)],
        enabled: true,
        now,
      });
      expect(r.status).toBe("red");
      expect(r.reason).not.toMatch(/_|did not open:/);
    }
  });
});
