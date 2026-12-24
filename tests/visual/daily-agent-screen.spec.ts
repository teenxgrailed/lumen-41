import { computeHealth } from "@/services/daily-agent/health";
import {
  DAILY_AGENT_PROMPT_VERSION,
  platformGuides,
} from "@/services/daily-agent/prompt";
import { type Page, expect, test } from "@playwright/test";

import { DAILY_AGENT_SCREEN } from "@/lib/feature-flags-keys";
import { prisma } from "@/lib/prisma";

import { disableAgentHub, enableAgentHub } from "../helpers/agent-hub";
import { VISUAL_TEST_EMAIL, VISUAL_TEST_NOW } from "./fixtures";
import { signInVisualUser } from "./helpers";

/*
 * The Daily agent status screen on Agents → Agents (flag `daily_agent_screen`):
 * every state a person can meet, desktop and phone.
 *
 * GET /api/daily-agent is served from fixtures, not seeded through prisma: the
 * route computes health from the server's real clock, which `page.clock`
 * cannot freeze, so a seeded run would age into yellow and red between runs
 * and every date in the shot would drift. The fixtures have the shape of
 * `dailyAgentWithGuide` and sit on VISUAL_TEST_NOW (Thu 16 Jul 2026, 10:30,
 * Europe/Zurich). The health of each one comes from `computeHealth`, so the
 * shots carry the words the server really sends.
 */
const at = (day: number, hour: number, minute = 0) =>
  `2026-07-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00+02:00`;

const TIMES = [
  { hour: 7, minute: 0 },
  { hour: 13, minute: 0 },
  { hour: 19, minute: 0 },
];
const PROJECT_DMS = { id: "p-dms", name: "Demesures" };
const PROJECT_RESALE = { id: "p-resale", name: "Resale" };
const PROJECT_DE = { id: "p-de", name: "German B1" };

const REPORT = {
  itemId: "run-3",
  at: at(16, 7, 4),
  summary:
    "Thursday is full, so I moved 3 tasks to the next days.\nGave 1 German B1 task a date and added a first step to a stuck task.\n2 questions and 1 item to confirm need you.",
  data: {
    promptVersion: "2026-12-19.6",
    tasksReviewed: 14,
    tasksUpdated: 6,
    tasksCreated: 1,
    memoriesWritten: 1,
  },
  changes: [
    {
      taskId: "t1",
      title: "Edit lookbook sequence",
      action: "moved",
      project: PROJECT_DMS,
      from: "2026-07-16",
      to: "2026-07-21",
    },
    {
      taskId: "t2",
      title: "List Arc’teryx shell",
      action: "moved",
      project: PROJECT_RESALE,
      from: "2026-07-15",
      to: "2026-07-17",
    },
    {
      taskId: "t4",
      title: "Konjunktiv II exercises",
      action: "dated",
      project: PROJECT_DE,
      from: null,
      to: "2026-07-20",
    },
    {
      taskId: "t5",
      title: "Berlin roll contact sheet",
      action: "subtask",
      project: null,
    },
  ],
  questions: [
    {
      text: "List ACG parka has not moved in 21 days. Plan it for Friday or park it in Someday?",
      options: ["Friday", "Someday"],
      taskId: "t9",
      project: PROJECT_RESALE,
      answered: null,
    },
    {
      text: "Book B1 exam has no date. Put it on Mon 20 Jul?",
      options: ["Yes, Mon 20", "Later"],
      answered: "Later",
    },
  ],
  toConfirm: [
    {
      taskId: "t7",
      title: "Order hangtags",
      project: PROJECT_DMS,
      why: "Invoice mail on 13 Jul, no note that it was paid.",
      done: false,
      answered: null,
    },
  ],
};

const run = (
  id: string,
  status: string,
  day: number,
  hour: number,
  minute: number,
  result: string | null
) => ({
  itemId: id,
  status,
  openedAt: at(day, hour, minute),
  closedAt: status === "done" ? at(day, hour, minute + 2) : null,
  result,
});

const BASE = {
  enabled: true,
  setUp: true,
  active: true,
  runTime: TIMES[0],
  runTimes: TIMES,
  timezone: "Europe/Zurich",
  nextRunAt: at(16, 13) as string | null,
  promptVersion: DAILY_AGENT_PROMPT_VERSION,
  promptOutdated: false,
  agent: { id: "a1", name: "Claude", lastSeenAt: at(16, 7, 4) },
  prompt: "You are my daily Needt agent.",
  setup: platformGuides("07:00, 13:00 and 19:00"),
};

/** The health the server would send for these runs (newest first). */
function healthOf(
  runs: ReturnType<typeof run>[],
  options: { active?: boolean; since?: string; skip?: string } = {}
) {
  const h = computeHealth({
    enabled: true,
    now: new Date(VISUAL_TEST_NOW),
    onTimeMs: 14 * 60 * 60 * 1000,
    recurrence: {
      active: options.active ?? true,
      createdAt: new Date(options.since ?? at(1, 8)),
      lastSkipReason: options.skip ?? null,
      lastSkipAt: options.skip ? new Date(at(16, 6, 30)) : null,
    },
    occurrences: runs.map((r) => ({
      id: r.itemId,
      status: r.status === "missed" ? "cancelled" : r.status,
      createdAt: new Date(r.openedAt),
      closedAt: r.closedAt ? new Date(r.closedAt) : null,
    })),
  });
  return {
    status: h.status,
    reason: h.reason,
    lastRunAt: h.lastRunAt?.toISOString() ?? null,
  };
}

const report = (day: number, hour: number) => ({
  ...REPORT,
  at: at(day, hour, 2),
  data: { ...REPORT.data, promptVersion: DAILY_AGENT_PROMPT_VERSION },
});

const HEALTHY_RUNS = [
  run("run-3", "done", 16, 7, 0, "6 changed, 1 created, 2 questions"),
  run("run-2", "done", 15, 19, 0, "Nothing overdue, 1 memory saved"),
  run("run-1", "missed", 15, 13, 0, null),
  run("run-0", "failed", 15, 7, 0, null),
];
const HEALTHY = {
  ...BASE,
  health: healthOf(HEALTHY_RUNS),
  lastReport: report(16, 7),
  runs: HEALTHY_RUNS,
};

const LATE_RUNS = [
  run("run-3", "open", 16, 7, 0, null),
  run("run-1", "done", 15, 13, 0, "2 moved, 1 question"),
];
const LATE = {
  ...BASE,
  promptOutdated: true,
  health: healthOf(LATE_RUNS),
  lastReport: {
    ...report(15, 13),
    data: { ...REPORT.data, promptVersion: "2026-12-12.2" },
    questions: [REPORT.questions[0]],
    toConfirm: [],
  },
  runs: LATE_RUNS,
};

const FAILED_RUNS = [
  run("run-3", "failed", 16, 7, 0, null),
  run("run-2", "done", 15, 19, 0, "2 moved, 1 question"),
];
const FAILED = {
  ...BASE,
  health: healthOf(FAILED_RUNS),
  lastReport: { ...report(15, 19), questions: [], toConfirm: [] },
  runs: FAILED_RUNS,
};

const STOPPED_RUNS = [
  run("run-3", "missed", 15, 7, 0, null),
  run("run-2", "missed", 14, 7, 0, null),
  run("run-1", "done", 13, 7, 0, "2 moved, 1 question"),
];
const STOPPED = {
  ...BASE,
  health: healthOf(STOPPED_RUNS, { skip: "previous_open" }),
  lastReport: { ...report(13, 7), questions: [], toConfirm: [] },
  runs: STOPPED_RUNS,
};

const WAITING_RUNS = [run("run-0", "open", 16, 10, 0, null)];
const WAITING = {
  ...BASE,
  agent: null,
  health: healthOf(WAITING_RUNS, { since: at(16, 10) }),
  lastReport: null,
  runs: WAITING_RUNS,
};

const NOT_SET_UP = {
  ...BASE,
  setUp: false,
  active: false,
  runTime: null,
  runTimes: [],
  timezone: null,
  nextRunAt: null,
  agent: null,
  health: { status: "off", reason: "Not set up.", lastRunAt: null },
  lastReport: null,
  runs: [],
};

const PAUSED = {
  ...HEALTHY,
  active: false,
  nextRunAt: null,
  health: healthOf(HEALTHY_RUNS, { active: false }),
  lastReport: { ...report(16, 7), questions: [], toConfirm: [] },
};

/** `null`: the route answers 500, the load error. */
const STATES = {
  "not-set-up": { daily: NOT_SET_UP, attr: "empty" },
  waiting: { daily: WAITING, attr: "waiting" },
  healthy: { daily: HEALTHY, attr: "green" },
  late: { daily: LATE, attr: "yellow" },
  failed: { daily: FAILED, attr: "yellow" },
  stopped: { daily: STOPPED, attr: "red" },
  paused: { daily: PAUSED, attr: "off" },
  "load-error": { daily: null, attr: "error" },
} as const;

const json = (body: unknown) => ({
  status: 200,
  contentType: "application/json",
  body: JSON.stringify(body),
});

/** One agent, nothing else: the hub only has to draw the Agents tab. */
async function serveHub(page: Page, daily: unknown) {
  const overview = {
    agents: [
      {
        id: "a1",
        name: "Claude",
        kind: "other",
        skills: ["writing"],
        connection: "MCP",
        openItems: 0,
        heldItems: 0,
        lastSeenAt: at(16, 7, 4),
        limits: null,
        token: { preview: "nt_…a1", revoked: false, lastUsedAt: at(16, 7, 4) },
      },
    ],
    items: [],
    notes: [],
    reservations: [],
  };
  await page.route("**/api/agent-hub/overview**", (r) =>
    r.fulfill(json(overview))
  );
  await page.route("**/api/agent-hub/messages**", (r) =>
    r.fulfill(json({ threads: [] }))
  );
  await page.route("**/api/agent-hub/activity**", (r) =>
    r.fulfill(json({ windowDays: 7, nextCursor: null, events: [] }))
  );
  await page.route("**/api/agent-hub/recurrences**", (r) =>
    r.fulfill(json({ recurrences: [] }))
  );
  await page.route("**/api/agent-hub/webhooks**", (r) =>
    r.fulfill(json({ webhooks: [] }))
  );
  await page.route("**/api/agent-hub/badge**", (r) =>
    r.fulfill(json({ enabled: true, unread: 0 }))
  );
  await page.route("**/api/daily-agent**", (r) =>
    r.fulfill(daily ? json(daily) : { ...json({}), status: 500 })
  );
  await page.route("**/api/accounts", (r) => r.fulfill(json({ accounts: [] })));
  await page.route("**/api/mail/accounts", (r) =>
    r.fulfill(json({ accounts: [] }))
  );
  await page.route("**/api/integrations/catalog", (r) =>
    r.fulfill(json({ connections: [] }))
  );
}

async function userId() {
  const user = await prisma.user.findUnique({
    where: { email: VISUAL_TEST_EMAIL },
    select: { id: true },
  });
  expect(user).toBeTruthy();
  return user!.id;
}

/** The screen's flag for the visual user only, like the console's per-account override. */
async function enableScreen(id: string) {
  await prisma.featureFlag.upsert({
    where: { key: DAILY_AGENT_SCREEN },
    create: { key: DAILY_AGENT_SCREEN, enabled: false, rolloutPercentage: 0 },
    update: {},
  });
  await prisma.featureFlagOverride.upsert({
    where: { flagKey_userId: { flagKey: DAILY_AGENT_SCREEN, userId: id } },
    create: { flagKey: DAILY_AGENT_SCREEN, userId: id, enabled: true },
    update: { enabled: true },
  });
}

async function prepare(page: Page, theme: "dark" | "light", daily: unknown) {
  await page.clock.setFixedTime(new Date(VISUAL_TEST_NOW));
  await page.addInitScript(() => {
    localStorage.setItem("needt:quick-tip:last-shown-at", "9999999999999");
    localStorage.setItem("needt-visit-count", "0");
    localStorage.setItem("needt:agents-onboarded", "1");
  });
  await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
  const id = await userId();
  await enableAgentHub(id);
  await enableScreen(id);
  await signInVisualUser(page);
  await serveHub(page, daily);
  const res = await page.request.patch("/api/user-settings", {
    data: { theme },
  });
  expect(res.ok()).toBeTruthy();
}

async function settle(page: Page) {
  await page.addStyleTag({
    content:
      'nextjs-portal, .tsqd-parent-container, aside[aria-label="Quick Tip"] { display: none !important; }',
  });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur?.();
  });
  await page.mouse.move(0, 0);
  await page.waitForTimeout(400);
}

// The overrides are for this spec only: later specs share the visual user, and
// a live Agents item or panel would move their baselines.
test.afterAll(async () => {
  const id = await userId();
  await disableAgentHub(id);
  await prisma.featureFlagOverride.deleteMany({
    where: { flagKey: DAILY_AGENT_SCREEN, userId: id },
  });
});

// The Agents night is dark in both themes, so three states prove the light one.
const LIGHT = ["healthy", "late", "paused"];

for (const theme of ["dark", "light"] as const) {
  for (const [name, { daily, attr }] of Object.entries(STATES)) {
    if (theme === "light" && !LIGHT.includes(name)) continue;
    test(`Daily agent ${name}, ${theme}`, async ({ page }) => {
      const width = page.viewportSize()?.width ?? 0;
      test.skip(width >= 768 && width < 1024, "Desktop and phone only.");
      const phone = width < 768;
      // Tall enough that the whole panel is drawn, not one screenful of it.
      await page.setViewportSize({ width, height: 2600 });
      await prepare(page, theme, daily);
      await page.goto("/agents?tab=agents", { waitUntil: "domcontentloaded" });
      const panel = page.locator("[data-ag-daily-agent]");
      await expect(panel).toBeVisible({ timeout: 45_000 });
      await expect(panel).toHaveAttribute("data-dap-state", attr);
      await settle(page);
      // 8px is under the screenshot tolerance: a missing dot would pass.
      if (attr === "green" || attr === "yellow" || attr === "red") {
        await expect(panel.locator(".dap-hl > .dap-dot")).not.toHaveCSS(
          "background-color",
          "rgba(0, 0, 0, 0)"
        );
      }
      await expect(panel).toHaveScreenshot(
        `daily-agent-${name}-${phone ? "phone" : "desktop"}-${theme}.png`,
        { maxDiffPixelRatio: 0.01 }
      );
    });
  }
}
