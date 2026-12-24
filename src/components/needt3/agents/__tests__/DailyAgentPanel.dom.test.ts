/**
 * @jest-environment jsdom
 *
 * The Daily agent panel: what each state draws from GET /api/daily-agent, and
 * that the buttons and answer chips POST the documented bodies.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import type { DailyAgentState } from "../../connections/useDailyAgent";
import { DailyAgentPanel } from "../DailyAgentPanel";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("@/lib/notifications", () => ({
  notify: { success: jest.fn(), error: jest.fn(), info: jest.fn() },
}));
const copyPrompt = jest.fn();
jest.mock("../../connections/DailyAgentCard", () => ({
  copyPrompt: (t: string) => copyPrompt(t),
}));

const T = [
  { hour: 7, minute: 0 },
  { hour: 13, minute: 0 },
  { hour: 19, minute: 0 },
];

function view(over: Partial<DailyAgentState> = {}): DailyAgentState {
  const at = new Date().toISOString();
  return {
    enabled: true,
    setUp: true,
    active: true,
    runTime: T[0],
    runTimes: T,
    timezone: "Europe/Zurich",
    nextRunAt: new Date(Date.now() + 3_600_000).toISOString(),
    health: {
      status: "green",
      reason: "Finished today, on schedule.",
      lastRunAt: at,
    },
    lastReport: {
      itemId: "item1",
      at,
      summary: "Moved 2 tasks.\n1 question needs you.",
      data: { promptVersion: "v1", tasksReviewed: 9, tasksUpdated: 2 },
      changes: [
        {
          taskId: "t1",
          title: "Edit lookbook",
          action: "moved",
          project: { id: "p1", name: "Demesures" },
          from: "2026-12-19",
          to: "2026-12-22",
        },
      ],
      questions: [
        {
          text: "Plan the parka for Sunday?",
          options: ["Sunday", "Someday"],
          answered: null,
        },
        {
          text: "Book B1 exam?",
          options: ["Yes", "Later"],
          answered: "Later",
        },
      ],
      toConfirm: [
        {
          taskId: "t7",
          title: "Order hangtags",
          project: null,
          why: "Invoice mail, no note it was paid.",
          done: false,
          answered: null,
        },
      ],
    },
    agent: { id: "a1", name: "Claude", lastSeenAt: at },
    promptVersion: "v1",
    promptOutdated: false,
    runs: [
      {
        itemId: "item1",
        status: "done",
        openedAt: at,
        closedAt: at,
        result: "6 changed",
      },
      {
        itemId: "item0",
        status: "missed",
        openedAt: at,
        closedAt: null,
        result: null,
      },
    ],
    prompt: "THE PROMPT",
    setup: [
      {
        platform: "claude",
        label: "Claude",
        mcpInScheduledRuns: true,
        steps: ["Step one"],
      },
    ],
    ...over,
  };
}

const posts: unknown[] = [];
let current: DailyAgentState;
let status = 200;

beforeEach(() => {
  posts.length = 0;
  copyPrompt.mockReset();
  status = 200;
  global.fetch = jest.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") posts.push(JSON.parse(String(init.body)));
    return {
      status,
      ok: status < 400,
      json: async () => current,
    } as Response;
  }) as unknown as typeof fetch;
});

let host: HTMLDivElement;
let root: Root;
async function mount(state: DailyAgentState) {
  current = state;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(h(DailyAgentPanel));
  });
  await act(async () => {});
}
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const q = (sel: string) => host.querySelector<HTMLElement>(sel);
const text = () => host.textContent ?? "";
const click = async (el: HTMLElement | null) => {
  expect(el).toBeTruthy();
  await act(async () => {
    el!.click();
  });
};
const buttonByText = (label: string) =>
  Array.from(host.querySelectorAll<HTMLElement>("button")).find(
    (b) => b.textContent?.trim() === label
  ) ?? null;

describe("DailyAgentPanel", () => {
  it("draws nothing when the daily agent is switched off (404)", async () => {
    status = 404;
    await mount(view());
    expect(host.innerHTML).toBe("");
  });

  it("a failed load says so and Retry loads again", async () => {
    status = 500;
    await mount(view());
    expect(q("[data-dap-error]")?.textContent).toBe(
      "Could not load the daily agent."
    );
    expect(q("[data-dap-empty]")).toBeNull();
    status = 200;
    await click(q("[data-dap-retry]"));
    await act(async () => {});
    expect(q("[data-dap-error]")).toBeNull();
    expect(q("[data-dap-health]")?.textContent).toBe("Ran on time");
  });

  it("draws the healthy state from the API only", async () => {
    await mount(view());
    expect(q("[data-ag-daily-agent]")?.getAttribute("data-dap-state")).toBe(
      "green"
    );
    expect(q("[data-dap-health]")?.textContent).toBe("Ran on time");
    expect(text()).toContain("07:00, 13:00 and 19:00");
    expect(text()).toContain("Latest report");
    expect(text()).toContain("Moved 2 tasks.");
    expect(text()).toContain("Edit lookbook");
    expect(text()).toContain("Demesures");
    expect(text()).toContain("Sat 19 Dec");
    expect(text()).toContain("Tue 22 Dec");
    expect(text()).toContain("reviewed");
    // counts the report did not send are not drawn
    expect(text()).not.toContain("saved to memory");
    expect(text()).toContain("You answered: Later");
    expect(text()).toContain("Up to date");
    expect(text()).toContain("Run history");
    expect(text()).toContain("6 changed");
    expect(text()).toContain("No report left in time");
    expect(q("[data-dap-run]")).toBeTruthy();
    expect(q("[data-dap-pause]")).toBeTruthy();
    expect(q("[data-dap-resume]")).toBeNull();
  });

  it("Run now posts run_now and shows the hint", async () => {
    await mount(view());
    expect(q("[data-dap-run-hint]")).toBeNull();
    await click(q("[data-dap-run]"));
    expect(posts).toEqual([{ action: "run_now" }]);
    expect(q("[data-dap-run-hint]")?.textContent).toBe(
      "Now run the scheduled task in Claude."
    );
  });

  it("Copy prompt copies the prompt from the API", async () => {
    await mount(view());
    await click(q("[data-dap-copy]"));
    expect(copyPrompt).toHaveBeenCalledWith("THE PROMPT");
  });

  it("the switch and Pause post pause; the switch on a paused agent posts resume", async () => {
    await mount(view());
    await click(q("[data-dap-pause]"));
    expect(posts).toEqual([{ action: "pause" }]);
    act(() => root.unmount());
    host.remove();

    posts.length = 0;
    await mount(
      view({
        active: false,
        nextRunAt: null,
        health: {
          status: "off",
          reason: "No runs until you resume.",
          lastRunAt: null,
        },
      })
    );
    expect(q("[data-dap-health]")?.textContent).toBe("Paused");
    expect(q("[data-dap-run]")).toBeNull();
    expect(q("[data-dap-resume]")).toBeTruthy();
    await click(q("[data-dap-switch]"));
    expect(posts).toEqual([{ action: "resume" }]);
  });

  it("an answer chip posts the option text for that question", async () => {
    await mount(view());
    await click(buttonByText("Sunday"));
    expect(posts).toEqual([
      {
        action: "answer",
        itemId: "item1",
        question: "Plan the parka for Sunday?",
        answer: "Sunday",
      },
    ]);
  });

  it("Done and Not yet post the task answer", async () => {
    await mount(view());
    await click(buttonByText("Done"));
    expect(posts).toEqual([
      { action: "answer", itemId: "item1", taskId: "t7", answer: "done" },
    ]);
    posts.length = 0;
    await click(buttonByText("Not yet"));
    expect(posts).toEqual([
      { action: "answer", itemId: "item1", taskId: "t7", answer: "not_yet" },
    ]);
  });

  it("Visits: Change opens the editor; a different minute blocks Save; Save posts the times", async () => {
    await mount(view());
    await click(q("[data-dap-visits-change]"));
    const inputs = host.querySelectorAll<HTMLInputElement>(".dap-time");
    expect(inputs).toHaveLength(3);
    const set = async (el: HTMLInputElement, value: string) => {
      const proto = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!;
      await act(async () => {
        proto.set!.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    await set(inputs[1], "13:30");
    expect(q("[data-dap-visits-edit]")?.textContent).toContain("same minute");
    expect((q("[data-dap-visits-save]") as HTMLButtonElement).disabled).toBe(
      true
    );
    await set(host.querySelectorAll<HTMLInputElement>(".dap-time")[1], "12:00");
    await click(q("[data-dap-visits-save]"));
    expect(posts).toEqual([
      {
        action: "setup",
        times: ["07:00", "12:00", "19:00"],
        timezone: expect.any(String),
      },
    ]);
  });

  it("yellow with an old prompt leads with Copy prompt and names the new version", async () => {
    await mount(
      view({
        promptOutdated: true,
        promptVersion: "v2",
        health: {
          status: "yellow",
          reason: "The 19:00 run is late.",
          lastRunAt: new Date().toISOString(),
        },
      })
    );
    expect(q("[data-dap-health]")?.textContent).toBe("Late");
    expect(q("[data-dap-outdated]")).toBeTruthy();
    expect(text()).toContain("There is a newer prompt.");
    expect(text()).not.toContain("v2");
    expect(q("[data-dap-next]")?.textContent).toBe(
      "Next: copy the new prompt into Claude, then press Run now."
    );
    expect(q("[data-dap-copy]")?.className).toContain("dap-ink");
  });

  it("red says Last report", async () => {
    await mount(
      view({
        health: {
          status: "red",
          reason: "No finished run for 48 hours.",
          lastRunAt: null,
        },
      })
    );
    expect(q("[data-dap-health]")?.textContent).toBe("Not running");
    expect(text()).toContain("Last report");
  });

  it("waiting shows the Claude steps instead of a report", async () => {
    await mount(
      view({
        lastReport: null,
        agent: null,
        runs: [],
        health: { status: "waiting", reason: "No run yet.", lastRunAt: null },
      })
    );
    expect(q("[data-dap-health]")?.textContent).toBe("Waiting for first run");
    expect(q("[data-dap-start]")?.textContent).toContain("Step one");
    expect(q("[data-dap-report]")).toBeNull();
    expect(text()).toContain("Not seen yet");
    expect(text()).toContain("No runs yet");
  });

  it("not set up shows the empty card and Set up posts the default times", async () => {
    await mount(
      view({
        setUp: false,
        active: false,
        runTime: null,
        runTimes: [],
        nextRunAt: null,
        lastReport: null,
        agent: null,
        runs: [],
        health: { status: "off", reason: "Not set up.", lastRunAt: null },
      })
    );
    expect(q("[data-dap-empty]")).toBeTruthy();
    expect(q("[data-dap-switch]")).toBeNull();
    expect(q("[data-dap-status]")).toBeNull();
    await click(q("[data-dap-setup]"));
    expect(posts).toEqual([
      {
        action: "setup",
        times: ["07:00", "13:00", "19:00"],
        timezone: expect.any(String),
      },
    ]);
  });
});
