import { type Page, expect, test } from "@playwright/test";

import { prisma } from "@/lib/prisma";

import { VISUAL_TEST_EMAIL } from "./fixtures";
import { signInVisualUser } from "./helpers";

/* A day with nothing on it at a time (owner complaint, 19.12.26): Home's
 * Anytime row is open, so the day's tasks are listed, not folded behind a
 * count. A task handed to a bot through Agent Hub (`[grok:...] ...`) stays out
 * of Home until "Show Agent Hub tasks and questions" is on; then it is listed
 * with the bot's mark. */

test.skip(({ viewport }) => {
  const w = viewport?.width ?? 0;
  return w >= 700 && w < 1024;
}, "Desktop and phone; the tablet draws the desktop face.");
test.use({ serviceWorkers: "block" });

const NOW = "2026-07-16T10:30:00+02:00";
const TODAY = new Date("2026-07-16T00:00:00+02:00");
const BOT_TITLE = "[grok:Needt Social] Post: IG, X, Threads";
const OWN = [
  "Write the onboarding email",
  "Review the pricing page copy",
  "Prepare the investor update",
];

async function seedUntimedDay() {
  const user = await prisma.user.findUniqueOrThrow({
    where: { email: VISUAL_TEST_EMAIL },
    select: { id: true },
  });
  const workspace = await prisma.workspace.findUniqueOrThrow({
    where: { personalOwnerId: user.id },
    select: { id: true },
  });
  const base = {
    userId: user.id,
    workspaceId: workspace.id,
    status: "todo",
    isAutoScheduled: false,
    dueDate: TODAY,
    estimatedMinutes: 30,
    duration: 30,
  };
  await prisma.dayPlan.deleteMany({ where: { userId: user.id } });
  // the fixtures' timed tasks go: nothing on the day has a time
  await prisma.task.deleteMany({ where: { userId: user.id } });
  await prisma.task.createMany({
    data: [
      // distinct creation times and a low-priority bot task: with equal
      // timestamps the Next pick was a coin toss, and a bot task in the Next
      // card wears no agent mark
      ...OWN.map((title, i) => ({
        ...base,
        id: `visual-untimed-${i}`,
        title,
        createdAt: new Date(TODAY.getTime() - (OWN.length - i) * 60_000),
      })),
      {
        ...base,
        id: "visual-untimed-bot",
        title: BOT_TITLE,
        priority: "low",
        createdAt: TODAY,
      },
    ],
  });
}

async function setShowAgentHub(page: Page, on: boolean | null) {
  const res = await page.request.patch("/api/user-settings", {
    data: { prefs: { showAgentHubTasks: on } },
  });
  expect(res.ok()).toBeTruthy();
}

test.afterEach(async ({ page }) => {
  await setShowAgentHub(page, null).catch(() => undefined);
});

async function openHome(page: Page, theme: "dark" | "light", show: boolean) {
  await page.clock.setFixedTime(new Date(NOW));
  // the day plan answered as switched off, as home-overbooked does
  await page.route("**/api/day-plan**", (route) =>
    route.fulfill({
      status: 404,
      contentType: "application/json",
      body: JSON.stringify({ error: "disabled" }),
    })
  );
  await page.addInitScript(() => {
    localStorage.setItem("needt:quick-tip:last-shown-at", "9999999999999");
    localStorage.setItem("needt-visit-count", "0");
  });
  await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
  await signInVisualUser(page);
  // the app theme is a user setting, not the media query
  const res = await page.request.patch("/api/user-settings", {
    data: { theme },
  });
  expect(res.ok()).toBeTruthy();
  await seedUntimedDay();
  await setShowAgentHub(page, show ? true : null);
  await page.goto("/today");
  await page.addStyleTag({
    content:
      'nextjs-portal, .tsqd-parent-container, aside[aria-label="Quick Tip"] { display: none !important; }',
  });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
}

for (const theme of ["light", "dark"] as const) {
  for (const show of [false, true]) {
    test(`Home with nothing timed, Agent Hub tasks ${show ? "shown" : "hidden"}, ${theme}`, async ({
      page,
    }) => {
      await openHome(page, theme, show);
      // Anytime is open without a tap: the day's own tasks are listed
      await expect(page.getByText(OWN[1]).first()).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByText(OWN[2]).first()).toBeVisible();
      if (show) {
        await expect(page.getByText(BOT_TITLE).first()).toBeVisible();
        //todo remove: diagnosis of the missing phone mark (2026-12-19)
        console.log(
          "BOTDIAG",
          await page
            .getByText(BOT_TITLE)
            .first()
            .evaluate((e) => {
              let n: Element = e;
              for (let i = 0; i < 4 && n.parentElement; i++) n = n.parentElement;
              return n.outerHTML.slice(0, 2000);
            })
        );
        await expect(page.locator("[data-task-agent]").first()).toBeVisible();
      } else {
        await expect(page.getByText(BOT_TITLE)).toHaveCount(0);
        await expect(page.locator("[data-task-agent]")).toHaveCount(0);
      }
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(350);
      await expect(page).toHaveScreenshot(
        `home-anytime-open-${show ? "agent-shown" : "agent-hidden"}-${theme}.png`,
        { animations: "disabled" }
      );
    });
  }
}
