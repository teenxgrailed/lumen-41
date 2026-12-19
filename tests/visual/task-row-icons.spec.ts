import { type Page, expect, test } from "@playwright/test";

import { prisma } from "@/lib/prisma";

import { VISUAL_TEST_EMAIL } from "./fixtures";
import { signInVisualUser } from "./helpers";

/*
 * The list of tasks with 36 rows, each starting with one icon: the brand its
 * title names (TikTok, Claude, Vinted, ...) in the text colour, else its
 * project's own mark (an emoji, or a dot in the project's colour), else a
 * quiet placeholder. A task with the icon the person picked keeps it. Rows
 * with a generic word ("Post office", "call") show the project's mark, never a
 * guessed brand. Desktop (1440 px) and phone (390 px), dark, one run each.
 * The clock and the due date are pinned to 23 Nov 2026 so the rows never
 * depend on the day CI runs.
 */
test.use({ serviceWorkers: "block" });
test.beforeEach(({}, info) => {
  test.skip(info.project.name === "tablet", "phone and desktop only");
});

const SHOT_NOW = "2026-11-23T10:30:00+01:00";
const SHOT_DAY = "2026-11-23";
const PREFIX = "visual-tri-";
const PROJECTS = [
  { id: `${PREFIX}p-content`, name: "Content", color: "#E07A5F", icon: "🎬" },
  { id: `${PREFIX}p-resale`, name: "Resale", color: "#3D8B6E", icon: "🧥" },
  { id: `${PREFIX}p-needt`, name: "Needt", color: "#6C7BDB", icon: null },
] as const;

// [title, project index (or null), stored icon (or null)]
const TASKS: ReadonlyArray<readonly [string, number | null, string | null]> = [
  ["Post a TikTok about the new drop", 0, null],
  ["Reply to Instagram DMs", 0, null],
  ["Upload the YouTube short", 0, null],
  ["Schedule the X thread", 0, null],
  ["Write the Telegram channel post", 0, null],
  ["Film the Grailed lookbook", 0, null],
  ["Pin the moodboard on Pinterest", 0, null],
  ["Ask Claude to review the brief", 2, null],
  ["Fix the ChatGPT prompt", 2, null],
  ["Merge the GitHub pull request", 2, null],
  ["Copy the Figma spacing tokens", 2, null],
  ["Move the roadmap into Notion", 2, null],
  ["Check Gmail for the Creem answer", 2, null],
  ["Answer the Product Hunt comments", 2, null],
  ["Relist the jacket on Vinted", 1, null],
  ["Ship the eBay parcel", 1, null],
  ["Photograph the new stock", 1, null],
  ["Take parcels to the post office", 1, null],
  ["Call the tailor about the zip", 1, null],
  ["Buy packaging tape", 1, null],
  ["Update the Shopify listing", 1, null],
  ["Тикток про новую коллекцию", 0, null],
  ["Ответить в инсте", 0, null],
  ["Спросить Грок про хештеги", 0, null],
  ["Plan the week", null, null],
  ["Renew the train pass", null, null],
  ["Read the German lesson", null, null],
  ["Order a new charger", 1, null],
  ["Write the pricing page copy", 2, null],
  ["Check the Discord server rules", 0, null],
  ["Watch the Spotify playlist import", null, null],
  ["Pay the Stripe invoice", 2, null],
  ["Set a task icon by hand", 1, "camera"],
  ["Claude task with the icon cleared back", 2, null],
  ["Instagram task the person moved to Telegram", 0, "telegram"],
  ["Reel for Threads and Instagram", 0, null],
];

test.afterEach(async () => {
  await prisma.task.deleteMany({ where: { id: { startsWith: PREFIX } } });
  await prisma.project.deleteMany({ where: { id: { startsWith: PREFIX } } });
});

async function seed() {
  const user = await prisma.user.findUniqueOrThrow({
    where: { email: VISUAL_TEST_EMAIL },
    select: { id: true },
  });
  const workspace = await prisma.workspace.findUniqueOrThrow({
    where: { personalOwnerId: user.id },
    select: { id: true },
  });
  for (const p of PROJECTS) {
    await prisma.project.create({
      data: {
        id: p.id,
        name: p.name,
        color: p.color,
        icon: p.icon,
        userId: user.id,
        workspaceId: workspace.id,
      },
    });
  }
  for (const [i, [title, project, icon]] of TASKS.entries()) {
    await prisma.task.create({
      data: {
        id: `${PREFIX}${String(i).padStart(2, "0")}`,
        title,
        icon,
        userId: user.id,
        workspaceId: workspace.id,
        projectId: project === null ? null : PROJECTS[project].id,
        status: "todo",
        isAutoScheduled: false,
        estimatedMinutes: 30,
        duration: 30,
        dueDate: new Date(`${SHOT_DAY}T00:00:00.000Z`),
      },
    });
  }
}

async function open(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("needt:quick-tip:last-shown-at", "9999999999999");
    localStorage.setItem("needt-visit-count", "0");
  });
  await page.clock.setFixedTime(new Date(SHOT_NOW));
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await signInVisualUser(page);
  await seed();
  const res = await page.request.patch("/api/user-settings", {
    data: { theme: "dark" },
  });
  expect(res.ok()).toBeTruthy();
  await page.goto("/tasks");
  await page.addStyleTag({
    content:
      'nextjs-portal, .tsqd-parent-container, aside[aria-label="Quick Tip"] { display: none !important; }',
  });
}

test("Task rows start with one icon, 36 tasks", async ({ page }, info) => {
  const phone = info.project.name === "mobile";
  await page.setViewportSize(
    phone ? { width: 390, height: 2400 } : { width: 1440, height: 1900 }
  );
  const tag = phone ? "390" : "1440";
  await open(page);
  const first = page.locator(
    `[data-task="${PREFIX}00"], [data-pk-row="${PREFIX}00"]`
  );
  await expect(first.first()).toBeVisible({ timeout: 60_000 });
  // the brand rows draw a mark; the check is that the list did draw them
  await expect(page.locator(".tk-mark").first()).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.waitForTimeout(500);
  await expect(page).toHaveScreenshot(`task-row-icons-${tag}-dark.png`, {
    animations: "disabled",
  });
});
