import { type Page, expect, test } from "@playwright/test";

import { prisma } from "@/lib/prisma";

import { VISUAL_TEST_EMAIL, VISUAL_TEST_NOW } from "./fixtures";
import { signInVisualUser } from "./helpers";

/*
 * Docs quick functions (owner ask 19.12.26): the ⋯ menu (sort incl. Manual,
 * Pinned on top, Show filter, Select), select mode with its bar, the + menu
 * with templates one click away, and the editor's "/" menu with Today,
 * Tomorrow and New page. Desktop 1440 px and phone 390 px, light and dark.
 */

const ID = (name: string) => `visual-dq-${name}`;
const NOW = new Date(VISUAL_TEST_NOW).getTime();
const HOUR = 3_600_000;

const PAGES = [
  { id: "1", title: "Photo shoot checklist", ago: 1, pinned: true },
  { id: "2", title: "German B1 vocabulary", ago: 5, pinned: false },
  { id: "3", title: "Demesures drop plan", ago: 26, pinned: false },
  { id: "4", title: "Resale price notes", ago: 50, pinned: false },
] as const;

async function seed() {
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
        isFavorite: p.pinned,
        createdAt: new Date(NOW - 100 * 24 * HOUR),
        updatedAt: new Date(NOW - p.ago * HOUR),
      },
    });
  }
}

test.afterEach(async () => {
  await prisma.page.deleteMany({
    where: {
      OR: [
        { id: { startsWith: "visual-dq-" } },
        { parentId: { startsWith: "visual-dq-" } },
      ],
    },
  });
});

async function open(page: Page, theme: "dark" | "light", path = "/pages") {
  await page.addInitScript(() => {
    localStorage.setItem("needt:quick-tip:last-shown-at", "9999999999999");
    localStorage.setItem("needt-visit-count", "0");
  });
  await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
  await page.clock.setFixedTime(new Date(VISUAL_TEST_NOW));
  await signInVisualUser(page);
  await seed();
  const res = await page.request.patch("/api/user-settings", {
    data: { theme },
  });
  expect(res.ok()).toBeTruthy();
  await page.goto(path);
  await page.addStyleTag({
    content:
      'nextjs-portal, .tsqd-parent-container, aside[aria-label="Quick Tip"] { display: none !important; }',
  });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
}

const shot = (page: Page, name: string) =>
  expect(page).toHaveScreenshot(name, { animations: "disabled" });

for (const theme of ["light", "dark"] as const) {
  test.describe(`Docs quick functions, desktop, ${theme}`, () => {
    test.use({
      viewport: { width: 1440, height: 1000 },
      serviceWorkers: "block",
    });
    test.beforeEach(({}, info) => {
      test.skip(info.project.name !== "desktop", "desktop shots run once");
    });

    test("the ⋯ menu", async ({ page }) => {
      await open(page, theme);
      await expect(page.locator(".docs-card")).toHaveCount(5, {
        timeout: 60_000,
      });
      await page.locator("[data-docs-more]").click();
      await expect(
        page.getByRole("menuitem", { name: "Manual" })
      ).toBeVisible();
      await page.waitForTimeout(300);
      await shot(page, `docs-quick-menu-desktop-${theme}.png`);
    });

    test("select mode and its bar", async ({ page }) => {
      await open(page, theme);
      await expect(page.locator(".docs-card")).toHaveCount(5, {
        timeout: 60_000,
      });
      await page
        .locator(`.docs-card[data-ctx-id="${ID("2")}"]`)
        .click({ modifiers: ["ControlOrMeta"] });
      await page
        .locator(`.docs-card[data-ctx-id="${ID("3")}"]`)
        .click({ modifiers: ["ControlOrMeta"] });
      await expect(page.locator("[data-docs-bulk]")).toContainText(
        "2 selected"
      );
      await page.waitForTimeout(300);
      await shot(page, `docs-quick-select-desktop-${theme}.png`);
    });

    test("the + menu with templates", async ({ page }) => {
      await open(page, theme);
      await expect(page.locator(".docs-card")).toHaveCount(5, {
        timeout: 60_000,
      });
      await page.locator("[data-page-add]").click();
      await page.waitForTimeout(400);
      await shot(page, `docs-quick-add-desktop-${theme}.png`);
    });

    test("the slash menu: Today, Tomorrow, New page", async ({ page }) => {
      await open(page, theme, `/pages/${ID("2")}`);
      const doc = page.getByLabel("Page document");
      await doc.click({ timeout: 60_000 });
      await page.keyboard.press("Control+End");
      await page.keyboard.type("/to");
      await expect(
        page.getByRole("menu", { name: "Page commands" })
      ).toBeVisible();
      await expect(page.getByRole("menuitem", { name: /Today/ })).toBeVisible();
      await page.waitForTimeout(300);
      await shot(page, `docs-quick-slash-desktop-${theme}.png`);
    });
  });

  test.describe(`Docs quick functions, phone, ${theme}`, () => {
    test.use({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      serviceWorkers: "block",
    });
    test.beforeEach(({}, info) => {
      test.skip(info.project.name !== "mobile", "phone shots run once");
    });

    test("the slash menu on the phone", async ({ page }) => {
      await open(page, theme, `/pages/${ID("2")}`);
      const doc = page.getByLabel("Page document");
      await doc.click({ timeout: 60_000 });
      await page.keyboard.press("Control+End");
      await page.keyboard.type("/to");
      await expect(page.getByRole("menuitem", { name: /Today/ })).toBeVisible();
      await page.waitForTimeout(300);
      await shot(page, `docs-quick-slash-phone-${theme}.png`);
    });

    test("the docs list on the phone (unchanged face)", async ({ page }) => {
      await open(page, theme);
      await expect(page.locator(".pd-card")).toHaveCount(5, {
        timeout: 60_000,
      });
      await page.waitForTimeout(400);
      await shot(page, `docs-quick-list-phone-${theme}.png`);
    });
  });
}
