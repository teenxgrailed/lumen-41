import { type Page, expect, test } from "@playwright/test";

import type { PopupView } from "@/lib/popups/types";
import { FEATURE_POPUPS, WHATS_NEW_DEFAULTS } from "@/lib/whats-new/features";

import { signInVisualUser } from "./helpers";

/*
 * The "What's new" feature pop-ups (v2), as the app draws them: the server's
 * answer (`/api/popups/next`) is a fixture built from the same registry the
 * server uses, so the shot is the wired path: PopupHost, PopupContent,
 * FeaturePopup or FeatureNotice. Twelve pop-ups, dark and light, at 1440 and
 * 390; then the notification card, the "Remind me" menu and the Settings
 * block. Pictures are frozen on their final frame (animations disabled).
 */
function view(slug: string, delivery: "popup" | "notification"): PopupView {
  const f = FEATURE_POPUPS.find((p) => p.slug === slug);
  if (!f) throw new Error(`no feature ${slug}`);
  return {
    id: `moment:feature:${f.slug}`,
    source: "feature",
    key: f.slug,
    kind: "update",
    badge: "New feature",
    title: f.title,
    body: f.line,
    bullets: [],
    imageUrl: null,
    primary: {
      label: f.primary.label,
      ...(f.primary.href ? { href: f.primary.href } : null),
      ...(f.primary.action ? { action: f.primary.action } : null),
    },
    secondary: f.secondary,
    cards: [],
    feature: null,
    delivery,
  };
}

async function open(
  page: Page,
  theme: "dark" | "light",
  popup: PopupView,
  ready: string
) {
  await page.addInitScript(() => {
    localStorage.setItem("needt:quick-tip:last-shown-at", "9999999999999");
    localStorage.setItem("needt-visit-count", "0");
    // Automated browsers never get a popup; this run is the exception.
    Object.defineProperty(navigator, "webdriver", { get: () => false });
  });
  await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
  await signInVisualUser(page);
  await page.route(/\/api\/popups\/next/, (route) =>
    route.fulfill({ json: { popup } })
  );
  await page.route(/\/api\/popups\/[^/]+\/event/, (route) =>
    route.fulfill({ json: { ok: true } })
  );
  const res = await page.request.patch("/api/user-settings", {
    data: { theme },
  });
  expect(res.ok()).toBeTruthy();
  await page.goto("/today");
  await page.addStyleTag({
    content:
      'nextjs-portal, .tsqd-parent-container, aside[aria-label="Quick Tip"] { display: none !important; }',
  });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  // The host looks once, a few seconds after load.
  await page.locator(ready).waitFor({ timeout: 45_000 });
  await page.waitForTimeout(900);
}

const popupReady = (slug: string) => `[data-pp="feature-${slug}"]`;

test.describe("desktop 1440", () => {
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== "desktop", "1440 shots run once");
  });
  for (const theme of ["dark", "light"] as const) {
    for (const { slug } of FEATURE_POPUPS) {
      test(`${slug}, ${theme}`, async ({ page }) => {
        await open(page, theme, view(slug, "popup"), popupReady(slug));
        await expect(page.locator(".pp-card")).toHaveScreenshot(
          `whatsnew-${slug}-1440-${theme}.png`,
          { animations: "disabled" }
        );
      });
    }
    test(`the Remind me menu, ${theme}`, async ({ page }) => {
      await open(page, theme, view("habits", "popup"), popupReady("habits"));
      await page.getByRole("button", { name: "Later" }).click();
      const menu = page.getByRole("menu", { name: "Remind me" });
      await expect(menu).toBeVisible();
      await expect(menu.getByRole("menuitem")).toHaveCount(4);
      await expect(page.locator(".pp-card")).toHaveScreenshot(
        `whatsnew-remind-menu-1440-${theme}.png`,
        {
          animations: "disabled",
          // The dates beside Tomorrow, In 3 days and Next week are the clock's.
          mask: [page.locator(".pp-fp-menu-i em")],
        }
      );
    });
    for (const slug of ["needs-you", "telegram-bot", "mcp"]) {
      test(`the notification card, ${slug}, ${theme}`, async ({ page }) => {
        await open(
          page,
          theme,
          view(slug, "notification"),
          '[data-pp="feature-notice"]'
        );
        await expect(page.locator(".wn-notice")).toHaveScreenshot(
          `whatsnew-notice-${slug}-1440-${theme}.png`,
          { animations: "disabled" }
        );
      });
    }
  }
});

test.describe("phone 390", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    serviceWorkers: "block",
  });
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== "mobile", "390-px shots run once");
  });
  for (const theme of ["dark", "light"] as const) {
    for (const { slug } of FEATURE_POPUPS) {
      test(`${slug}, ${theme}`, async ({ page }) => {
        await open(page, theme, view(slug, "popup"), popupReady(slug));
        await expect(page.locator(".pp-phone").first()).toHaveScreenshot(
          `whatsnew-${slug}-390-${theme}.png`,
          { animations: "disabled" }
        );
      });
    }
    test(`the Remind me menu, ${theme}`, async ({ page }) => {
      await open(page, theme, view("habits", "popup"), popupReady("habits"));
      await page.getByRole("button", { name: "Later" }).click();
      const menu = page.getByRole("menu", { name: "Remind me" });
      await expect(menu).toBeVisible();
      await expect(page.locator(".pp-phone").first()).toHaveScreenshot(
        `whatsnew-remind-menu-390-${theme}.png`,
        {
          animations: "disabled",
          mask: [page.locator(".pp-fp-menu-i em")],
        }
      );
    });
    test(`the notification card, ${theme}`, async ({ page }) => {
      await open(
        page,
        theme,
        view("needs-you", "notification"),
        '[data-pp="feature-notice"]'
      );
      await expect(page.locator(".wn-notice")).toHaveScreenshot(
        `whatsnew-notice-390-${theme}.png`,
        { animations: "disabled" }
      );
    });
  }
});

/** Settings, Notifications, What's new: the block exists only behind the flag. */
async function openSettingsBlock(page: Page, theme: "dark" | "light") {
  await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
  await signInVisualUser(page);
  await page.route(/\/api\/popups\/settings/, (route) =>
    route.fulfill({
      json: {
        productUpdates: true,
        whatsNewV2: true,
        whatsNew: WHATS_NEW_DEFAULTS,
      },
    })
  );
  const res = await page.request.patch("/api/user-settings", {
    data: { theme },
  });
  expect(res.ok()).toBeTruthy();
  await page.goto("/settings#alerts", { waitUntil: "domcontentloaded" });
  await page.addStyleTag({
    content:
      'nextjs-portal, .tsqd-parent-container, aside[aria-label="Quick Tip"] { display: none !important; }',
  });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  const group = page.getByText("Remind me about features I skipped").first();
  await group.waitFor({ timeout: 45_000 });
  await group.scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur?.();
  });
  await page.mouse.move(0, 0);
  await page.waitForTimeout(350);
}

test.describe("settings block, 1440", () => {
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== "desktop", "1440 shots run once");
  });
  for (const theme of ["dark", "light"] as const) {
    test(`What's new in Notifications, ${theme}`, async ({ page }) => {
      await openSettingsBlock(page, theme);
      const block = page
        .locator(".settings-sgroup")
        .filter({ hasText: "Remind me about features I skipped" });
      await expect(block).toHaveScreenshot(
        `whatsnew-settings-1440-${theme}.png`,
        { animations: "disabled" }
      );
    });
  }
});
