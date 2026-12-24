import {
  answerLabel,
  cardButtons,
  changeCell,
  changeDate,
  healthLabel,
  healthTone,
  nextRunLabel,
  nextStep,
  reportCounts,
  runLine,
  runStatus,
  seenLabel,
  summaryLines,
  timesInputs,
  timesProblem,
  timesRow,
  timesSentence,
  whenLabel,
} from "../daily-agent-view";

// Local-time strings, so the day boundaries do not depend on the runner's zone.
const NOW = new Date("2026-12-19T21:40:00");
const T = [
  { hour: 7, minute: 0 },
  { hour: 13, minute: 0 },
  { hour: 19, minute: 0 },
];
const health = (status: string) =>
  ({ status, reason: "", lastRunAt: null }) as never;

describe("times", () => {
  it("says today, tomorrow and a date", () => {
    expect(whenLabel("2026-12-19T19:03:00", NOW)).toBe("Today, 19:03");
    expect(whenLabel("2026-12-18T19:01:00", NOW)).toBe("Fri 18 Dec, 19:01");
    expect(nextRunLabel("2026-12-20T07:00:00", NOW)).toBe("Tomorrow, 07:00");
    expect(nextRunLabel("2026-12-19T22:00:00", NOW)).toBe("Today, 22:00");
    expect(nextRunLabel("2026-12-22T07:00:00", NOW)).toBe("Tue 22 Dec, 07:00");
    expect(seenLabel("2026-12-19T19:03:00", NOW)).toBe("seen today, 19:03");
    expect(seenLabel("2026-12-17T19:03:00", NOW)).toBe("seen Thu 17 Dec");
  });

  it("returns nothing for a bad date", () => {
    expect(whenLabel("nope", NOW)).toBe("");
    expect(nextRunLabel("nope", NOW)).toBe("");
  });

  it("writes the run times as a sentence and as a row", () => {
    expect(timesSentence(T)).toBe("07:00, 13:00 and 19:00");
    expect(timesSentence(undefined)).toBe("07:00, 13:00 and 19:00");
    expect(timesSentence([{ hour: 7, minute: 30 }])).toBe("07:30");
    expect(timesRow(T)).toBe("07:00 · 13:00 · 19:00");
    expect(timesInputs(T)).toEqual(["07:00", "13:00", "19:00"]);
    expect(timesInputs([])).toEqual(["07:00", "13:00", "19:00"]);
  });

  it("allows 1 to 4 times on one minute", () => {
    expect(timesProblem(["07:00", "13:00", "19:00"])).toBeNull();
    expect(timesProblem(["07:30"])).toBeNull();
    expect(timesProblem([])).toMatch(/Add a time/);
    expect(timesProblem(["06:00", "09:00", "12:00", "15:00", "18:00"])).toMatch(
      /At most 4/
    );
    expect(timesProblem(["07:00", "13:30"])).toMatch(/same minute/);
    expect(timesProblem(["07:00", ""])).toMatch(/HH:MM/);
    expect(timesProblem(["07:00", "07:00"])).toMatch(/once/);
  });
});

describe("changes", () => {
  it("formats a date, an ISO date and no date", () => {
    expect(changeDate("2026-12-22")).toBe("Tue 22 Dec");
    expect(changeDate("2026-12-22T09:00:00.000Z")).toBe("Tue 22 Dec");
    expect(changeDate(null)).toBe("No date");
    expect(changeDate(undefined)).toBe("");
    expect(changeDate("soon")).toBe("");
  });

  it("draws a move, a date or nothing", () => {
    const base = { taskId: "t", title: "x", action: "moved", project: null };
    expect(
      changeCell({ ...base, from: "2026-12-19", to: "2026-12-22" })
    ).toEqual({ kind: "move", from: "Sat 19 Dec", to: "Tue 22 Dec" });
    expect(changeCell({ ...base, from: null, to: "2026-12-21" })).toEqual({
      kind: "move",
      from: "No date",
      to: "Mon 21 Dec",
    });
    expect(
      changeCell({ ...base, action: "created", to: "2026-12-21" })
    ).toEqual({ kind: "on", to: "on Mon 21 Dec" });
    expect(changeCell({ ...base, action: "subtask" })).toBeNull();
  });
});

describe("report", () => {
  it("splits the summary into lines", () => {
    expect(summaryLines("Moved 2.\n\n 1 question. \n")).toEqual([
      "Moved 2.",
      "1 question.",
    ]);
    expect(summaryLines(null)).toEqual([]);
  });

  it("counts only what the report sent", () => {
    expect(
      reportCounts({ tasksReviewed: 9, tasksUpdated: 2, memoriesWritten: 0 })
    ).toEqual([
      { n: 9, label: "reviewed" },
      { n: 2, label: "updated" },
      { n: 0, label: "saved to memory" },
    ]);
    expect(reportCounts({ tasksReviewed: "9" })).toEqual([]);
    expect(reportCounts(undefined)).toEqual([]);
  });

  it("words a stored answer", () => {
    expect(answerLabel("done")).toBe("Done");
    expect(answerLabel("not_yet")).toBe("Not yet");
    expect(answerLabel("Sunday")).toBe("Sunday");
  });
});

describe("health", () => {
  const on = { setUp: true, active: true };
  it("names each state", () => {
    expect(healthLabel({ ...on, health: health("green") })).toBe("Ran on time");
    expect(healthLabel({ ...on, health: health("yellow") })).toBe("Late");
    expect(healthLabel({ ...on, health: health("red") })).toBe("Not running");
    expect(healthLabel({ ...on, health: health("waiting") })).toBe(
      "Waiting for first run"
    );
    expect(
      healthLabel({ setUp: true, active: false, health: health("off") })
    ).toBe("Paused");
    expect(
      healthLabel({ setUp: false, active: false, health: health("off") })
    ).toBe("Not set up");
  });

  it("says whether a yellow run failed, was missed or is only late", () => {
    const yellow = { ...on, health: health("yellow") };
    expect(healthLabel({ ...yellow, runs: [{ status: "failed" }] })).toBe(
      "Last run failed"
    );
    expect(
      healthLabel({
        ...yellow,
        runs: [{ status: "open" }, { status: "missed" }],
      })
    ).toBe("Missed a run");
    expect(healthLabel({ ...yellow, runs: [{ status: "done" }] })).toBe("Late");
    expect(
      healthLabel({
        ...on,
        health: health("waiting"),
        runs: [{ status: "failed" }],
      })
    ).toBe("First run failed");
  });

  it("names one next step only when something is wrong", () => {
    const base = { ...on, promptOutdated: false };
    expect(nextStep({ ...base, health: health("green") }, "Claude")).toBeNull();
    expect(
      nextStep({ ...base, health: health("waiting") }, "Claude")
    ).toBeNull();
    expect(
      nextStep({ ...base, active: false, health: health("red") }, "Claude")
    ).toBeNull();
    expect(nextStep({ ...base, health: health("red") }, null)).toBe(
      "Next: press Run now, then run the scheduled task in your AI."
    );
  });

  it("colours only a verdict; paused and waiting are idle", () => {
    expect(healthTone({ ...on, health: health("green") })).toBe("green");
    expect(healthTone({ ...on, health: health("red") })).toBe("red");
    expect(healthTone({ ...on, health: health("waiting") })).toBe("idle");
    expect(
      healthTone({ setUp: true, active: false, health: health("green") })
    ).toBe("idle");
  });

  it("labels the runs", () => {
    expect(runStatus("done")).toEqual({ label: "Done", tone: "green" });
    expect(runStatus("missed")).toEqual({ label: "Missed", tone: "yellow" });
    expect(runStatus("failed")).toEqual({ label: "Failed", tone: "red" });
    expect(runStatus("open")).toEqual({ label: "Waiting", tone: "idle" });
    expect(runStatus("claimed")).toEqual({ label: "Claimed", tone: "idle" });
    expect(runLine({ status: "done", result: "2 moved" })).toBe("2 moved");
    expect(runLine({ status: "open", result: null })).toMatch(/pick it up/);
    expect(runLine({ status: "missed", result: null })).toMatch(/No report/);
  });
});

describe("cardButtons", () => {
  const base = { setUp: true, active: true, promptOutdated: false };
  it("leads with Resume and hides Run now while paused", () => {
    expect(
      cardButtons({ ...base, active: false, health: health("off") })
    ).toEqual({ show: ["resume", "copy"], primary: "resume" });
  });

  it("offers Run now, Copy prompt and Pause when running", () => {
    expect(cardButtons({ ...base, health: health("green") })).toEqual({
      show: ["run", "copy", "pause"],
      primary: null,
    });
  });

  it("leads with Run now when late or silent", () => {
    expect(cardButtons({ ...base, health: health("yellow") }).primary).toBe(
      "run"
    );
    expect(cardButtons({ ...base, health: health("red") }).primary).toBe("run");
  });

  it("leads with Copy prompt while outdated or waiting for the first run", () => {
    expect(
      cardButtons({ ...base, promptOutdated: true, health: health("yellow") })
        .primary
    ).toBe("copy");
    expect(cardButtons({ ...base, health: health("waiting") }).primary).toBe(
      "copy"
    );
  });

  it("only copies before setup", () => {
    expect(
      cardButtons({ ...base, setUp: false, health: health("off") })
    ).toEqual({ show: ["copy"], primary: null });
  });
});
