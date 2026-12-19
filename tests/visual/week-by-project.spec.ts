import { type Locator, type Page, expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { prisma } from "@/lib/prisma";

import { VISUAL_TEST_EMAIL } from "./fixtures";
import { signInVisualUser } from "./helpers";

/* Home "Week by project" (flag `day_focus`): collapsed week, expanded month,
 * a past day tapped, an agent's suggestion, an overflow day, and the picker;
 * light and dark, desktop and phone. The day-focus API, the projects, tasks
 * and events are served from fixtures matching the approved v3 mock (Sat
 * 19 Dec 2026), so no database rows and no backend are involved. Covers come
 * from tests/visual/fixtures/day-focus. With WBP_SHOTS=<dir> the shots are
 * written there as plain PNGs instead of being compared (local iteration). */

test.beforeEach(({}, info) => {
  test.skip(info.project.name === "tablet", "Desktop and phone faces.");
});
test.use({ serviceWorkers: "block" });

const NOW = "2026-12-19T10:30:00+01:00";
const FIXTURES = join(__dirname, "fixtures", "day-focus");

interface P {
  id: string;
  name: string;
  color: string;
  cover: string | null;
}
const PROJECTS: P[] = [
  { id: "p-needt", name: "Needt", color: "#8b6cf0", cover: "needt.png" },
  { id: "p-dms", name: "Demesures", color: "#d1622a", cover: "demesures.jpg" },
  { id: "p-resale", name: "Resale", color: "#1f9a8a", cover: "resale.jpg" },
  { id: "p-de", name: "German B1", color: "#b8780f", cover: "german.jpg" },
  { id: "p-photo", name: "Photography", color: "#d65fa3", cover: "photo.jpg" },
  { id: "p-admin", name: "Admin", color: "#5b8def", cover: null },
];
const byId = (id: string) => PROJECTS.find((p) => p.id === id)!;
const wkp = (id: string) => {
  const p = byId(id);
  return {
    id: p.id,
    name: p.name,
    color: p.color,
    icon: null,
    coverUrl: p.cover ? `/api/projects/${p.id}/cover?v=1` : null,
  };
};
const planned = (...ids: string[]) =>
  ids.map((id) => ({ project: wkp(id), source: "manual" as const }));

interface DaySpec {
  worked?: string[];
  planned?: string[];
  ev?: number;
  suggest?: string;
}
const WEEK: Record<string, DaySpec> = {
  "2026-12-14": { worked: ["p-needt"], ev: 1 },
  "2026-12-15": { worked: ["p-needt", "p-resale"] },
  "2026-12-16": { worked: ["p-dms"], ev: 1 },
  "2026-12-17": {
    worked: ["p-dms", "p-needt"],
    planned: ["p-resale"],
    ev: 2,
  },
  "2026-12-18": { worked: ["p-admin", "p-resale"] },
  "2026-12-19": { worked: ["p-de"], planned: ["p-photo"], ev: 1 },
  "2026-12-20": { suggest: "p-resale" },
};
const OVERFLOW: Record<string, DaySpec> = {
  ...WEEK,
  "2026-12-19": {
    worked: ["p-resale", "p-photo"],
    planned: ["p-de", "p-dms", "p-admin"],
    ev: 1,
  },
};
const ROTATION = [
  "p-needt",
  "p-needt",
  "p-dms",
  "p-dms",
  "p-resale",
  "p-de",
  "p-photo",
];

function dayFor(date: string, spec: Record<string, DaySpec>) {
  const s = spec[date];
  const [y, m, d] = date.split("-").map(Number);
  const iso = ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7) + 1;
  const past = date < "2026-12-19";
  const fallback: DaySpec =
    date.startsWith("2026-12") && !s
      ? past
        ? { worked: d % 5 === 0 ? [] : [ROTATION[iso - 1]] }
        : { planned: [ROTATION[iso - 1]] }
      : {};
  const x = s ?? fallback;
  return {
    date,
    planned: planned(...(x.planned ?? [])),
    worked: (x.worked ?? []).map(wkp),
    proposed: x.suggest
      ? [
          {
            id: `sg-${date}`,
            project: wkp(x.suggest),
            note: "4 open Resale tasks, none planned yet. Nothing changes until you accept.",
            by: "claude",
          },
        ]
      : [],
    counts: { events: x.ev ?? 0, tasks: (x.worked ?? []).length * 2 },
  };
}

function datesBetween(from: string, to: string) {
  const out: string[] = [];
  for (
    let t = Date.parse(`${from}T00:00:00Z`);
    t <= Date.parse(`${to}T00:00:00Z`);
    t += 86_400_000
  )
    out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

const task = (
  id: string,
  title: string,
  projectId: string,
  over: Record<string, unknown>
) => ({
  id,
  title,
  projectId,
  status: "scheduled",
  isAutoScheduled: false,
  ...over,
});
const TASKS = [
  // Sat 19 (today): one done, two open
  task("t1", "Lesson 14: Konjunktiv II", "p-de", {
    status: "completed",
    completedAt: "2026-12-19T08:10:00+01:00",
    dueDate: "2026-12-19T00:00:00.000Z",
  }),
  task("t2", "Scan the Portra 400 roll", "p-photo", {
    scheduledStart: "2026-12-19T11:00:00+01:00",
    scheduledEnd: "2026-12-19T11:30:00+01:00",
    dueDate: "2026-12-19T00:00:00.000Z",
  }),
  task("t3", "Edit 12 frames from Kreis 4", "p-photo", {
    scheduledStart: "2026-12-19T14:00:00+01:00",
    scheduledEnd: "2026-12-19T15:00:00+01:00",
    dueDate: "2026-12-19T00:00:00.000Z",
  }),
  // Thu 17: four done
  task("t4", "Pick lookbook shots for FW27", "p-dms", {
    status: "completed",
    completedAt: "2026-12-17T10:00:00+01:00",
  }),
  task("t5", "Reply to the fabric supplier", "p-dms", {
    status: "completed",
    completedAt: "2026-12-17T13:30:00+01:00",
  }),
  task("t6", "Update jacket tech pack, v3", "p-dms", {
    status: "completed",
    completedAt: "2026-12-17T15:00:00+01:00",
  }),
  task("t7", "Fix island position on phone", "p-needt", {
    status: "completed",
    completedAt: "2026-12-17T11:00:00+01:00",
  }),
  // Sun 20
  task("t8", "Photograph six new items", "p-resale", {
    scheduledStart: "2026-12-20T11:30:00+01:00",
    scheduledEnd: "2026-12-20T12:30:00+01:00",
    dueDate: "2026-12-20T00:00:00.000Z",
  }),
];
const EVENTS = [
  ["e1", "Studio call", "2026-12-19T09:00:00+01:00"],
  ["e2", "Fabric supplier", "2026-12-17T10:30:00+01:00"],
  ["e3", "Dentist", "2026-12-17T16:00:00+01:00"],
  ["e4", "Team sync", "2026-12-14T10:00:00+01:00"],
].map(([id, title, start]) => ({
  id,
  title,
  start,
  end: new Date(Date.parse(start) + 3_600_000).toISOString(),
  feedId: "f1",
}));

async function mock(page: Page, spec: Record<string, DaySpec>) {
  await page.route(
    (url) => url.pathname === "/api/day-focus",
    async (route) => {
      const q = new URL(route.request().url()).searchParams;
      const days = datesBetween(q.get("from")!, q.get("to")!).map((d) =>
        dayFor(d, spec)
      );
      await route.fulfill({
        json: {
          from: q.get("from"),
          to: q.get("to"),
          days,
          rotation: { "6": [wkp("p-photo")] },
        },
      });
    }
  );
  await page.route(
    (url) => url.pathname === "/api/projects",
    (route) =>
      route.fulfill({
        json: PROJECTS.map((p, i) => ({
          id: p.id,
          name: p.name,
          color: p.color,
          position: i,
          status: "active",
          coverUrl: p.cover ? `/api/projects/${p.id}/cover?v=1` : null,
        })),
      })
  );
  await page.route(/\/api\/projects\/p-[a-z]+\/cover/, (route) => {
    const id = /projects\/(p-[a-z]+)\/cover/.exec(route.request().url())![1];
    const file = byId(id).cover;
    if (!file) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({
      contentType: file.endsWith(".png") ? "image/png" : "image/jpeg",
      body: readFileSync(join(FIXTURES, file)),
    });
  });
  await page.route(
    (url) => url.pathname === "/api/tasks",
    (route) => route.fulfill({ json: TASKS })
  );
  await page.route(
    (url) => url.pathname === "/api/events",
    (route) => route.fulfill({ json: EVENTS })
  );
  await page.route(
    (url) => url.pathname === "/api/feeds",
    (route) =>
      route.fulfill({
        json: [{ id: "f1", name: "Calendar", type: "LOCAL", enabled: true }],
      })
  );
}

async function openHome(
  page: Page,
  scheme: "light" | "dark",
  spec: Record<string, DaySpec> = WEEK
) {
  await page.clock.setFixedTime(new Date(NOW));
  await page.addInitScript(() => {
    localStorage.setItem("needt:quick-tip:last-shown-at", "9999999999999");
    localStorage.setItem("needt-visit-count", "0");
  });
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
  await signInVisualUser(page);
  const user = await prisma.user.findUniqueOrThrow({
    where: { email: VISUAL_TEST_EMAIL },
    select: { id: true },
  });
  await prisma.featureFlagOverride.upsert({
    where: { flagKey_userId: { flagKey: "day_focus", userId: user.id } },
    update: { enabled: true },
    create: { flagKey: "day_focus", userId: user.id, enabled: true },
  });
  const res = await page.request.patch("/api/user-settings", {
    data: { theme: scheme },
  });
  expect(res.ok()).toBe(true);
  await mock(page, spec);
  if (process.env.WBP_DEBUG) {
    page.on("console", (m) =>
      console.log("[console]", m.type(), m.text().slice(0, 600))
    );
    page.on("pageerror", (e) =>
      console.log("[pageerror]", e.stack?.slice(0, 1500))
    );
  }
  await page.goto("/today");
  await page.addStyleTag({
    content:
      'nextjs-portal, .tsqd-parent-container, aside[aria-label="Quick Tip"] { display: none !important; }',
  });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  const widget = page.locator(".wp");
  await expect(widget).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".wp .wkm-skel")).toHaveCount(0);
  // Off-screen covers are lazy: load them all so no shot catches a gap.
  await page.evaluate(() =>
    document
      .querySelectorAll<HTMLImageElement>(".wp img")
      .forEach((i) => (i.loading = "eager"))
  );
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll<HTMLImageElement>(".wp img")).every(
      (i) => i.complete
    )
  );
  return widget;
}

async function shot(
  page: Page,
  name: string,
  target: Locator | Page = page.locator(".wp"),
  quiet = true
) {
  // An open popover or sheet closes on blur, so the picker shot skips this.
  if (quiet) {
    await page.evaluate(() =>
      (document.activeElement as HTMLElement)?.blur?.()
    );
    await page.mouse.move(0, 0);
  }
  await page.waitForTimeout(450);
  // The phone's floating bar and buttons would sit on the element shots.
  await page.evaluate(() => {
    for (const el of Array.from(
      document.querySelectorAll<HTMLElement>("body *")
    )) {
      if (getComputedStyle(el).position !== "fixed") continue;
      if (
        el.closest(".wp, [role=dialog]") ||
        el.querySelector("[role=dialog], .wp")
      )
        continue;
      if (el.tagName.toLowerCase() === "nextjs-portal") continue;
      el.style.display = "none";
    }
  });
  const dir = process.env.WBP_SHOTS;
  const device = page.viewportSize()!.width < 700 ? "phone" : "desktop";
  if (dir)
    await target.screenshot({
      path: join(dir, `${name}-${device}.png`),
    });
  else await expect(target).toHaveScreenshot(`${name}.png`);
}

test.afterAll(async () => {
  const user = await prisma.user.findUnique({
    where: { email: VISUAL_TEST_EMAIL },
    select: { id: true },
  });
  if (user)
    await prisma.featureFlagOverride.deleteMany({
      where: { flagKey: "day_focus", userId: user.id },
    });
});

for (const scheme of ["light", "dark"] as const) {
  test.describe(scheme, () => {
    test("collapsed week", async ({ page }) => {
      await openHome(page, scheme);
      await shot(page, `collapsed-${scheme}`);
    });

    test("expanded month", async ({ page }) => {
      await openHome(page, scheme);
      await page.getByRole("button", { name: "Expand to month" }).click();
      await expect(page.locator(".wp-month")).toBeVisible();
      await shot(page, `expanded-${scheme}`);
    });

    test("a past day tapped", async ({ page }) => {
      await openHome(page, scheme);
      await page.locator(".wp-day").nth(3).click();
      await expect(page.locator(".wp-sum")).toContainText("Thu 17");
      await shot(page, `day-tapped-${scheme}`);
    });

    test("an agent's suggestion", async ({ page }) => {
      await openHome(page, scheme);
      await page.locator(".wp-day").nth(6).click();
      await expect(page.locator(".wp-sug")).toBeVisible();
      await shot(page, `suggestion-${scheme}`);
    });

    test("overflow (+N)", async ({ page }) => {
      await openHome(page, scheme, OVERFLOW);
      await expect(page.locator(".wp .wkm-more").first()).toBeVisible();
      await shot(page, `overflow-${scheme}`);
    });

    test("the picker", async ({ page }) => {
      await openHome(page, scheme);
      await page.locator(".wp-day").nth(3).click();
      await page
        .locator(".wp")
        .getByRole("button", { name: "Edit", exact: true })
        .click();
      // The weekly rotation sheet is mounted too, closed: pick the day's picker.
      const pick = page.locator(".wkp:has(.wkp-pick)");
      await expect(pick.first()).toBeVisible();
      await page.waitForTimeout(300);
      await shot(page, `picker-${scheme}`, page, false);
    });
  });
}
