import { type Page, expect, test } from "@playwright/test";
import { SubscriptionPlan } from "@prisma/client";

import { createV3User, signInAs } from "./helpers/v3-user";

/*
 * Focus modes on the setup view: Deep Focus starts a session that cannot be
 * ended early, Timeout makes an early end wait, and on Free both open the
 * paywall. The session is read back over the API.
 */

const running = async (page: Page) => {
  const res = await page.request.get("/api/focus/session");
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { session: { strictness: string } | null })
    .session;
};

const openSetup = async (page: Page) => {
  await page.goto("/today");
  await page.locator("[data-sb-focus]").click();
  await expect(page.locator('[data-fc-window="setup"]')).toBeVisible();
};

const mode = (page: Page, name: string) =>
  page.locator("[data-fc-mode]").getByRole("radio", { name, exact: true });

test("Timeout waits before it ends and Deep Focus cannot be ended", async ({
  page,
}) => {
  const user = await createV3User("focus-modes");
  await signInAs(page, user);
  await openSetup(page);
  await expect(mode(page, "Normal")).toHaveAttribute("aria-checked", "true");

  await mode(page, "Timeout").click();
  await page.locator("[data-fc-start]").click();
  await expect
    .poll(async () => (await running(page))?.strictness)
    .toBe("TIMEOUT");
  await page.locator("[data-fc-stop]").first().click();
  const end = page.locator("[data-fc-end-confirm]");
  await expect(end).toBeDisabled();
  await expect(end).toBeEnabled({ timeout: 10_000 });
  await end.click();
  await expect.poll(async () => await running(page)).toBeNull();

  await openSetup(page);
  await mode(page, "Deep Focus").click();
  await page.locator("[data-fc-start]").click();
  await expect
    .poll(async () => (await running(page))?.strictness)
    .toBe("DEEP_FOCUS");
  await expect(page.locator("[data-fc-locked]")).toBeVisible();
  await expect(page.locator("[data-fc-stop]")).toHaveCount(0);
});

test("on Free the strict modes open the paywall", async ({ page }) => {
  const user = await createV3User("focus-modes-free", {
    plan: SubscriptionPlan.FREE,
  });
  await signInAs(page, user);
  await openSetup(page);
  await expect(page.locator("[data-fc-mode] [data-pro-badge]")).toBeVisible();
  await mode(page, "Deep Focus").click();
  await expect(
    page
      .getByRole("dialog")
      .filter({ hasText: "Deep Focus is part of Pro" })
      .last()
  ).toBeVisible();
  await expect(mode(page, "Normal")).toHaveAttribute("aria-checked", "true");
});
