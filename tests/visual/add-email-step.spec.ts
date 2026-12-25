import { expect, test } from "@playwright/test";

import { signInVisualUser } from "./helpers";

/*
 * "Add your email": the one step an account sees when it signed in without an
 * address (X returns none), and the check-inbox card after "Send link".
 * Light theme, desktop and phone.
 *
 * The status route is served from a fixture, so the signed-in visual user
 * (who has an address) is shown the gate as an email-less account would be;
 * the add-email request is answered with the neutral { sent: true }, no mail
 * goes anywhere.
 */
const STATUS = { email: null, verified: false, required: true };

for (const state of ["ask", "sent"] as const) {
  test(`Add your email, ${state}, light`, async ({ page }) => {
    const width = page.viewportSize()?.width ?? 0;
    test.skip(width >= 768 && width < 1024, "Desktop and phone only.");
    const phone = width < 768;
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    await signInVisualUser(page);
    await page.route("**/api/auth/email-verification/status", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(STATUS),
      })
    );
    await page.route("**/api/auth/email-verification/add-email", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ sent: true }),
      })
    );
    await page.goto("/today", { waitUntil: "domcontentloaded" });
    const screen = page.locator('[data-auth-screen="add-email"]');
    await expect(screen).toBeVisible({ timeout: 45_000 });
    if (state === "sent") {
      await page.getByLabel("Email").fill("ana@example.com");
      await page.locator("[data-auth-add-email-send]").click();
      await expect(
        page.locator('[data-auth-screen="check-inbox"]')
      ).toBeVisible();
    }
    await page.evaluate(async () => {
      await document.fonts.ready;
      (document.activeElement as HTMLElement | null)?.blur?.();
    });
    await page.mouse.move(0, 0);
    await page.waitForTimeout(600);
    await expect(page).toHaveScreenshot(
      `add-email-${state}-${phone ? "phone" : "desktop"}-light.png`,
      { maxDiffPixelRatio: 0.01 }
    );
  });
}
