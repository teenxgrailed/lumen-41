import { type Page, expect, test } from "@playwright/test";

import { addCalendarDays, formatInTimeZone, newDate } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";

import { createV3User, signInAs } from "./helpers/v3-user";

/*
 * "Just the day" (Settings → Your day → New tasks): a task without a time gets
 * a day and no hour. The two screens it shows on are also written to
 * test-results/just-the-day, for a look by eye.
 */
const SIZES = [
  { name: "390", width: 390, height: 844, phone: true },
  { name: "1440", width: 1440, height: 900, phone: false },
] as const;

const TITLES = ["Call the landlord", "Pay the phone bill", "Buy a lamp"];
const LEFT = "Book the dentist";

async function shot(page: Page, name: string) {
  await page.addStyleTag({
    content:
      "nextjs-portal, .tsqd-parent-container { display: none !important; }",
  });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `test-results/just-the-day/${name}.png` });
}

for (const size of SIZES) {
  test.describe(`${size.name} px`, () => {
    test.use({
      viewport: { width: size.width, height: size.height },
      isMobile: size.phone,
      hasTouch: size.phone,
      colorScheme: "dark",
      timezoneId: "Europe/Zurich",
    });

    test("Just the day: the setting, and Home with no hours", async ({
      page,
    }) => {
      const user = await createV3User(`just-day-${size.name}`);
      await signInAs(page, user);
      const saved = await page.request.patch("/api/user-settings", {
        data: {
          theme: "dark",
          timeZone: "Europe/Zurich",
          prefs: { newTasks: "day" },
        },
      });
      expect(saved.ok()).toBeTruthy();

      // Today is named, so the shot does not depend on the hour CI runs at.
      const today = formatInTimeZone(newDate(), "Europe/Zurich", "yyyy-MM-dd");
      for (const title of TITLES) {
        const made = await page.request.post("/api/tasks", {
          data: {
            title,
            dueDate: today,
            estimatedMinutes: 30,
            priority: "none",
            defaultReminders: false,
          },
        });
        expect(made.ok()).toBeTruthy();
      }
      // One left open from yesterday.
      const yesterday = formatInTimeZone(
        addCalendarDays(newDate(), -1, "Europe/Zurich"),
        "Europe/Zurich",
        "yyyy-MM-dd"
      );
      const late = await page.request.post("/api/tasks", {
        data: {
          title: LEFT,
          dueDate: yesterday,
          estimatedMinutes: 45,
          priority: "none",
          defaultReminders: false,
        },
      });
      expect(late.ok()).toBeTruthy();
      const rows = await prisma.task.findMany({
        where: { userId: user.id },
        select: { scheduledStart: true, isAutoScheduled: true },
      });
      expect(rows).toHaveLength(TITLES.length + 1);
      for (const row of rows) {
        expect(row).toEqual({ scheduledStart: null, isAutoScheduled: false });
      }

      await page.goto("/today");
      // Anytime is open by itself: nothing has an hour.
      for (const title of TITLES) {
        await expect(page.getByText(title).first()).toBeVisible();
      }
      await expect(page.getByText("Left from yesterday")).toBeVisible();
      await expect(page.getByText(/\d+ overdue/)).toHaveCount(0);
      const move = page.getByRole("button", { name: "Move to today" });
      await expect(move).toBeVisible();
      await expect(page.getByText(LEFT).first()).toBeVisible();
      await move.scrollIntoViewIfNeeded();
      await shot(page, `home-${size.name}`);

      await page.goto("/settings#day");
      const choice = page.getByRole("radio", { name: "Just the day" });
      const group = page.getByRole("radiogroup", { name: "New tasks" });
      await expect(group).toBeVisible();
      // The row in the middle, so the line under it is in the shot too.
      await group.evaluate((node) => node.scrollIntoView({ block: "center" }));
      await expect(choice).toBeChecked();
      await shot(page, `settings-your-day-${size.name}`);
    });
  });
}
