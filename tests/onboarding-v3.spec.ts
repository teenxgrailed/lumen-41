import { type Page, type TestInfo, expect, test } from "@playwright/test";

import { prisma } from "@/lib/prisma";

import { createV3User, signInAs } from "./helpers/v3-user";

/**
 * Onboarding v3 (/start): six screens. Walks them on the real planner, checks
 * the desktop board geometry the design fixes, and attaches a screenshot of
 * every screen at desktop and phone widths (the page is dark only on the
 * opening; "cats" is also shot under both OS colour schemes to prove there is
 * no theme switch). The shots are test attachments: CI uploads test-results/
 * and playwright-report/ as the visual review.
 */

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const LINE = "Call the landlord";

const screen = async (page: Page, step: string) =>
  expect(page.locator(".ob3")).toHaveAttribute("data-step", step);

async function shot(
  page: Page,
  label: string,
  testInfo: TestInfo,
  /* Entry animations are CSS; let the stage settle before the picture. */
  settle = 1400
) {
  await page.waitForTimeout(settle);
  await testInfo.attach(label, {
    body: await page.screenshot({ fullPage: false }),
    contentType: "image/png",
  });
}

const next = (page: Page) => page.locator(".ob3-cta").click();

/** tasks → week, with the person's own line. */
async function place(page: Page) {
  await page.goto("/start");
  await screen(page, "tasks");
  await expect(page.locator(".ob3-cta")).toBeDisabled();
  await page.getByLabel("One thing you have to do this week").fill(LINE);
  await page.getByRole("button", { name: "Find a place for it" }).click();
  await screen(page, "week");
  await expect(page.locator(".ob3-li.is-mine")).toContainText(LINE, {
    timeout: 20_000,
  });
}

/** An address in the middle opens only once a task is there: walk to it. */
async function toCats(page: Page) {
  await place(page);
  await next(page);
  await screen(page, "cats");
}

for (const [name, viewport] of [
  ["desktop", DESKTOP],
  ["phone", PHONE],
] as const) {
  test.describe(`onboarding v3 · ${name}`, () => {
    test.use({ viewport });

    test("a visitor walks to the account, and Back and reload keep it", async ({
      page,
    }, testInfo) => {
      await page.goto("/start");
      await screen(page, "tasks");
      await shot(page, `${name}-tasks`, testInfo);
      await place(page);
      await page.getByLabel(`Time of ${LINE}`).fill("17:00");
      await expect(page.locator(".ob3-time span")).toHaveText("17:00");
      await shot(page, `${name}-week`, testInfo);

      await next(page);
      await screen(page, "cats");
      await page.locator(".ob3-cat").first().click();
      await expect(page.locator(".ob3-cat-tick").first()).toHaveText("1");
      await shot(page, `${name}-cats`, testInfo);

      await next(page);
      await screen(page, "days");
      await expect(page.getByText("Workday hours")).toBeVisible();
      await shot(page, `${name}-days`, testInfo);

      await next(page);
      await screen(page, "account");
      await expect(page).toHaveURL(/\/start\?step=account$/);
      await shot(page, `${name}-account`, testInfo);

      await page.goBack();
      await screen(page, "days");
      await page.goForward();
      await screen(page, "account");
      await page.reload();
      await screen(page, "account");
      await expect(page.locator(".ob3-save")).toContainText(LINE);
    });

    test("signed in: the six screens write the week and open Home", async ({
      page,
    }, testInfo) => {
      const user = await createV3User(`ob3-walk-${name}`);
      await signInAs(page, user);
      await place(page);
      await page.getByRole("radio", { name: "Just the day" }).click();
      await expect(page.getByLabel(`Time of ${LINE}`)).toHaveCount(0);
      await next(page);
      await screen(page, "cats");
      await next(page);
      await screen(page, "days");
      await expect(page.getByText("Workday hours")).toHaveCount(0);
      await next(page);
      await screen(page, "opening");
      await expect(page.locator(".ob3")).toHaveClass(/is-dark/);
      await shot(page, `${name}-opening`, testInfo, 300);
      await page.waitForURL(/\/today/, { timeout: 30_000 });
      const task = await prisma.task.findFirst({
        where: { userId: user.id, title: LINE },
        select: { scheduledStart: true, isAutoScheduled: true },
      });
      expect(task).toEqual({ scheduledStart: null, isAutoScheduled: false });
    });

    test("an unconfirmed address waits on the inbox screen", async ({
      page,
    }, testInfo) => {
      const user = await createV3User(`ob3-verify-${name}`);
      await prisma.user.update({
        where: { id: user.id },
        data: { emailVerified: null },
      });
      await signInAs(page, user);
      await page.goto("/start?step=verify");
      await screen(page, "verify");
      await shot(page, `${name}-verify`, testInfo);
    });

    test("nothing comes to mind: three examples", async ({
      page,
    }, testInfo) => {
      await page.goto("/start");
      await page.getByRole("button", { name: "Nothing comes to mind" }).click();
      await screen(page, "week");
      const rows = page.locator("button.ob3-li");
      await expect(rows).toHaveCount(3, { timeout: 20_000 });
      await shot(page, `${name}-examples`, testInfo);
      await rows.first().click();
      await expect(rows.first()).toHaveAttribute("aria-pressed", "true");
      await page.getByRole("button", { name: "Continue" }).click();
      await screen(page, "cats");
    });
  });
}

test("a signed-out visitor cannot skip past the account screen", async ({
  page,
}) => {
  await page.goto("/start?step=card&billing=success");
  await expect(page).toHaveURL(/\/start\?step=account$/);
  await screen(page, "account");
});

test("the address of a screen that is gone still opens one", async ({
  page,
}) => {
  await place(page);
  await page.goto("/start?step=notify");
  await expect(page.getByText("Workday hours")).toBeVisible();
  await page.waitForTimeout(1000);
  await screen(page, "days");
});

test("an address in the middle with nothing said starts from the beginning", async ({
  page,
}) => {
  await page.goto("/start?step=cats");
  await expect(
    page.getByLabel("One thing you have to do this week")
  ).toBeVisible();
  await screen(page, "tasks");
});

test.describe("onboarding v3 · desktop board", () => {
  test.use({ viewport: DESKTOP });

  test("areas are a 4-column board of at most 624 px", async ({ page }) => {
    await toCats(page);
    const cats = page.locator(".ob3-cats");
    await expect(cats).toBeVisible();
    const columns = await cats.evaluate(
      (el) => getComputedStyle(el).gridTemplateColumns.split(" ").length
    );
    expect(columns).toBe(4);
    const box = await cats.boundingBox();
    expect(box!.width).toBeLessThanOrEqual(624 + 1);
    await expect(page.locator(".ob3-foot .ob3-back")).toBeVisible();
    await expect(page.locator(".ob3-cta")).toBeVisible();
    // The header shows three parts with fill lines.
    await expect(page.locator(".ob3-ph")).toHaveCount(3);
  });

  for (const scheme of ["light", "dark"] as const) {
    test(`no theme switch: cats looks the same under ${scheme}`, async ({
      browser,
    }, testInfo) => {
      const ctx = await browser.newContext({
        viewport: DESKTOP,
        colorScheme: scheme,
      });
      const page = await ctx.newPage();
      await toCats(page);
      await expect(page.locator(".ob3")).toHaveClass(/is-light/);
      await shot(page, `desktop-cats-os-${scheme}`, testInfo);
      await ctx.close();
    });
  }
});

test.describe("onboarding v3 · API", () => {
  test("the planner endpoint plans with the engine and refuses a week with no workdays", async ({
    request,
  }) => {
    const bad = await request.post("/api/onboarding/plan", {
      data: { answers: { workdays: [] }, timeZone: "UTC" },
    });
    expect(bad.status()).toBe(422);
    const ok = await request.post("/api/onboarding/plan", {
      data: {
        answers: { areas: ["work"], picks: ["work0", "work1"] },
        timeZone: "Europe/Zurich",
      },
    });
    expect(ok.status()).toBe(200);
    const { plan } = await ok.json();
    expect(plan.placed.length).toBeGreaterThan(0);
    // Nobody's calendar: no made-up meetings.
    expect(plan.events).toEqual([]);
  });
});
