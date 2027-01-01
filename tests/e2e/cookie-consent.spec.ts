import { expect, test } from "@playwright/test";

// Every other spec starts with a saved choice (see tests/helpers/consent.ts);
// this one starts clean to prove who the banner asks.
test.use({ storageState: { cookies: [], origins: [] } });

test("an ad-link visit shows the cookie banner and No saves the choice", async ({
  page,
}) => {
  await page.goto("/privacy?utm_source=e2e", { waitUntil: "domcontentloaded" });
  const banner = page.getByRole("region", { name: "Cookie consent" });
  await expect(banner).toBeVisible();

  await banner.getByRole("button", { name: "No", exact: true }).click();
  await expect(banner).toBeHidden();

  const cookies = await page.context().cookies();
  expect(cookies.find((c) => c.name === "needt_consent")?.value).toBe(
    "declined"
  );
});

test("a visit without campaign tags shows no banner", async ({ page }) => {
  await page.goto("/privacy", { waitUntil: "networkidle" });
  await expect(
    page.getByRole("region", { name: "Cookie consent" })
  ).toHaveCount(0);
  expect(await page.context().cookies()).not.toContainEqual(
    expect.objectContaining({ name: "needt_utm" })
  );
});
