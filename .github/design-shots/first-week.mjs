// The week a new visitor is shown on /start, for before/after pictures (throwaway CI only).
//   node ./first-week.mjs <variant> <users.json> <outDir>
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

const { ctx, page } = await open(null);
const next = async (from) => {
  await tap(page, CTA, `cta on ${from}`);
  await page.waitForTimeout(400);
};
try {
  await go(page, "/start");
  for (const s of ["welcome", "name", "cats", "tasks", "repeats", "priority", "days", "rhythm"]) {
    if (!(await waitStep(page, s, 15_000))) note(`NOT ON ${s}, on ${await at(page)}`);
    await page.waitForTimeout(2200);
    if (s === "name") await fill(page, 'input[aria-label="Your first name"]', "Alex");
    await next(s);
  }
  await waitStep(page, "calendar", 15_000);
  await page.waitForTimeout(2000);
  await next("calendar");
  if (!(await waitStep(page, "week"))) note(`NOT ON week, on ${await at(page)}`);
  await page.waitForTimeout(3500);
  await metrics(page, "week");
  await shot(page, "week");
  await tap(page, '.ob3-body button:has-text("Week")', "week seg");
  await page.waitForTimeout(1500);
  await shot(page, "week-grid");
} finally {
  await ctx.close();
  await browser.close();
  await prisma.$disconnect();
}
