import { type Page, expect, test } from "@playwright/test";

import { VISUAL_TEST_NOW } from "./fixtures";
import { signInVisualUser } from "./helpers";

/*
 * Connections: Apps & services with a synced calendar and a mailbox that lost
 * access, the AI tools tab with two apps that signed in through Needt's OAuth,
 * and the Free promo. Accounts, apps and the plan are fixtures, so the shots
 * do not move with the CI database or the clock.
 */
const at = (minutesBefore: number) =>
  new Date(
    new Date(VISUAL_TEST_NOW).getTime() - minutesBefore * 60_000
  ).toISOString();

const ACCOUNTS = [
  {
    id: "a1",
    provider: "GOOGLE",
    email: "maks@example.com",
    calendars: [{ id: "c1", name: "Personal" }],
    needsReconnect: false,
    syncFailing: false,
    lastSync: at(12),
  },
];
const MAIL = {
  accounts: [
    {
      id: "m1",
      provider: "OUTLOOK",
      address: "maks@outlook.com",
      status: "ERROR",
      lastSyncAt: at(60 * 30),
    },
  ],
};
const APPS = {
  apps: [
    {
      id: "g1",
      clientName: "Claude",
      scopes: ["needt.read", "needt.write"],
      connectedAt: at(60 * 24 * 29),
      lastUsedAt: at(40),
    },
    {
      id: "g2",
      clientName: "Cursor",
      scopes: ["needt.read"],
      connectedAt: at(60 * 24 * 15),
      lastUsedAt: at(60 * 24),
    },
  ],
};
const billing = (plan: "PRO" | "FREE") => ({
  configured: true,
  plan,
  isTrial: false,
  trialEndsAt: null,
  status: "ACTIVE",
  interval: plan === "PRO" ? "month" : null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  canManageBilling: false,
  lifetimeAvailable: false,
  trialEligible: false,
});

/** The daily agent card: set up for 07:00, ran on time this morning. */
const DAILY_AGENT = {
  enabled: true,
  setUp: true,
  active: true,
  runTime: { hour: 7, minute: 0 },
  timezone: "Europe/Zurich",
  nextRunAt: at(-60 * 18),
  health: { status: "green", reason: "Ran on time.", lastRunAt: at(60 * 5) },
  lastReport: {
    itemId: "h1",
    at: at(60 * 5),
    summary:
      'Moved 3 overdue tasks to this week.\nGave 2 undated tasks a date.\nOne question: is "Renew permit" still needed?',
    data: { promptVersion: "2026-12-19.3", tasksUpdated: 3 },
    changes: [
      { taskId: "t1", action: "moved", title: "Send the invoice to Lena" },
      { taskId: "t2", action: "dated", title: "Renew the studio lease" },
      { taskId: "t3", action: "subtask", title: "Plan the March shoot" },
    ],
  },
  agent: { id: "a1", name: "Daily agent", lastSeenAt: at(60 * 5) },
  promptOutdated: false,
  prompt: "You are my daily Needt agent.",
  setup: [
    {
      platform: "claude",
      label: "Claude",
      mcpInScheduledRuns: true,
      steps: [
        "Connect Needt in Claude: Settings → Connectors (see the Claude card above).",
        "Open Scheduled in Claude's sidebar → New task (or claude.ai/code/routines → New task).",
        "Paste the prompt. Set it to run daily at 07:00.",
        "Choose the model Sonnet (fast and light on your plan).",
        'Make sure the Needt connector is on for the task and its tools are allowed, not "Always ask".',
        "Press Run now once and check that this card turns green.",
      ],
    },
  ],
};

async function prepare(page: Page, plan: "PRO" | "FREE") {
  await page.clock.setFixedTime(new Date(VISUAL_TEST_NOW));
  await page.addInitScript(() => {
    localStorage.setItem("needt:quick-tip:last-shown-at", "9999999999999");
    localStorage.setItem("needt-visit-count", "0");
  });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  const json = (body: unknown) => ({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
  await page.route("**/api/ai-settings", (r) =>
    r.fulfill(json({ hostedAvailable: true, hasApiKey: false }))
  );
  await page.route("**/api/accounts", (r) =>
    r.request().method() === "GET" ? r.fulfill(json(ACCOUNTS)) : r.continue()
  );
  await page.route("**/api/mail/accounts", (r) =>
    r.request().method() === "GET" ? r.fulfill(json(MAIL)) : r.continue()
  );
  await page.route("**/api/billing", (r) => r.fulfill(json(billing(plan))));
  await page.route("**/api/oauth/connected-apps", (r) => r.fulfill(json(APPS)));
  await page.route("**/api/personal-tokens", (r) =>
    r.fulfill(json({ tokens: [] }))
  );
  await page.route("**/api/daily-agent*", (r) => r.fulfill(json(DAILY_AGENT)));
  await signInVisualUser(page);
}

async function settle(page: Page) {
  await page.addStyleTag({
    content:
      'nextjs-portal, .tsqd-parent-container, aside[aria-label="Quick Tip"] { display: none !important; }',
  });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await expect(page.locator(".animate-pulse, .glass-skeleton")).toHaveCount(0, {
    timeout: 15_000,
  });
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur?.();
  });
  await page.mouse.move(0, 0);
  await page.waitForTimeout(350);
}

async function openTab(page: Page, name: RegExp) {
  await page.getByRole("tab", { name }).first().click();
}

test("Connections: apps and services", async ({ page }) => {
  await prepare(page, "PRO");
  await page.goto("/connections");
  await openTab(page, /Apps & services/);
  await expect(page.getByText("maks@example.com").first()).toBeVisible({
    timeout: 20_000,
  });
  // The phone row of a mailbox that lost access shows the reason, not the
  // address, so wait for its name.
  await expect(page.getByText("Outlook Mail").first()).toBeVisible();
  await settle(page);
  await expect(page).toHaveScreenshot("connections-apps.png");
});

test("Connections: AI tools with connected apps", async ({ page }) => {
  await prepare(page, "PRO");
  await page.goto("/connections");
  await openTab(page, /AI tools/);
  await expect(page.getByText("Connected apps").first()).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText("Cursor").first()).toBeVisible();
  await settle(page);
  await expect(page).toHaveScreenshot("connections-ai.png");
  // The Connected apps panel sits below the fold on the desktop and tablet.
  const panel = page.locator("[data-cn-apps]");
  if (await panel.count()) {
    await panel.scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await expect(panel).toHaveScreenshot("connections-ai-apps-panel.png");
  }
});

test("Connections: AI tools on Free", async ({ page }) => {
  await prepare(page, "FREE");
  await page.goto("/connections");
  await openTab(page, /AI tools/);
  await expect(
    page.getByText("Bring Needt into your AI tools").first()
  ).toBeVisible({ timeout: 20_000 });
  await settle(page);
  await expect(page).toHaveScreenshot("connections-ai-free.png");
});

for (const scheme of ["dark", "light"] as const) {
  test(`Connections: Telegram code (${scheme})`, async ({ page }) => {
    await prepare(page, "PRO");
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    // The app theme is a user setting, not the media query: set it, and put
    // the old value back so the other shots keep theirs.
    const before = await page.request.get("/api/user-settings");
    expect(before.ok()).toBeTruthy();
    const { theme: oldTheme } = (await before.json()) as { theme?: string };
    const set = await page.request.patch("/api/user-settings", {
      data: { theme: scheme },
    });
    expect(set.ok()).toBeTruthy();
    await page.route("**/api/channels", (r) =>
      r.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          channels: [{ channel: "telegram", configured: true, linked: false }],
        }),
      })
    );
    await page.route("**/api/channels/link-code", (r) =>
      r.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          channel: "telegram",
          code: "483920",
          expiresAt: new Date(
            new Date(VISUAL_TEST_NOW).getTime() + 10 * 60_000
          ).toISOString(),
          deepLink: "https://t.me/needtapp_bot?start=483920",
        }),
      })
    );
    await page.goto("/connections");
    await openTab(page, /Apps & services/);
    // The desktop card, or the phone row on narrow screens.
    const desk = page.locator('[data-cn-card="telegram"]');
    const phone = page.locator('[data-ppl-connect="telegram"]');
    await expect(desk.or(phone).first()).toBeVisible({ timeout: 20_000 });
    const onPhone = (await desk.count()) === 0;
    if (onPhone) {
      await phone.scrollIntoViewIfNeeded();
      await phone.click();
      await expect(page.locator("[data-ppl-tg-code]")).toBeVisible();
      // Bring the whole panel above the floating tab bar.
      await page
        .locator("[data-ppl-tg-copy]")
        .evaluate((el) => el.scrollIntoView({ block: "center" }));
    } else {
      await desk.scrollIntoViewIfNeeded();
      await desk.getByRole("button", { name: /^Connect$/ }).click();
      await expect(desk.locator("[data-cn-tg-code]")).toBeVisible();
    }
    await settle(page);
    const card = onPhone ? page : desk;
    try {
      await expect(card).toHaveScreenshot(`connections-telegram-${scheme}.png`);
    } finally {
      if (oldTheme) {
        await page.request.patch("/api/user-settings", {
          data: { theme: oldTheme },
        });
      }
    }
  });

  test(`Connections: daily agent card (${scheme})`, async ({ page }) => {
    await prepare(page, "PRO");
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    // The app theme is a user setting, not the media query (as the Telegram shot).
    const before = await page.request.get("/api/user-settings");
    expect(before.ok()).toBeTruthy();
    const { theme: oldTheme } = (await before.json()) as { theme?: string };
    const set = await page.request.patch("/api/user-settings", {
      data: { theme: scheme },
    });
    expect(set.ok()).toBeTruthy();
    await page.goto("/connections");
    await openTab(page, /AI tools/);
    // Desktop and tablet show the card; the phone shows one row.
    const card = page
      .locator('[data-cn-card="daily-agent"], [data-ppl-da]')
      .first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await settle(page);
    await card.scrollIntoViewIfNeeded();
    try {
      await expect(card).toHaveScreenshot(
        `connections-daily-agent-${scheme}.png`
      );
    } finally {
      if (oldTheme) {
        await page.request.patch("/api/user-settings", {
          data: { theme: oldTheme },
        });
      }
    }
  });
}
