import { type Page, expect, test } from "@playwright/test";

import { prisma } from "@/lib/prisma";

import { VISUAL_TEST_EMAIL, VISUAL_TEST_NOW } from "./fixtures";
import { signInVisualUser } from "./helpers";

/*
 * Docs with and without "Show AI notes and memory" (owner decision 19.12.26).
 * Three pages a person wrote (plus the seeded design-notes page) and two an assistant created. Default: only the
 * person's three. Setting on: the assistant's two appear muted with the AI
 * mark. Light and dark, a 1440-px desktop and a 390-px phone.
 */

const ID = (name: string) => `visual-ai-${name}`;
const NOW = new Date(VISUAL_TEST_NOW).getTime();
const HOUR = 3_600_000;

const PAGES = [
  { id: "mine-1", title: "Photo shoot checklist", by: "HUMAN", ago: 1 },
  { id: "mine-2", title: "German B1 vocabulary", by: "HUMAN", ago: 5 },
  { id: "mine-3", title: "Demesures drop plan", by: "HUMAN", ago: 26 },
  { id: "ai-1", title: "Weekly review summary", by: "AI", ago: 2 },
  { id: "ai-2", title: "Agent notes: Needt launch", by: "AI", ago: 8 },
] as const;

async function seed(showAiNotes: boolean) {
  const user = await prisma.user.findUniqueOrThrow({
    where: { email: VISUAL_TEST_EMAIL },
    select: { id: true },
  });
  const workspace = await prisma.workspace.findUniqueOrThrow({
    where: { personalOwnerId: user.id },
    select: { id: true },
  });
  for (const p of PAGES) {
    await prisma.page.create({
      data: {
        id: ID(p.id),
        title: p.title,
        userId: user.id,
        workspaceId: workspace.id,
        createdBy: p.by,
        createdAt: new Date(NOW - 100 * 24 * HOUR),
        updatedAt: new Date(NOW - p.ago * HOUR),
      },
    });
  }
  await prisma.userSettings.updateMany({
    where: { userId: user.id },
    data: { showAiNotes },
  });
}

test.afterEach(async () => {
  await prisma.page.deleteMany({ where: { id: { startsWith: "visual-ai-" } } });
  await prisma.userSettings.updateMany({
    where: { user: { email: VISUAL_TEST_EMAIL } },
    data: { showAiNotes: false },
  });
});

async function open(page: Page, theme: "dark" | "light", show: boolean) {
  await page.addInitScript(() => {
    localStorage.setItem("needt:quick-tip:last-shown-at", "9999999999999");
    localStorage.setItem("needt-visit-count", "0");
  });
  await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
  await page.clock.setFixedTime(new Date(VISUAL_TEST_NOW));
  await signInVisualUser(page);
  await seed(show);
  const res = await page.request.patch("/api/user-settings", {
    data: { theme },
  });
  expect(res.ok()).toBeTruthy();
  await page.goto("/pages");
  await page.addStyleTag({
    content:
      'nextjs-portal, .tsqd-parent-container, aside[aria-label="Quick Tip"] { display: none !important; }',
  });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
}

for (const size of ["desktop", "phone"] as const) {
  test.describe(`Docs and AI notes, ${size}`, () => {
    test.use(
      size === "phone"
        ? {
            viewport: { width: 390, height: 844 },
            hasTouch: true,
            isMobile: true,
            serviceWorkers: "block",
          }
        : { viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" }
    );
    test.beforeEach(({}, info) => {
      test.skip(
        info.project.name !== (size === "phone" ? "mobile" : "desktop"),
        `${size} shots run once`
      );
    });
    const card = size === "phone" ? ".pd-card" : ".docs-card";

    for (const theme of ["light", "dark"] as const) {
      for (const show of [false, true]) {
        test(`Docs, AI notes ${show ? "shown" : "hidden"}, ${theme}`, async ({
          page,
        }) => {
          await open(page, theme, show);
          await expect(page.locator(card)).toHaveCount(show ? 6 : 4, {
            timeout: 60_000,
          });
          await expect(page.locator(`${card}.is-ai-note`)).toHaveCount(
            show ? 2 : 0
          );
          await page.waitForTimeout(400);
          await expect(page).toHaveScreenshot(
            `docs-ai-notes-${show ? "shown" : "hidden"}-${size}-${theme}.png`,
            { animations: "disabled" }
          );
        });
      }
    }
  });
}
