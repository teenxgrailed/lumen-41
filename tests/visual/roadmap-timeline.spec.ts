import { type Page, expect, test } from "@playwright/test";

import { prisma } from "@/lib/prisma";

import { VISUAL_TEST_EMAIL, VISUAL_TEST_NOW } from "./fixtures";
import { signInVisualUser } from "./helpers";

/*
 * The Roadmap (behind `project_roadmap`, switched on for the visual user
 * here): a project with five stages (done, now, next, two that wait, one of
 * them empty) whose tasks are linked by `roadmapStageId`, a project with none
 * (the suggested roadmap, from its dated tasks), the empty project, "All
 * projects" lanes (with and without "Show all"), the goals source, and the
 * task dialog's "Roadmap stage" switch and "In stage" row. Desktop (1440) and
 * a 390-px phone.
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
  /** The stage it is a step of (`roadmapStageId`). */
  stage?: string;
}

const TASKS: Seed[] = [
  // Shop launch: five stages. The first is done, the second is now, the third is
  // next, the fourth waits on the second and the fifth on the fourth (and is empty).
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
    id: "visual-rt-m5",
    title: "Shoot the first drop",
    project: P.stages,
    milestone: 2,
    after: "visual-rt-m1",
    created: ago(28, 30),
  },
  {
    id: "visual-rt-m3",
    title: "Open the web shop",
    project: P.stages,
    milestone: 3,
    after: "visual-rt-m2",
    created: ago(28),
  },
  {
    id: "visual-rt-m4",
    title: "Launch week",
    project: P.stages,
    milestone: 4,
    after: "visual-rt-m3",
    created: ago(27),
  },
  {
    id: "visual-rt-s0",
    title: "Read the contract",
    project: P.stages,
    status: "completed",
    stage: "visual-rt-m1",
    created: ago(25),
  },
  {
    id: "visual-rt-s00",
    title: "Send the deposit",
    project: P.stages,
    status: "completed",
    stage: "visual-rt-m1",
    created: ago(24),
  },
  {
    id: "visual-rt-s1",
    title: "Order the shelving",
    project: P.stages,
    stage: "visual-rt-m2",
    created: ago(20),
  },
  {
    id: "visual-rt-s2",
    title: "Paint the walls",
    project: P.stages,
    status: "completed",
    stage: "visual-rt-m2",
    created: ago(19),
  },
  {
    id: "visual-rt-s5",
    title: "Hang the rails",
    project: P.stages,
    stage: "visual-rt-m2",
    created: ago(19, 30),
  },
  {
    id: "visual-rt-s6",
    title: "Book the studio day",
    project: P.stages,
    stage: "visual-rt-m5",
    created: ago(18, 30),
  },
  {
    id: "visual-rt-s9",
    title: "Edit the lookbook",
    project: P.stages,
    stage: "visual-rt-m5",
    created: ago(18, 10),
  },
  {
    id: "visual-rt-s7",
    title: "Pick the model",
    project: P.stages,
    stage: "visual-rt-m5",
    created: ago(18, 20),
  },
  {
    id: "visual-rt-s3",
    title: "Write the product pages",
    project: P.stages,
    stage: "visual-rt-m3",
    created: ago(18),
  },
  {
    id: "visual-rt-s8",
    title: "Set up the payments",
    project: P.stages,
    stage: "visual-rt-m3",
    created: ago(17),
  },
  // Not in any stage: it shows nowhere on the roadmap; the task dialog can link it.
  {
    id: "visual-rt-s4",
    title: "Call the accountant",
    project: P.stages,
    created: ago(16),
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
        roadmapStageId: t.stage ?? null,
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

  test("a project with stages: done, now, next, two that wait, one empty", async ({
    page,
  }) => {
    await prepare(page);
    await page.goto(`/roadmap?source=project&project=${P.stages}`, {
      waitUntil: "domcontentloaded",
    });
    await expect(page.locator("[data-rt-stage]")).toHaveCount(5);
    await expect(page.locator('[data-rt-status="done"]')).toHaveCount(1);
    await expect(page.locator('[data-rt-status="current"]')).toHaveCount(1);
    await expect(page.locator('[data-rt-status="next"]')).toHaveCount(1);
    await expect(page.locator('[data-rt-status="blocked"]')).toHaveCount(2);
    await expect(page.locator("[data-rt-blocked]").first()).toContainText(
      "Waits on"
    );
    // Each stage wears its own look and colour.
    const looks = await page
      .locator("[data-rt-folder]")
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-rt-folder")));
    expect(new Set(looks).size).toBe(5);
    // The tasks are the pills, each once; an empty stage is a title and one quiet action.
    await expect(
      page.locator('[data-rt-stage="visual-rt-m2"] [data-rt-pill]')
    ).toHaveCount(3);
    await expect(page.locator('[data-rt-pill="visual-rt-s4"]')).toHaveCount(0);
    const empty = page.locator('[data-rt-stage="visual-rt-m4"]');
    await expect(empty.locator("[data-rt-pill]")).toHaveCount(0);
    await expect(empty.locator(".rt-quiet-add")).toBeVisible();
    await expect(empty).not.toContainText("Nothing here yet");
    await expect(empty.locator(".fl-count-chip, .fl-badge")).toHaveCount(0);
    // A resting pill is symmetrical: the same room left and right of its text.
    const gaps = await page
      .locator("[data-rt-pill] .rt-pill-text")
      .evaluateAll((els) =>
        els.slice(0, 8).map((el) => {
          const pill = el.closest("[data-rt-pill]")!.getBoundingClientRect();
          const text = el.getBoundingClientRect();
          return [text.left - pill.left, pill.right - text.right];
        })
      );
    for (const [left, right] of gaps) {
      // done pills carry a tick before the text, so only the right gap is exact
      expect(right).toBeGreaterThanOrEqual(10);
      expect(right).toBeLessThanOrEqual(12.5);
      expect(left).toBeGreaterThanOrEqual(10);
    }
    // Every row of a stage's pills ends on the same edge: the line side (right for a
    // left-hand stage, left for a right-hand one).
    const edges = async (id: string, edge: "left" | "right") =>
      page
        .locator(`[data-rt-stage="${id}"] [data-rt-pill]`)
        .evaluateAll((els, which) => {
          const rows = new Map<number, number>();
          for (const el of els) {
            const r = el.getBoundingClientRect();
            const key = Math.round(r.top / 10);
            const at = which === "right" ? r.right : r.left;
            const cur = rows.get(key);
            rows.set(
              key,
              cur === undefined
                ? at
                : which === "right"
                  ? Math.max(cur, at)
                  : Math.min(cur, at)
            );
          }
          return [...rows.values()];
        }, edge);
    if (face === "desktop") {
      const left = await edges("visual-rt-m5", "right");
      expect(left.length).toBeGreaterThan(1);
      expect(Math.max(...left) - Math.min(...left)).toBeLessThan(1.5);
      const right = await edges("visual-rt-m2", "left");
      expect(Math.max(...right) - Math.min(...right)).toBeLessThan(1.5);
    }
    if (face === "phone") {
      // A pill is one line: short titles do not wrap because of a cross.
      const heights = await page
        .locator("[data-rt-pill]")
        .evaluateAll((els) =>
          els.map((el) => el.getBoundingClientRect().height)
        );
      expect(Math.max(...heights)).toBeLessThanOrEqual(28);
      // Taking a task out is in the stage menu, 44 px to press.
      const stageEl = page.locator('[data-rt-stage="visual-rt-m5"]');
      await stageEl.locator("[data-rt-menu] summary").click();
      const take = stageEl.locator('[data-rt-menu-unlink="visual-rt-s7"]');
      await expect(take).toBeVisible();
      expect((await take.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await stageEl.locator("[data-rt-menu] summary").click();
    }
    if (face === "phone") {
      // Controls sit behind one menu button per stage, 44 px to press.
      await expect(page.locator("[data-rt-controls]").first()).toBeHidden();
      const button = page.locator("[data-rt-menu] summary").first();
      await expect(button).toBeVisible();
      const box = await button.boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);
      // Two stages are on the first screen.
      const second = await page.locator("[data-rt-stage]").nth(1).boundingBox();
      expect(second!.y + second!.height).toBeLessThanOrEqual(844);
    } else {
      // Controls show on hover or focus only, and stay reachable by keyboard.
      const stage = page.locator('[data-rt-stage="visual-rt-m2"]');
      const controls = stage.locator("[data-rt-controls]");
      await expect(controls).toHaveCSS("opacity", "0");
      await stage.hover();
      await expect(controls).toHaveCSS("opacity", "1");
      await page.mouse.move(0, 0);
      // The cross on a pill shows on hover and moves nothing beside it.
      const pills = stage.locator("[data-rt-pill]");
      const before = await pills.nth(1).boundingBox();
      const cross = pills.first().locator("[data-rt-unlink]");
      await expect(cross).toHaveCSS("opacity", "0");
      await pills.first().hover();
      await expect(cross).toHaveCSS("opacity", "1");
      const after = await pills.nth(1).boundingBox();
      expect(after!.x).toBeCloseTo(before!.x, 0);
      expect(after!.y).toBeCloseTo(before!.y, 0);
      await page.mouse.move(0, 0);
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
    // The timeline's language, lighter: the first open stage's number in the project's
    // ink, the rest in the quiet grey, and the cross showing without a hover.
    const nums = await page
      .locator(".rt-suggest-num")
      .evaluateAll((els) => els.map((el) => getComputedStyle(el).color));
    expect(new Set(nums).size).toBe(2);
    expect(nums[0]).not.toBe(nums[1]);
    expect(new Set(nums.slice(1)).size).toBe(1);
    await expect(page.locator("[data-rt-take-out]").first()).toHaveCSS(
      "opacity",
      "1"
    );
    await expect(page.locator(".rt-suggest-head")).toContainText(
      "each group becomes a stage with these tasks"
    );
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
    // The groups are new stages named by their week; the tasks are their steps.
    await expect(page.locator(".rt-stage-title").first()).toHaveText("Overdue");
    await expect(
      page.locator('[data-rt-pill="visual-rt-n1"][data-rt-via="linked"]')
    ).toHaveCount(1);
  });

  test("a task taken out of a group is not linked when the suggestion is kept", async ({
    page,
  }) => {
    await prepare(page);
    await page.goto(`/roadmap?source=project&project=${P.suggest}`, {
      waitUntil: "domcontentloaded",
    });
    await page.locator('[data-rt-take-out="visual-rt-n3"]').click();
    await page.locator("[data-rt-keep]").click();
    await expect(page.locator("[data-rt-stage]")).toHaveCount(4);
    await expect(page.locator('[data-rt-pill="visual-rt-n2"]')).toHaveCount(1);
    await expect(page.locator('[data-rt-pill="visual-rt-n3"]')).toHaveCount(0);
    const task = await prisma.task.findUniqueOrThrow({
      where: { id: "visual-rt-n3" },
      select: { roadmapStageId: true },
    });
    expect(task.roadmapStageId).toBeNull();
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
    // Each row wears its project's folder mark; a project with stages also shows its
    // stages as dots (one now, one done, the rest next or waiting).
    await expect(page.locator(".rt-lane-mark")).toHaveCount(3);
    const dots = lanes.first().locator("[data-rt-dot]");
    await expect(dots).toHaveCount(5);
    await expect(lanes.first().locator('[data-rt-dot="current"]')).toHaveCount(
      1
    );
    await expect(lanes.first().locator('[data-rt-dot="done"]')).toHaveCount(1);
    await expect(
      page.locator(`[data-rt-lane="${P.suggest}"] [data-rt-dot]`)
    ).toHaveCount(0);
    if (face === "desktop") {
      // The dots do not push a row's columns out of line with the others.
      const xs = await page
        .locator(".rt-lane-stage, .rt-lane-next")
        .evaluateAll((els) =>
          els.map(
            (el) =>
              `${el.className}:${Math.round(el.getBoundingClientRect().left)}`
          )
        );
      for (const kind of ["rt-lane-stage", "rt-lane-next"]) {
        const lefts = xs
          .filter((x) => x.startsWith(kind))
          .map((x) => x.split(":")[1]);
        expect(new Set(lefts).size).toBe(1);
      }
    }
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

test.describe("desktop, stage actions", () => {
  test.use({ viewport: { width: 1440, height: 1000 } });
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== "desktop", "1440-px runs once");
  });

  test("four stages fit on one 1440 x 1000 screen", async ({ page }) => {
    await prepare(page);
    await page.goto(`/roadmap?source=project&project=${P.stages}`, {
      waitUntil: "domcontentloaded",
    });
    await expect(page.locator("[data-rt-stage]")).toHaveCount(5);
    const fourth = await page.locator("[data-rt-stage]").nth(3).boundingBox();
    expect(fourth!.y + fourth!.height).toBeLessThanOrEqual(1000);
  });

  test("a task is added to a stage from the stage, and taken out again", async ({
    page,
  }) => {
    await prepare(page);
    await page.goto(`/roadmap?source=project&project=${P.stages}`, {
      waitUntil: "domcontentloaded",
    });
    const empty = page.locator('[data-rt-stage="visual-rt-m4"]');
    await empty.hover();
    await empty.locator("[data-rt-add-task]").first().click();
    // An existing task of the project, not in a stage, is one click.
    const link = empty.locator('[data-rt-link="visual-rt-s4"]');
    await expect(link).toBeVisible();
    await expect(empty.locator('[data-rt-link="visual-rt-s1"]')).toHaveCount(0); // already a step of another stage
    const put = page.waitForResponse(
      (r) =>
        r.url().includes("/api/tasks/visual-rt-s4") &&
        r.request().method() === "PUT"
    );
    await link.click();
    expect((await put).ok()).toBe(true);
    const pill = empty.locator('[data-rt-pill="visual-rt-s4"]');
    await expect(pill).toHaveAttribute("data-rt-via", "linked");
    // Taking it out leaves the task where it is.
    await pill.hover();
    await pill.locator("[data-rt-unlink]").click();
    await expect(pill).toHaveCount(0);
    const task = await prisma.task.findUniqueOrThrow({
      where: { id: "visual-rt-s4" },
      select: { roadmapStageId: true, status: true },
    });
    expect(task).toEqual({ roadmapStageId: null, status: "todo" });
  });

  test("a new task typed into a stage is made in the project and linked", async ({
    page,
  }) => {
    await prepare(page);
    await page.goto(`/roadmap?source=project&project=${P.stages}`, {
      waitUntil: "domcontentloaded",
    });
    const empty = page.locator('[data-rt-stage="visual-rt-m4"]');
    await empty.hover();
    await empty.locator("[data-rt-add-task]").first().click();
    await empty.locator("[data-rt-adder-input]").fill("Print the flyers");
    const post = page.waitForResponse(
      (r) => r.url().endsWith("/api/tasks") && r.request().method() === "POST"
    );
    await page.keyboard.press("Enter");
    expect((await post).ok()).toBe(true);
    await expect(empty.locator("[data-rt-pill]")).toHaveCount(1);
    await expect(empty.locator("[data-rt-pill]")).toContainText(
      "Print the flyers"
    );
  });

  test("the task dialog's In stage row links a task to a stage and back", async ({
    page,
  }) => {
    await prepare(page);
    await page.goto(`/projects/${P.stages}?task=visual-rt-s4`, {
      waitUntil: "domcontentloaded",
    });
    const row = page.locator("[data-tdc-in-stage]");
    await expect(row).toBeVisible();
    await expect(row.getByRole("button", { name: "None" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    const put = page.waitForResponse(
      (r) =>
        r.url().includes("/api/tasks/visual-rt-s4") &&
        r.request().method() === "PUT"
    );
    await row.getByRole("button", { name: /Open the web shop/ }).click();
    expect((await put).ok()).toBe(true);
    const task = await prisma.task.findUniqueOrThrow({
      where: { id: "visual-rt-s4" },
      select: { roadmapStageId: true },
    });
    expect(task.roadmapStageId).toBe("visual-rt-m3");
    // A stage itself has no such row.
    await page.goto(`/projects/${P.stages}?task=visual-rt-m2`, {
      waitUntil: "domcontentloaded",
    });
    await expect(page.locator("[data-tdc-roadmap-stage]")).toBeVisible();
    await expect(page.locator("[data-tdc-in-stage]")).toHaveCount(0);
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
