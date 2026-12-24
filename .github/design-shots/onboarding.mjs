// Every onboarding screen, one by one (branch shots/onboarding, throwaway CI only).
//   node ./onboarding.mjs <variant> <users.json> <outDir>
//   variant: desktop-light | desktop-dark | phone-light | phone-dark
// Invented data only. Requests that would leave 127.0.0.1 are aborted.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { chromium, devices } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

const [variant, usersFile, out] = process.argv.slice(2);
const HOST = "http://127.0.0.1:3000";
const users = JSON.parse(fs.readFileSync(usersFile, "utf8"));
const [sizeTag, scheme] = variant.split("-");
const PHONE = sizeTag === "phone";
const prisma = new PrismaClient();
fs.mkdirSync(out, { recursive: true });
const REPORT = path.join(out, `report-${variant}.txt`);
const note = (line) => {
  console.log(line);
  fs.appendFileSync(REPORT, line + "\n");
};

const browser = await chromium.launch();

// The account theme beats the OS scheme and defaults to dark: set it to the variant's.
async function theme(userId) {
  await prisma.userSettings.upsert({
    where: { userId },
    update: { theme: scheme },
    create: { userId, theme: scheme, timeZone: "Europe/Zurich" },
  });
}

async function open(userKey, { consent = true } = {}) {
  if (userKey) await theme(users[userKey].id);
  const size = PHONE
    ? { ...devices["iPhone 13"], viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }
    : { viewport: { width: 1440, height: 900 } };
  const ctx = await browser.newContext({ ...size, colorScheme: scheme, locale: "en-US", timezoneId: "Europe/Zurich" });
  const base = { domain: "127.0.0.1", path: "/", sameSite: "Lax" };
  const cookies = [];
  if (consent) cookies.push({ ...base, name: "needt_consent", value: "declined" });
  if (userKey) cookies.push({ ...base, name: "next-auth.session-token", value: users[userKey].token, httpOnly: true });
  if (cookies.length) await ctx.addCookies(cookies);
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  await ctx.route("**/api/popups/next**", (r) => r.fulfill({ json: { popup: null } }));
  const page = await ctx.newPage();
  page.on("pageerror", (e) => note(`PAGEERROR ${page.url().replace(HOST, "")}: ${e.message.slice(0, 200)}`));
  return { ctx, page };
}

async function settle(page, ms = 900) {
  await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
  await page
    .waitForFunction(() => !document.querySelector('[data-skeleton],[aria-busy="true"]'), null, { timeout: 6_000 })
    .catch(() => {});
  await page.waitForTimeout(ms);
}

async function go(page, route) {
  await page
    .goto(HOST + route, { waitUntil: "domcontentloaded", timeout: 60_000 })
    .catch((e) => note(`WARN goto ${route}: ${e.message.split("\n")[0]}`));
  await settle(page);
}

// Numbers for "does the layout jump between steps": where the title and the buttons sit.
async function metrics(page, name) {
  const m = await page
    .evaluate(() => {
      const el = document.querySelector(".ob3");
      if (!el) return null;
      const box = (sel) => {
        const n = el.querySelector(sel);
        if (!n) return null;
        const r = n.getBoundingClientRect();
        const cs = getComputedStyle(n);
        return {
          x: Math.round(r.x),
          y: Math.round(r.y),
          w: Math.round(r.width),
          h: Math.round(r.height),
          font: `${cs.fontSize} ${cs.fontWeight} ${cs.fontFamily.split(",")[0]}`,
          radius: cs.borderRadius,
        };
      };
      const main = el.querySelector(".ob3-main");
      const kids = [...el.querySelectorAll(".ob3-stage *")]
        .map((n) => n.getBoundingClientRect())
        .filter((r) => r.width > 4 && r.height > 4);
      return {
        step: el.dataset.step,
        title: box(".ob3-stage h1, .ob3-stage h2"),
        sub: box(".ob3-sub"),
        cta: box(".ob3-cta"),
        back: box(".ob3-back"),
        pill: box(".ob3-pill"),
        link: box(".ob3-foot .ob3-link"),
        footer: box(".ob3-foot"),
        lowestContent: Math.round(Math.max(0, ...kids.map((r) => r.bottom))),
        scroll: main ? `${main.scrollHeight}/${main.clientHeight}` : null,
        viewport: innerHeight,
        // Not 0,0 means the whole page is shifted.
        origin: `${Math.round(el.getBoundingClientRect().x)},${Math.round(el.getBoundingClientRect().y)}`,
        overflowX: document.documentElement.scrollWidth - innerWidth,
      };
    })
    .catch(() => null);
  if (m) note(`M ${variant} ${name} ${JSON.stringify(m)}`);
}

// The markup of a screen, so the pictures of a redesign can reuse the real components.
async function dom(page, name) {
  const html = await page.evaluate(() => document.querySelector(".ob3")?.outerHTML ?? "").catch(() => "");
  if (html) fs.writeFileSync(path.join(out, `dom-${name}--${variant}.html`), html);
}

async function shot(page, name) {
  await dom(page, name);
  const file = path.join(out, `${name}--${variant}.png`);
  await page.screenshot({ path: file, timeout: 30_000 }).catch((e) => note(`FAIL shot ${name}: ${e.message.split("\n")[0]}`));
  console.log("shot", name, page.url().replace(HOST, ""));
}

// Shoot, then scroll the tallest scroller and shoot again (at most `max` pictures).
async function scrolled(page, name, max = 3) {
  await metrics(page, name);
  await shot(page, name);
  for (let i = 2; i <= max; i++) {
    const moved = await page.evaluate(() => {
      let best = null;
      for (const el of document.querySelectorAll("body *")) {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        if (!/(auto|scroll)/.test(cs.overflowY) || r.height < 200 || cs.visibility === "hidden") continue;
        const left = el.scrollHeight - el.clientHeight - el.scrollTop;
        const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        if (left > 40 && top && el.contains(top) && (!best || el.clientHeight > best.clientHeight)) best = el;
      }
      if (!best) return false;
      best.scrollTop += Math.round(best.clientHeight * 0.85);
      return true;
    });
    if (!moved) break;
    await page.waitForTimeout(600);
    await shot(page, `${name}~${i}`);
  }
  await page.evaluate(() => {
    const m = document.querySelector(".ob3-main");
    if (m) m.scrollTop = 0;
  });
}

async function tap(page, selector, label = selector) {
  const loc = page.locator(selector).filter({ visible: true }).first();
  if (await loc.count().catch(() => 0)) {
    const ok = await loc.click({ timeout: 6_000 }).then(() => true).catch(() => false);
    if (ok) {
      await page.waitForTimeout(700);
      return true;
    }
  }
  note(`NOTFOUND ${label} on ${page.url().replace(HOST, "")}`);
  return false;
}

const domClick = async (page, selector) => {
  await page.evaluate((s) => document.querySelector(s)?.click(), selector);
  await page.waitForTimeout(700);
};

const fill = async (page, selector, value) => {
  const loc = page.locator(selector).filter({ visible: true }).first();
  if (await loc.count()) await loc.fill(value);
  else note(`NOTFOUND field ${selector}`);
};

const at = (page) => page.locator(".ob3").getAttribute("data-step", { timeout: 15_000 }).catch(() => null);
const waitStep = (page, step, timeout = 40_000) =>
  page
    .waitForFunction((s) => document.querySelector(".ob3")?.getAttribute("data-step") === s, step, { timeout })
    .then(() => true)
    .catch(() => false);
const CTA = ".ob3-cta";

async function step(name, fn) {
  try {
    await fn();
  } catch (e) {
    note(`FAIL ${name}: ${e.message.replace(/\s+/g, " ").slice(0, 300)}`);
  }
}

// What the walk actually wrote into the account.
async function dump(userId) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { name: true, onboardingUses: true, onboardingCompletedAt: true },
  });
  const settings = await prisma.userSettings.findUnique({
    where: { userId },
    select: { timeZone: true, prefs: true, onboarding: true, weekStartDay: true },
  });
  const sched = await prisma.schedulingPreferences.findUnique({ where: { userId } });
  const auto = await prisma.autoScheduleSettings.findUnique({ where: { userId } });
  const notif = await prisma.notificationSettings.findUnique({ where: { userId } });
  const schedules = await prisma.workSchedule.findMany({ where: { userId }, include: { windows: true } });
  const tasks = await prisma.task.findMany({
    where: { userId },
    select: {
      title: true, source: true, duration: true, maxChunkMinutes: true, priorityLevel: true, energyRequired: true,
      scheduledStart: true, habitId: true, projectId: true, scheduleId: true,
    },
  });
  const counts = {
    projects: await prisma.project.count({ where: { userId } }),
    habits: await prisma.habit.count({ where: { userId } }),
    reminders: await prisma.taskReminder.count({ where: { userId } }),
    feeds: await prisma.calendarFeed.count({ where: { userId } }),
    subscription: await prisma.subscription.count({ where: { userId } }),
    trial: await prisma.trialGrant.count({ where: { userId } }),
  };
  note(`DB user ${JSON.stringify(user)}`);
  note(`DB settings ${JSON.stringify(settings)}`);
  note(`DB schedulingPreferences ${JSON.stringify(sched)}`);
  note(`DB autoScheduleSettings ${JSON.stringify(auto)}`);
  note(`DB notificationSettings ${JSON.stringify(notif)}`);
  note(`DB workSchedules ${JSON.stringify(schedules.map((s) => ({ name: s.name, isDefault: s.isDefault, windows: s.windows.length, first: s.windows[0] && `${s.windows[0].startTime}-${s.windows[0].endTime}` })))}`);
  note(`DB tasks ${JSON.stringify(tasks.map((t) => [t.title, t.duration, t.scheduledStart, t.source]))}`);
  note(`DB counts ${JSON.stringify(counts)}; tasks=${tasks.length} placed=${tasks.filter((t) => t.scheduledStart).length} sample ${JSON.stringify(tasks.slice(0, 3))}`);
}

// The first planned week in the real calendar, at 2x, with the account the walk made.
async function firstWeek(source) {
  const state = await source.storageState();
  const size = PHONE
    ? { ...devices["iPhone 13"], viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }
    : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };
  const ctx = await browser.newContext({ ...size, storageState: state, colorScheme: scheme, locale: "en-US", timezoneId: "Europe/Zurich" });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  await ctx.route("**/api/popups/next**", (r) => r.fulfill({ json: { popup: null } }));
  const page = await ctx.newPage();
  await go(page, "/calendar");
  await page.waitForTimeout(2500);
  const buttons = await page.evaluate(() =>
    [...document.querySelectorAll("button")]
      .map((b) => {
        const r = b.getBoundingClientRect();
        return { t: b.textContent.trim().slice(0, 20), a: b.getAttribute("aria-label"), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width) };
      })
      .filter((b) => b.w > 0 && b.y < 200),
  );
  note(`BUTTONS ${variant} ${JSON.stringify(buttons)}`);
  const forward = page.locator('button[aria-label*="Next" i]').filter({ visible: true }).first();
  if (await forward.count()) await forward.click({ timeout: 6_000 }).catch((e) => note(`WARN next: ${e.message.split("\n")[0]}`));
  else note(`NOTFOUND next week on ${variant}`);
  await settle(page, 2000);
  if (PHONE) {
    await shot(page, "40-next-week-strip");
    await tap(page, 'button:has-text("28")', "monday 28");
    await settle(page, 1500);
  }
  await shot(page, "41-first-week");
  await ctx.close();
}

async function walk() {
  const email = `walk-${variant}@needt.local`;

  await step("first visit", async () => {
    const { ctx, page } = await open(null, { consent: false });
    await go(page, "/start");
    await page.waitForTimeout(1500);
    await shot(page, "00-first-visit");
    await ctx.close();
  });

  const { ctx, page } = await open(null);
  const snap = (label, max = 3) => scrolled(page, label, max);
  const next = async (from) => {
    if (!(await tap(page, CTA, `cta on ${from}`))) return;
    await page.waitForTimeout(400);
  };

  await go(page, "/start");
  const simple = ["welcome", "name", "cats", "tasks", "repeats", "priority", "days", "rhythm"];
  for (const [i, s] of simple.entries()) {
    await step(s, async () => {
      if (!(await waitStep(page, s, 15_000))) return note(`NOT ON ${s}, on ${await at(page)}`);
      await page.waitForTimeout(2200);
      await snap(`${String(i + 1).padStart(2, "0")}-${s}`);
      if (s === "name") await fill(page, 'input[aria-label="Your first name"]', "Alex");
      await next(s);
    });
  }
  await step("calendar", async () => {
    await waitStep(page, "calendar", 15_000);
    await page.waitForTimeout(2000);
    await snap("09-calendar");
    await tap(page, '.ob3-row:has-text("Google Calendar")', "google row");
    await page.waitForTimeout(900);
    await snap("09b-calendar-picked", 1);
    await next("calendar");
  });
  await step("thinking", async () => {
    await waitStep(page, "thinking", 15_000);
    await page.waitForTimeout(3300);
    await metrics(page, "10-thinking");
    await shot(page, "10-thinking");
  });
  await step("week", async () => {
    if (!(await waitStep(page, "week"))) return note(`NOT ON week, on ${await at(page)}`);
    await page.waitForTimeout(3000);
    await snap("11-week", 4);
    await tap(page, '.ob3-body button:has-text("Week")', "week seg");
    await page.waitForTimeout(1500);
    await snap("11b-week-grid", 2);
    await next("week");
  });
  await step("notify", async () => {
    await waitStep(page, "notify", 15_000);
    await page.waitForTimeout(2000);
    await snap("12-notify");
    await next("notify");
  });
  await step("account", async () => {
    await waitStep(page, "account", 15_000);
    await page.waitForTimeout(2200);
    await snap("13-account");
    await tap(page, 'button.ob3-sso:has-text("Continue with email")', "continue with email");
    await page.locator('.ob3 input[type="checkbox"]').first().check({ force: true }).catch(() => note("NOTFOUND age box"));
    await fill(page, 'input[aria-label="Email"]', email);
    await fill(page, 'input[aria-label="Password"]', "Needt-walk-Password1");
    await page.waitForTimeout(900);
    await snap("13b-account-email", 2);
    await tap(page, 'button.ob3-sso:has-text("Create account")', "create account");
  });

  let user = null;
  await step("verify", async () => {
    await waitStep(page, "verify", 20_000);
    await page.waitForTimeout(2200);
    await snap("14-verify-waiting");
    user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (!user) return note("FAIL the account was not created");
    await theme(user.id);
    const raw = `walk-${variant}`;
    await prisma.verificationToken.deleteMany({ where: { identifier: email } });
    await prisma.verificationToken.create({
      data: { identifier: email, token: createHash("sha256").update(raw).digest("hex"), expires: new Date(Date.now() + 86_400_000) },
    });
    const mail = await ctx.newPage();
    await go(mail, `/auth/confirm-email?email=${encodeURIComponent(email)}&token=${raw}`);
    await shot(mail, "14b-link-opened");
    await tap(mail, "[data-auth-confirm]", "confirm button");
    await settle(mail, 1200);
    await shot(mail, "14c-link-confirmed");
    await tap(mail, 'button:has-text("Continue to Needt"), a:has-text("Continue to Needt")', "continue to needt");
    await settle(mail, 3000);
    note(`FLOW ${variant}: "Continue to Needt" lands on ${mail.url().replace(HOST, "")} step=${await at(mail)}`);
    await shot(mail, "14d-continue-to-needt");
    await mail.close();
    await page.bringToFront();
    const moved = await waitStep(page, "gift", 15_000);
    note(`FLOW ${variant}: the waiting tab moved to gift by itself: ${moved}, it is on ${await at(page)} ${page.url().replace(HOST, "")}`);
    if (!moved) await go(page, "/start?step=gift");
  });

  await step("gift", async () => {
    await waitStep(page, "gift", 15_000);
    await page.waitForTimeout(3000);
    await snap("15-gift", 2);
    await next("gift");
  });
  await step("plans", async () => {
    await waitStep(page, "plans", 15_000);
    await page.waitForTimeout(2500);
    await snap("16-plans", 4);
    // DOM clicks and scrolling .ob3-main only: Playwright's own scroll-into-view also
    // shifts the overflow-hidden page around it, which no person can do.
    await domClick(page, "button.ob3-alt");
    await page.evaluate(() => {
      const m = document.querySelector(".ob3-main");
      if (m) m.scrollTop = m.scrollHeight;
    });
    await page.waitForTimeout(900);
    await shot(page, "16b-plans-lifetime-picked");
    await page.evaluate(() => (document.querySelector(".ob3-main").scrollTop = 0));
    await next("plans");
    await waitStep(page, "card", 15_000);
    await page.waitForTimeout(2500);
    await snap("17b-card-lifetime");
    await tap(page, ".ob3-back", "back");
    await waitStep(page, "plans", 15_000);
    await domClick(page, "button.ob3-pro");
    await next("plans");
  });
  await step("card", async () => {
    await waitStep(page, "card", 15_000);
    await page.waitForTimeout(2500);
    await snap("17-card");
    await tap(page, '.ob3-foot button:has-text("Continue without a subscription")', "skip payment");
  });
  await step("bar", async () => {
    await waitStep(page, "bar", 15_000);
    await page.waitForTimeout(3000);
    await snap("18-bar");
    await next("bar");
  });
  await step("opening and landing", async () => {
    await waitStep(page, "opening", 10_000);
    await page.waitForTimeout(700);
    await metrics(page, "19-opening");
    await shot(page, "19-opening");
    await page.waitForTimeout(1900);
    await shot(page, "19b-opening-lines");
    await page.waitForURL(/\/(connections|calendar)/, { timeout: 40_000 }).catch(() => note("NO redirect from opening"));
    await settle(page, 3000);
    note(`FLOW ${variant}: after opening lands on ${page.url().replace(HOST, "")}`);
    await shot(page, "20-landing");
    await go(page, "/calendar");
    await page.waitForTimeout(3000);
    await shot(page, "21-calendar");
    await go(page, "/today");
    await page.waitForTimeout(3500);
    await scrolled(page, "22-today", 3);
  });
  await step("first week", () => firstWeek(ctx));
  await step("google variant of verify", async () => {
    await page.goto(HOST + "/start?step=verify&acct=google", { waitUntil: "domcontentloaded" });
    await waitStep(page, "verify", 15_000);
    await page.waitForTimeout(800);
    await shot(page, "14e-verify-google");
  });
  if (user) await step("dump", () => dump(user.id));
  await ctx.close();
}

// An account whose gift is already used up sees other words on gift, plans and card.
async function usedGift() {
  const { ctx, page } = await open("ended");
  await step("used gift", async () => {
    await go(page, "/start?step=gift");
    await page.waitForTimeout(2500);
    await scrolled(page, "30-used-gift", 1);
    await tap(page, CTA, "cta on used gift");
    await waitStep(page, "plans", 15_000);
    await page.waitForTimeout(2500);
    await scrolled(page, "31-used-plans", 2);
    await tap(page, CTA, "cta on used plans");
    await waitStep(page, "card", 15_000);
    await page.waitForTimeout(2500);
    await scrolled(page, "32-used-card", 2);
  });
  await ctx.close();
}

try {
  await walk();
  await usedGift();
} finally {
  await browser.close();
  await prisma.$disconnect();
}
