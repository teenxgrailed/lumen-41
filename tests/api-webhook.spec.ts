import { type Page, expect, test } from "@playwright/test";

import { SETUP_PREF } from "@/components/needt3/connections/setup-keys";

import { createV3User, signInAs } from "./helpers/v3-user";

/*
 * The webhook address on the "Needt API" sheet: a bad one is refused with a
 * reason, a good one is saved with both events on, and Clear removes it. Each
 * step is checked over the API, the way a script would read it.
 */

const stored = async (page: Page) => {
  const res = await page.request.get("/api/connector-settings");
  expect(res.ok()).toBe(true);
  return (await res.json()) as {
    webhookUrl: string | null;
    webhookSchedule: boolean;
    webhookTaskComplete: boolean;
  };
};

test("a webhook address is saved and cleared from the API sheet", async ({
  page,
}) => {
  const user = await createV3User("api-webhook");
  await signInAs(page, user);
  // Skip Connections' first-visit setup, which covers the cards.
  await page.request.patch("/api/user-settings", {
    data: { prefs: { [SETUP_PREF]: "skipped" } },
  });
  await page.goto("/connections");
  await page.locator('[data-cn-connect="needt-api"]').click();

  const form = page.locator("[data-cn-webhook]");
  const field = form.getByLabel("Webhook");
  const save = form.getByRole("button", { name: "Save" });
  await expect(field).toBeEnabled();

  await field.fill("example.com/hook");
  await save.click();
  await expect(form.getByRole("alert")).toContainText("Enter a full address");

  // Passes the field's own check; the server refuses a private address.
  await field.fill("http://127.0.0.1/hook");
  await save.click();
  await expect(form.getByRole("alert")).toContainText("public");
  expect((await stored(page)).webhookUrl).toBeNull();

  await field.fill("https://example.com/needt-hook");
  await save.click();
  await expect
    .poll(async () => (await stored(page)).webhookUrl)
    .toBe("https://example.com/needt-hook");
  expect(await stored(page)).toMatchObject({
    webhookSchedule: true,
    webhookTaskComplete: true,
  });

  await form.getByRole("button", { name: "Clear" }).click();
  await expect.poll(async () => (await stored(page)).webhookUrl).toBeNull();
  await expect(field).toHaveValue("");
});
