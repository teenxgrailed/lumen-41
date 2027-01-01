import { type Page, expect, test } from "@playwright/test";

import { formatInTimeZone } from "@/lib/date-utils";
import { prisma } from "@/lib/prisma";

import { type V3User, createV3User, signInAs } from "./helpers/v3-user";

/*
 * The product's promise, end to end: type a task, and Needt puts it in the
 * calendar. Between October 2026 and January 2027 it did not: the new add line
 * never said the task was Needt's to place, and Plan my day answered "Nothing
 * to place". Whatever the add line looks like next, this has to hold.
 */

const TZ = "Europe/Zurich";

async function person(label: string): Promise<V3User> {
  const user = await createV3User(label);
  await prisma.userSettings.upsert({
    where: { userId: user.id },
    create: { userId: user.id, timeZone: TZ },
    update: { timeZone: TZ },
  });
  // Every day is a workday, so the day the suite runs on does not matter.
  await prisma.autoScheduleSettings.create({
    data: {
      userId: user.id,
      workDays: "[0,1,2,3,4,5,6]",
      workHourStart: 8,
      workHourEnd: 22,
      bufferMinutes: 0,
    },
  });
  return user;
}

const stored = (user: V3User, title: string) =>
  prisma.task.findFirst({ where: { userId: user.id, title } });

async function planMyDay(page: Page) {
  const done = page.waitForResponse((r) =>
    r.url().includes("/api/ai/plan-day")
  );
  await page
    .getByRole("button", { name: /Plan my day/ })
    .first()
    .click();
  expect((await done).status()).toBe(200);
}

test("a task typed in the app gets a time and stands in the calendar", async ({
  page,
}) => {
  const user = await person("by-hand");
  await signInAs(page, user);
  await page.goto("/today");
  await page.getByRole("button", { name: "New task" }).first().click();
  await page.getByPlaceholder("New task").fill("Call the landlord tomorrow");
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => (await stored(user, "Call the landlord"))?.id)
    .toBeTruthy();
  await page.getByRole("button", { name: "Cancel" }).click();

  await planMyDay(page);

  await expect
    .poll(async () => (await stored(user, "Call the landlord"))?.scheduledStart)
    .toBeTruthy();
  const start = (await stored(user, "Call the landlord"))!.scheduledStart!;
  await page.goto(
    `/calendar?date=${formatInTimeZone(start, TZ, "yyyy-MM-dd")}`
  );
  await expect(
    page.getByRole("main").getByText("Call the landlord").first()
  ).toBeVisible();
});

test("a task with a clock stays where the person put it", async ({ page }) => {
  const user = await person("by-hand-clock");
  await signInAs(page, user);
  await page.goto("/today");
  await page.getByRole("button", { name: "New task" }).first().click();
  await page.getByPlaceholder("New task").fill("Pay the rent tomorrow 15:00");
  // A line with a clock offers an event first; this one is a task.
  await page.getByRole("tab", { name: "Task" }).click();
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => (await stored(user, "Pay the rent"))?.scheduledStart)
    .toBeTruthy();
  const before = await stored(user, "Pay the rent");
  expect(before).toMatchObject({
    isAutoScheduled: false,
    scheduleLocked: true,
  });
  await page.getByRole("button", { name: "Cancel" }).click();

  // The button is off when nothing is left to place, so run the same thing.
  const run = await page.request.post("/api/ai/plan-day", { data: {} });
  expect(run.status()).toBe(200);

  expect((await stored(user, "Pay the rent"))!.scheduledStart).toEqual(
    before!.scheduledStart
  );
});
