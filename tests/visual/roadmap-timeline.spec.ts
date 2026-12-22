import { type Page, expect, test } from "@playwright/test";

import { prisma } from "@/lib/prisma";

import { VISUAL_TEST_EMAIL, VISUAL_TEST_NOW } from "./fixtures";
import { signInVisualUser } from "./helpers";

/*
 * The Roadmap (behind `project_roadmap`, switched on for the visual user
 * here): a project with stages (done, now, waiting), a project with none
 * (the suggested roadmap, from its dated tasks), the empty project, "All
 * projects" lanes (with and without "Show all"), the goals source, and the
 * task dialog's "Roadmap stage" switch. Desktop (1440) and a 390-px phone.
 * Everything is written to the visual user's database with fixed ids and
 * dates, and the clock is frozen at VISUAL_TEST_NOW (Thu 16 Jul 2026), so the
 * week groups and the shots do not move with the day.
 *
 * Named roadmap-timeline: roadmap.spec.ts is the older metro map, which shows
 * while the flag is off.
 */
const FLAG = "project_roadmap";
const P = {
  stages: "visual-rt-stages",
  suggest: "visual-rt-suggest",
  empty: "visual-rt-empty",
  reading: "visual-rt-reading",
  archived: "visual-rt-archived",
} as const;
const G = { linked: "visual-rt-goal-linked", bare: "visual-rt-goal-bare" };

const NOW = new Date(VISUAL_TEST_NOW).getTime();
const DAY = 86_400_000;
/** A day at noon, `n` days from the frozen today. */
const day = (n: number) => new Date(NOW + n * DAY);
/** A moment `n` days ago, for createdAt / updatedAt. */
const ago = (n: number, minutes = 0) =>
  new Date(NOW - n * DAY - minutes * 60_000);

interface Seed {
  id: string;
  title: string;
  project: string;
  status?: "todo" | "in_progress" | "completed";
  milestone?: number;
  after?: string;
  due?: number;
  created: Date;
  goal?: string;
}

const TASKS: Seed[] = [
  // Shop launch: four stages in a chain, the first one done.
  {
    id: "visual-rt-m1",
    title: "Sign the lease",
    project: P.stages,
    status: "completed",
    milestone: 0,
    created: ago(30),
  },
  {
    id: "visual-rt-m2",
    title: "Fit out the shop",
    project: P.stages,
    milestone: 1,
    after: "visual-rt-m1",
    created: ago(29),
  },
  {
    id: "visual-rt-m3",
    title: "Open the web shop",
    project: P.stages,
    milestone: 2,
    after: "visual-rt-m2",
    created: ago(28),
  },
  {
    id: "visual-rt-m4",
    title: "Launch week",
    project: P.stages,
    milestone: 3,
    after: "visual-rt-m3",
    created: ago(27),
  },
  {
    id: "visual-rt-s1",
    title: "Order the shelving",
    project: P.stages,
    after: "visual-rt-m2",
    created: ago(20),
  },
  {
    id: "visual-rt-s2",
    title: "Paint the walls",
    project: P.stages,
    after: "visual-rt-m2",
    created: ago(19),
  },
  {
    id: "visual-rt-s3",
    title: "Photograph the first drop",
    project: P.stages,
    after: "visual-rt-m3",
    created: ago(18),
  },
  // Studio notes: no stages, open tasks over four weeks.
  {
    id: "visual-rt-n1",
    title: "Reply to the printer",
    project: P.suggest,
    due: -8,
    created: ago(40),
  },
  {
    id: "visual-rt-n2",
    title: "Pick the sample colours",
    project: P.suggest,
    due: 1,
    created: ago(39),
  },
  {
    id: "visual-rt-n3",
    title: "Send the invoice",
    project: P.suggest,
    due: 2,
    created: ago(38),
  },
  {
    id: "visual-rt-n4",
    title: "Book the studio day",
    project: P.suggest,
    due: 6,
    created: ago(37),
  },
  {
    id: "visual-rt-n5",
    title: "Edit the lookbook",
    project: P.suggest,
    due: 13,
    created: ago(36),
  },
  {
    id: "visual-rt-n6",
    title: "Update the site",
    project: P.suggest,
    due: 18,
    created: ago(35),
  },
  {
    id: "visual-rt-n7",
    title: "Think about packaging",
    project: P.suggest,
    created: ago(34),
  },
  // German B1: no stages, two open tasks and a done one.
  {
    id: "visual-rt-r1",
    title: "Finish chapter 4",
    project: P.reading,
    due: 3,
    created: ago(12),
  },
  {
    id: "visual-rt-r2",
    title: "Book the exam",
    project: P.reading,
    created: ago(11),
  },
  {
    id: "visual-rt-r3",
    title: "Buy the workbook",
    project: P.reading,
    status: "completed",
    created: ago(10),
  },
  // Archived: one task, kept behind "Show all".
  {
    id: "visual-rt-a1",
    title: "Close the old shop",
    project: P.archived,
    created: ago(90),
  },
  // Goals: one with a linked task, one with none.
  {
    id: "visual-rt-g1",
    title: "Write the first chapter",
    project: "",
    goal: G.linked,
    created: ago(15),
  },
];

const PROJECTS = [
  { id: P.stages, name: "Shop launch", updated: ago(1), status: "active" },
  { id: P.suggest, name: "Studio notes", updated: ago(2), status: "active" },
  { id: P.empty, name: "Empty shelf", updated: ago(3), status: "active" },
  { id: P.reading, name: "German B1", updated: ago(6), status: "active" },
  { id: P.archived, name: "Old shop", updated: ago(60), status: "archived" },
];

async function userAndWorkspace() {
  const user = await prisma.user.findUniqueOrThrow({
    where: { email: VISUAL_TEST_EMAIL },
    select: { id: true },
  });
  const workspace = await prisma.workspace.findUniqueOrThrow({
    where: { personalOwnerId: user.id },
    select: { id: true },
  });
  return { userId: user.id, workspaceId: workspace.id };
}

async function removeFixture(userId: string) {
  await prisma.task.deleteMany({
    where: { userId, id: { startsWith: "visual-rt-" } },
  });
  await prisma.goal.deleteMany({
    where: { userId, id: { in: Object.values(G) } },
  });
  await prisma.project.deleteMany({
    where: { userId, id: { startsWith: "visual-rt-" } },
  });
  await prisma.userRoadmapPref.deleteMany({ where: { userId } });
  await prisma.featureFlagOverride.deleteMany({
    where: { flagKey: FLAG, userId },
  });
}

async function prepare(page: Page) {
  await page.clock.setFixedTime(new Date(VISUAL_TEST_NOW));
  await page.addInitScript(() => {
    localStorage.setItem("needt:quick-tip:last-shown-at", "9999999999999");
    localStorage.setItem("needt-visit-count", "0");
  });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await signInVisualUser(page);
  const { userId, workspaceId } = await userAndWorkspace();
  await removeFixture(userId);

  await prisma.featureFlag.upsert({
    where: { key: FLAG },
    create: { key: FLAG, enabled: false, rolloutPercentage: 0 },
    update: {},
  });
  await prisma.featureFlagOverride.create({
    data: { flagKey: FLAG, userId, enabled: true },
  });

  for (const [i, p] of PROJECTS.entries()) {
    await prisma.project.create({
      data: {
        id: p.id,
        name: p.name,
        status: p.status,
        position: i,
        userId,
        workspaceId,
        createdAt: ago(100),
        updatedAt: p.updated,
      },
    });
  }
  await prisma.goal.createMany({
    data: [
      { id: G.linked, title: "Finish the book", position: 0 },
      { id: G.bare, title: "Run a half marathon", position: 1 },
    ].map((g) => ({ ...g, userId, workspaceId })),
  });
  for (const t of TASKS) {
    await prisma.task.create({
      data: {
        id: t.id,
        title: t.title,
        userId,
        workspaceId,
        projectId: t.project || null,
        goalId: t.goal ?? null,
        status: t.status ?? "todo",
        completedAt: t.status === "completed" ? t.created : null,
        dependsOnId: t.after ?? null,
        isMilestone: t.milestone !== undefined,
        roadmapOrder: t.milestone ?? null,
        dueDate: t.due === undefined ? null : day(t.due),
        isAutoScheduled: false,
        createdAt: t.created,
        updatedAt: t.created,
      },
    });
  }
}

async function settle(page: Page) {
  await page.addStyleTag({
    content:
      'nextjs-portal, .tsqd-parent-container, aside[aria-label="Quick Tip"] { display: none !important; }',
  });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur?.();
  });
  await page.mouse.move(0, 0);
  await page.waitForTimeout(450);
}

// The fixture is for this spec only: later specs share the visual user.
test.afterAll(async () => {
  const user = await prisma.user.findUnique({
    where: { email: VISUAL_TEST_EMAIL },
    select: { id: true },
  });
  if (user) await removeFixture(user.id);
});

/** The same checks on both faces; `shot` names the screenshot per face. */
function scenarios(face: "desktop" | "phone") {
  const shot = (name: string) => `roadmap-${name}-${face}.png`;

  test("a project with stages: done, now, and a stage that waits", async ({
    page,
  }) => {
    await prepare(page);
    await page.goto(`/roadmap?source=project&project=${P.stages}`, {
      waitUntil: "domcontentloaded",
    });
    await expect(page.locator("[data-rt-stage]")).toHaveCount(4);
    await expect(page.locator('[data-rt-status="done"]')).toHaveCount(1);
    await expect(page.locator('[data-rt-status="current"]')).toHaveCount(1);
    await expect(page.locator('[data-rt-status="blocked"]')).toHaveCount(2);
    await expect(page.locator("[data-rt-blocked]").first()).toContainText(
      "Waits on"
    );
    // The look control and both arrows share one line (on the phone they used
    // to wrap onto separate ones).
    const controls = page.locator("[data-rt-controls]").nth(1);
    const centreY = async (loc: ReturnType<Page["locator"]>) => {
      const box = await loc.boundingBox();
      return box ? box.y + box.height / 2 : Number.NaN;
    };
    const lookY = await centreY(controls.locator("[data-rt-look] summary"));
    const upY = await centreY(
      controls.getByRole("button", { name: "Move up" })
    );
    const downY = await centreY(
      controls.getByRole("button", { name: "Move down" })
    );
    if (face === "phone") {
      expect(Math.abs(lookY - upY)).toBeLessThan(4);
      expect(Math.abs(upY - downY)).toBeLessThan(4);
    }
    await settle(page);
    await expect(page).toHaveScreenshot(shot("stages"), { fullPage: true });
  });

  test("a project with no stages shows a suggested roadmap", async ({
    page,
  }) => {
    await prepare(page);
    await page.goto(`/roadmap?source=project&project=${P.suggest}`, {
      waitUntil: "domcontentloaded",
    });
    await expect(page.locator('[data-rt-suggest="dates"]')).toBeVisible();
    await expect(page.locator("[data-rt-suggest-stage]")).toHaveCount(4);
    await expect(page.locator("[data-rt-keep]")).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot(shot("suggested"), { fullPage: true });
  });

  test("keeping the suggestion turns it into stages", async ({ page }) => {
    await prepare(page);
    await page.goto(`/roadmap?source=project&project=${P.suggest}`, {
      waitUntil: "domcontentloaded",
    });
    await page.locator("[data-rt-keep]").click();
    await expect(page.locator("[data-rt-stage]")).toHaveCount(4);
    await expect(page.locator('[data-rt-status="current"]')).toHaveCount(1);
  });

  test("a project with no tasks gets one line and the stage field", async ({
    page,
  }) => {
    await prepare(page);
    await page.goto(`/roadmap?source=project&project=${P.empty}`, {
      waitUntil: "domcontentloaded",
    });
    await expect(page.locator('[data-rt-suggest="none"]')).toBeVisible();
    const adder = page.locator("[data-rt-add-input]");
    await expect(adder).toBeVisible();
    // Short enough to show whole in the field (it was cut at "search a t").
    const placeholder = (await adder.getAttribute("placeholder")) ?? "";
    expect(placeholder.length).toBeLessThanOrEqual(30);
    await settle(page);
    await expect(page).toHaveScreenshot(shot("empty"), { fullPage: true });
  });

  test("all projects: current stage first, next tasks for the rest, quiet ones behind Show all", async ({
    page,
  }) => {
    await prepare(page);
    await page.goto("/roadmap?source=projects", {
      waitUntil: "domcontentloaded",
    });
    const lanes = page.locator("[data-rt-lane]");
    await expect(lanes).toHaveCount(3); // Shop launch, Studio notes, German B1
    await expect(lanes.first()).toHaveAttribute("data-rt-lane", P.stages);
    await expect(
      page.locator(`[data-rt-lane-make="${P.suggest}"]`)
    ).toBeVisible();
    await expect(
      page.locator(`[data-rt-lane="${P.suggest}"] [data-rt-lane-next]`)
    ).toContainText("Next:");
    // Columns line up from row to row, with or without "Make roadmap".
    const lefts = async (sel: string, edge: "left" | "right") => {
      const xs = await lanes.evaluateAll(
        (els, args) =>
          els.map((el) => {
            const r = el.querySelector(args.sel)?.getBoundingClientRect();
            return r ? (args.edge === "left" ? r.left : r.right) : Number.NaN;
          }),
        { sel, edge }
      );
      return xs;
    };
    for (const [sel, edge] of [
      [".rt-lane-name", "left"],
      [".rt-lane-stage", "left"],
      [".rt-lane-progress", "right"],
    ] as const) {
      if (face !== "desktop") break;
      const xs = await lefts(sel, edge);
      expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(2);
    }
    await settle(page);
    await expect(page).toHaveScreenshot(shot("lanes"), { fullPage: true });
    await page.locator("[data-rt-show-all]").click();
    await expect(lanes).toHaveCount(5);
    await settle(page);
    await expect(page).toHaveScreenshot(shot("lanes-all"), { fullPage: true });
  });

  test("goals: a goal with no linked tasks says so and offers a link", async ({
    page,
  }) => {
    await prepare(page);
    await page.goto("/roadmap?source=goals", { waitUntil: "domcontentloaded" });
    await expect(page.locator("[data-rt-stage]")).toHaveCount(2);
    await expect(page.locator("[data-rt-no-tasks]")).toHaveCount(1);
    await expect(page.locator("[data-rt-link-tasks]")).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot(shot("goals"), { fullPage: true });
  });
}

test.describe("desktop", () => {
  // Tall, so the timeline's own scroller shows every stage in one shot.
  test.use({ viewport: { width: 1440, height: 1800 } });
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== "desktop", "1440-px shots run once");
  });
  scenarios("desktop");

  test("the task dialog has a Roadmap stage switch that writes the milestone", async ({
    page,
  }) => {
    await prepare(page);
    await page.goto(`/projects/${P.suggest}?task=visual-rt-n2`, {
      waitUntil: "domcontentloaded",
    });
    const row = page.locator("[data-tdc-roadmap-stage]");
    await expect(row).toBeVisible();
    // One label and the switch in the row's usual place: same line as the
    // label, no second "Milestone" text, no hint.
    await expect(row).toHaveText("Roadmap stage");
    const sw = row.getByRole("switch");
    const labelBox = await row.locator(".tdc-srow-label").boundingBox();
    const switchBox = await sw.boundingBox();
    expect(labelBox && switchBox).toBeTruthy();
    expect(
      Math.abs(
        labelBox!.y +
          labelBox!.height / 2 -
          (switchBox!.y + switchBox!.height / 2)
      )
    ).toBeLessThan(6);
    await expect(sw).toHaveAttribute("aria-checked", "false");
    const put = page.waitForResponse(
      (r) =>
        r.url().includes("/api/tasks/visual-rt-n2") &&
        r.request().method() === "PUT"
    );
    await sw.click();
    expect((await put).ok()).toBe(true);
    await expect(sw).toHaveAttribute("aria-checked", "true");
    await settle(page);
    await expect(page).toHaveScreenshot("roadmap-task-dialog-desktop.png");
  });
});

test.describe("phone, 390 px", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  test.beforeEach(async ({ context, baseURL }, info) => {
    test.skip(info.project.name !== "mobile", "390-px phone shots run once");
    await context.addCookies([
      { name: "needt-ui", value: "phone", url: baseURL! },
    ]);
  });
  scenarios("phone");
});
