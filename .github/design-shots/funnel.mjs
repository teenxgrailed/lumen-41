// Screenshots of the path from sign-up to payment (.github/workflows/design-shots.yml
// on branch shots/payment-path). Throwaway CI server only; every request that would
// leave 127.0.0.1 is aborted, checkout and mail answers are faked in the browser.
//
//   node ./funnel.mjs <group> <variant> <users.json> <outDir>
//   group: checks | signup | app      variant: desktop-light ... phone-dark
//
// Every shot is the viewport as a person sees it; "-2", "-3" are the same screen
// scrolled down. Facts (covered controls, close buttons, errors) go to report-*.txt.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { chromium, devices } from "@playwright/test";
import { PrismaClient } from "@prisma/client";

const [group, variant, usersFile, out] = process.argv.slice(2);
const HOST = "http://127.0.0.1:3000";
const users = JSON.parse(fs.readFileSync(usersFile, "utf8"));
const [sizeTag, scheme] = variant.split("-");
const PHONE = sizeTag === "phone";
const prisma = new PrismaClient();
fs.mkdirSync(out, { recursive: true });
const REPORT = path.join(out, `report-${group}-${variant}.txt`);
const note = (line) => {
  console.log(line);
  fs.appendFileSync(REPORT, line + "\n");
};

const browser = await chromium.launch();

// The account theme beats the OS scheme and defaults to dark: set it to the variant's.
async function theme(where) {
  const ids = (await prisma.user.findMany({ where, select: { id: true } })).map((u) => u.id);
  for (const userId of ids) {
    await prisma.userSettings.upsert({ where: { userId }, update: { theme: scheme }, create: { userId, theme: scheme, timeZone: "Europe/Zurich" } });
  }
}

async function open(userKey, opts = {}) {
  if (userKey) await theme({ id: users[userKey].id });
  const { consent = true, popups = false, colorScheme = scheme } = opts;
  const size = PHONE
    ? { ...devices["iPhone 13"], viewport: { width: 390, height: 844 } }
    : { viewport: { width: 1440, height: 900 } };
  const ctx = await browser.newContext({
    ...size,
    colorScheme,
    locale: "en-US",
    timezoneId: "Europe/Zurich",
  });
  const cookies = [];
  const base = { domain: "127.0.0.1", path: "/", sameSite: "Lax" };
  if (consent) cookies.push({ ...base, name: "needt_consent", value: "declined" });
  if (userKey) cookies.push({ ...base, name: "next-auth.session-token", value: users[userKey].token, httpOnly: true });
  if (cookies.length) await ctx.addCookies(cookies);
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  await ctx.route("**/api/ai-settings", async (route) => {
    const res = await route.fetch().catch(() => null);
    if (!res) return route.abort().catch(() => {});
    let body = {};
    try { body = await res.json(); } catch {}
    await route.fulfill({ response: res, json: { ...body, hostedAvailable: true } }).catch(() => {});
  });
  await ctx.route("**/api/popups/*/event", (r) => r.fulfill({ json: { ok: true } }));
  if (popups) {
    await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false }));
  } else {
    await ctx.route("**/api/popups/next**", (r) => r.fulfill({ json: { popup: null } }));
  }
  const page = await ctx.newPage();
  page.on("pageerror", (e) => note(`PAGEERROR ${userKey ?? "anon"} ${page.url().replace(HOST, "")}: ${e.message.slice(0, 200)}`));
  return { ctx, page };
}

async function settle(page, ms = 900) {
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
  await page
    .waitForFunction(() => !document.querySelector('[data-skeleton],[aria-busy="true"]'), null, { timeout: 8_000 })
    .catch(() => {});
  await page.waitForTimeout(ms);
}

async function go(page, route) {
  await page.goto(HOST + route, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch((e) => note(`WARN goto ${route}: ${e.message.split("\n")[0]}`));
  await settle(page);
}

async function shot(page, name) {
  const file = path.join(out, `${name}--${variant}.png`);
  await page.screenshot({ path: file, timeout: 30_000 }).catch((e) => note(`FAIL shot ${name}: ${e.message.split("\n")[0]}`));
  console.log("shot", name, page.url().replace(HOST, ""));
}

// Shoot, then scroll the tallest scroller and shoot again (at most `max` pictures).
async function scrolled(page, name, max = 3) {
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
    if (!moved) return;
    await page.waitForTimeout(500);
    await shot(page, `${name}-${i}`);
  }
}

// Try selectors in turn and click the first visible one.
async function tap(page, selectors, label) {
  for (const sel of [].concat(selectors)) {
    const loc = page.locator(sel).filter({ visible: true }).first();
    if (!(await loc.count().catch(() => 0))) continue;
    const ok = await loc.click({ timeout: 5_000 }).then(() => true).catch(() => false);
    if (ok) {
      await page.waitForTimeout(900);
      return true;
    }
  }
  note(`NOTFOUND ${label ?? selectors} on ${page.url().replace(HOST, "")}`);
  return false;
}

async function step(name, fn) {
  try {
    await fn();
  } catch (e) {
    note(`FAIL step ${name}: ${e.message.replace(/\s+/g, " ").slice(0, 300)}`);
  }
}

async function withPage(userKey, opts, fn) {
  const { ctx, page } = await open(userKey, opts);
  try {
    await fn(page, ctx);
  } finally {
    await ctx.close().catch(() => {});
  }
}

/* ---------------- checks: cookie banner, close buttons (phone) ------------- */

const covered = (page) =>
  page.evaluate(() => {
    const banner = document.querySelector(".needt-consent");
    if (!banner) return null;
    const b = banner.getBoundingClientRect();
    const list = [];
    const sel = 'button,a[href],input,textarea,select,[role="button"],[role="tab"],[role="checkbox"],[tabindex="0"]';
    for (const el of document.querySelectorAll(sel)) {
      if (banner.contains(el)) continue;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (r.width < 4 || r.height < 4 || cs.visibility === "hidden" || cs.pointerEvents === "none" || +cs.opacity === 0) continue;
      const w = Math.min(r.right, b.right) - Math.max(r.left, b.left);
      const h = Math.min(r.bottom, b.bottom, innerHeight) - Math.max(r.top, b.top, 0);
      if (w <= 0 || h <= 0) continue;
      const hit = document.elementFromPoint(Math.max(r.left, b.left) + w / 2, Math.max(r.top, b.top, 0) + h / 2);
      if (!hit || !banner.contains(hit)) continue;
      const label = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("placeholder") || el.className).toString().trim().replace(/\s+/g, " ").slice(0, 60);
      list.push(`${Math.round((100 * w * h) / (r.width * r.height))}% "${label}"`);
    }
    return { rect: `y=${Math.round(b.top)}..${Math.round(b.bottom)} of ${innerHeight}`, list };
  });

const scrollToEnd = (page) =>
  page.evaluate(() => {
    for (const el of document.querySelectorAll("body, body *")) {
      if (el.scrollHeight - el.clientHeight > 40 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) el.scrollTop = el.scrollHeight;
    }
    window.scrollTo(0, document.body.scrollHeight);
  });

const closeReport = (page, where) =>
  page
    .evaluate(() => {
      const seen = [];
      const visible = (el) => {
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4 || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) return null;
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return hit && (el === hit || el.contains(hit)) ? r : null;
      };
      for (const el of document.querySelectorAll('button,a[href],[role="button"]')) {
        const label = (el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\s+/g, " ");
        const marked = el.matches("[data-pw-close],[data-ntm-close],.pk-sheet-x,.kp-x");
        if (!marked && !/^(close|back|done|dismiss|cancel)\b|^[×✕]$/i.test(label)) continue;
        const r = visible(el);
        if (r) seen.push(`"${label.slice(0, 40)}" at x=${Math.round(r.x)},y=${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
      const dialogs = [...document.querySelectorAll('[role="dialog"]')]
        .filter((d) => getComputedStyle(d).visibility !== "hidden" && d.getBoundingClientRect().height > 100)
        .map((d) => d.getAttribute("aria-label") || d.className.toString().slice(0, 30));
      return { seen, dialogs };
    })
    .then(({ seen, dialogs }) => note(`CLOSE ${where}: dialogs=[${dialogs.join("; ")}] close-like visible buttons=${seen.length ? seen.join(" | ") : "NONE"}`));

async function checks() {
  for (const user of ["day1", "empty"]) {
    for (const route of ["today", "calendar", "habits", "tasks"]) {
      await step(`cookie ${user} ${route}`, () =>
        withPage(user, { consent: false }, async (page) => {
          await go(page, "/" + route);
          await shot(page, `cookie-${user}-${route}`);
          const a = await covered(page);
          note(`COOKIE ${variant} ${user} /${route}: banner ${a ? a.rect : "NOT SHOWN"}; covers: ${a?.list.join(" | ") || "no control"}`);
          await scrollToEnd(page);
          await page.waitForTimeout(700);
          await shot(page, `cookie-${user}-${route}-scrolled-end`);
          const z = await covered(page);
          note(`COOKIE ${variant} ${user} /${route} scrolled to end: still covers: ${z?.list.join(" | ") || "no control"}`);
        })
      );
    }
  }

  await step("menu and settings", () =>
    withPage("day1", {}, async (page) => {
      await go(page, "/today");
      if (!(await tap(page, ["[data-nfb-menu]", '[aria-label^="Every place"]', 'button[aria-label="Menu"]', "[data-nva-menu]", 'button[aria-label*="menu" i]'], "dock menu button"))) return;
      await shot(page, "close-menu");
      await closeReport(page, "phone menu");
      if (await tap(page, ["[data-ntm-places]"], "all places")) {
        await shot(page, "close-menu-places");
        await closeReport(page, "phone menu, all places");
        await tap(page, ["[data-ntm-places]"]);
      }
      if (!(await tap(page, ["[data-ntm-settings]", 'button[aria-label="Settings"]'], "menu settings button"))) return;
      await settle(page, 1200);
      await shot(page, "close-settings-root");
      await closeReport(page, "settings sheet root");
      const titles = await page.locator(".ps11-stage .ps-row-title").allTextContents();
      note(`settings rows: ${titles.join(", ")}`);
      for (const t of titles.filter((x) => /plan|account|appearance|menu/i.test(x)).slice(0, 4)) {
        if (!(await tap(page, [`.ps11-stage .ps-row-title:text-is("${t}")`], `row ${t}`))) continue;
        await settle(page);
        const slug = t.toLowerCase().replace(/[^a-z]+/g, "-");
        await shot(page, `close-settings-${slug}`);
        await closeReport(page, `settings page ${t}`);
        await tap(page, ['button[aria-label="Back to Settings"]'], "back to settings");
      }
    })
  );

  for (const [name, route] of [["settings-deeplink", "/settings#plan"], ["paywall", "/upgrade"]]) {
    await step(name, () =>
      withPage("day1", {}, async (page) => {
        await go(page, route);
        await settle(page, 1500);
        await shot(page, `close-${name}`);
        await closeReport(page, name);
      })
    );
  }
  await step("new task sheet", () =>
    withPage("day1", {}, async (page) => {
      await go(page, "/today");
      if (await tap(page, ["[data-nfb-add]", 'button[aria-label="New task"]', 'button[aria-label*="new" i]'], "new task")) {
        await shot(page, "close-new-task");
        await closeReport(page, "new task sheet");
      }
    })
  );
}

/* ---------------- signup: sign-in, gate, onboarding, first day ------------- */

const fill = async (page, selector, value) => {
  const loc = page.locator(selector).filter({ visible: true }).first();
  if (await loc.count()) await loc.fill(value);
  else note(`NOTFOUND field ${selector}`);
};
const MAIL = 'input[aria-label="Email"]';
const PASS = 'input[aria-label="Password"]';

async function signinStates() {
  const anon = (name, route, fn, opts = {}) =>
    step(name, () =>
      withPage(null, opts, async (page, ctx) => {
        await go(page, route);
        await fn(page, ctx);
      })
    );
  const passwordFace = async (page) => {
    await tap(page, ["[data-auth-use-password]"], "use password");
  };

  await anon("signin-first-visit", "/auth/signin", async (p) => shot(p, "s01-signin-first-visit-cookie"), { consent: false });
  await anon("signin", "/auth/signin", async (p) => {
    await scrolled(p, "s02-signin");
    if (await tap(p, ["button.auth-more-ways", "button.mau-more-ways"], "more ways")) await scrolled(p, "s03-signin-more-ways");
  });
  await anon("signin-code", "/auth/signin", async (p) => {
    await p.route("**/api/auth/email-code/request", (r) => r.fulfill({ json: { ok: true, resendAfterSeconds: 60 } }));
    await tap(p, ["[data-auth-send-code]"], "send code");
    await shot(p, "s04-code-empty-email");
    await fill(p, 'input[placeholder="Your email"], input[placeholder="Email"]', "new.person@example.com");
    await tap(p, ["[data-auth-send-code]"], "send code");
    await shot(p, "s05-code-step");
    await fill(p, 'input[placeholder="6-digit code"]', "000000");
    await tap(p, ["[data-auth-verify-code]"], "verify code");
    await settle(p, 1500);
    await shot(p, "s06-code-wrong");
  });
  await anon("signin-code-limited", "/auth/signin", async (p) => {
    await p.route("**/api/auth/email-code/request", (r) => r.fulfill({ status: 429, json: { error: "Too many requests" } }));
    await fill(p, 'input[placeholder="Your email"], input[placeholder="Email"]', "new.person@example.com");
    await tap(p, ["[data-auth-send-code]"], "send code");
    await shot(p, "s07-code-rate-limited");
  });
  await anon("signin-password", "/auth/signin", async (p) => {
    await passwordFace(p);
    await shot(p, "s08-password-face");
    await fill(p, MAIL, "not-an-email");
    await tap(p, ["[data-auth-submit]"]);
    await shot(p, "s09-bad-email");
    await fill(p, MAIL, users.free.email);
    await tap(p, ["[data-auth-submit]"]);
    await fill(p, PASS, "wrong-password-1");
    await tap(p, ["[data-auth-submit]"]);
    await settle(p, 2000);
    await scrolled(p, "s10-wrong-password");
  });
  await anon("forgot", "/auth/signin", async (p) => {
    await passwordFace(p);
    await fill(p, MAIL, users.free.email);
    await tap(p, ["[data-auth-submit]"]);
    if (await tap(p, ["[data-auth-forgot]"], "forgot")) {
      await shot(p, "s11-forgot");
      await p.route("**/api/auth/reset-password/request", (r) => r.fulfill({ json: { ok: true } }));
      await tap(p, ["[data-auth-send-link]"]);
      await shot(p, "s12-forgot-sent");
    }
  });
  await anon("signup", "/auth/signin?mode=signup", async (p) => {
    await scrolled(p, "s13-signup");
    await passwordFace(p);
    await fill(p, MAIL, users.free.email);
    await tap(p, ["[data-auth-submit]"]);
    await fill(p, PASS, "short");
    await tap(p, ["[data-auth-submit]"]);
    await scrolled(p, "s14-signup-short-password");
    await fill(p, PASS, "Long-enough-Password1");
    await tap(p, ["[data-auth-submit]"]);
    await scrolled(p, "s15-signup-no-age-box");
    await p.locator('input[type="checkbox"]').first().check({ force: true }).catch(() => note("NOTFOUND age box"));
    await tap(p, ["[data-auth-submit]"]);
    await settle(p, 2000);
    await scrolled(p, "s16-signup-already-has-account");
  });
  await anon("signup-offline", "/auth/signin?mode=signup", async (p, ctx) => {
    await ctx.setOffline(true);
    await p.waitForTimeout(800);
    await scrolled(p, "s17-offline");
  });
  await anon("signup-network", "/auth/signin?mode=signup", async (p) => {
    await passwordFace(p);
    await p.route("**/api/auth/register", (r) => r.abort());
    await p.locator('input[type="checkbox"]').first().check({ force: true }).catch(() => {});
    await fill(p, MAIL, "network@example.com");
    await tap(p, ["[data-auth-submit]"]);
    await fill(p, PASS, "Long-enough-Password1");
    await tap(p, ["[data-auth-submit]"]);
    await scrolled(p, "s18-signup-network-error");
  });
  await anon("keyboard", "/auth/signin", async (p) => {
    for (let i = 1; i <= 4; i++) {
      await p.keyboard.press("Tab");
      await p.waitForTimeout(300);
      await shot(p, `s19-keyboard-tab${i}`);
    }
  });
  for (const code of ["OAuthAccountNotLinked", "AccessDenied", "OAuthCallback"]) {
    await anon(`error ${code}`, `/auth/signin?error=${code}`, async (p) => shot(p, `s20-oauth-error-${code}`));
  }
  await anon("confirm-bad-link", "/auth/confirm-email?email=someone%40example.com&token=expired", async (p) => {
    await shot(p, "s21-confirm-ready");
    await tap(p, ["[data-auth-confirm]"]);
    await settle(p);
    await shot(p, "s22-confirm-expired");
  });
  await anon("confirm-no-token", "/auth/confirm-email", async (p) => shot(p, "s23-confirm-invalid"));
  await anon("reset-bad", "/auth/reset-password?token=bad&email=someone%40example.com", async (p) => shot(p, "s24-reset-bad-token"));

  await step("gate", () =>
    withPage("unverified", {}, async (p) => {
      await go(p, "/today");
      await scrolled(p, "g01-check-inbox");
      await p.route("**/api/auth/email-verification/request", (r) => r.fulfill({ json: { ok: true } }));
      await tap(p, ["[data-auth-resend-confirm]"]);
      await shot(p, "g02-check-inbox-resent");
    })
  );
}

async function onboarding() {
  const email = `walk-${variant}@needt.local`;
  await withPage(null, {}, async (page, ctx) => {
    const at = () => page.locator(".ob3").getAttribute("data-step", { timeout: 15_000 });
    const waitLeave = (from) =>
      page.waitForFunction((f) => document.querySelector(".ob3")?.getAttribute("data-step") !== f, from, { timeout: 40_000 }).then(() => true).catch(() => false);
    let n = 0;
    const snap = async (label, max = 3) => scrolled(page, `o${String(++n).padStart(2, "0")}-${label}`, max);
    await go(page, "/start");
    for (let i = 0; i < 16; i++) {
      const s = await at();
      if (s === "account") break;
      if (s === "thinking") {
        await page.waitForTimeout(2500);
        await shot(page, `o${String(++n).padStart(2, "0")}-thinking`);
        await waitLeave(s);
        continue;
      }
      await page.waitForTimeout(1600);
      await snap(s);
      if (s === "name") await fill(page, 'input[aria-label="Your first name"]', "Alex");
      if (!(await tap(page, [".ob3-cta"], `cta on ${s}`))) break;
      if (!(await waitLeave(s))) {
        note(`STUCK on onboarding step ${s}`);
        await snap(`${s}-stuck`);
        break;
      }
    }
    await page.waitForTimeout(1600);
    await snap("account");
    await tap(page, ['button.ob3-sso:has-text("Continue with email")'], "continue with email");
    await snap("account-email");
    await fill(page, 'input[aria-label="Email"]', email);
    await fill(page, 'input[aria-label="Password"]', "Needt-walk-Password1");
    await tap(page, ['button.ob3-sso:has-text("Create account")']);
    await snap("account-no-age-box");
    await page.locator('.ob3 input[type="checkbox"]').first().check({ force: true }).catch(() => note("NOTFOUND age box on /start"));
    await page.evaluate(() => (document.querySelector(".ob3").dataset.shotsMark = "1"));
    await tap(page, ['button.ob3-sso:has-text("Create account")']);
    const seen = [];
    for (let i = 0; i < 30; i++) {
      const v = await page.evaluate(() => {
        const el = document.querySelector(".ob3");
        return el ? `${el.dataset.step}${el.dataset.shotsMark ? "" : "(remounted)"}` : "no-flow";
      });
      if (seen.at(-1) !== v) seen.push(v);
      await page.waitForTimeout(200);
    }
    note(`SIGNUP ${variant}: after "Create account" the flow went ${seen.join(" -> ")}`);
    await snap("after-create-account", 1);

    const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (!user) return note("FAIL /start did not create the account");
    await theme({ id: user.id });
    const raw = `walk-${variant}`;
    await prisma.verificationToken.deleteMany({ where: { identifier: email } });
    await prisma.verificationToken.create({
      data: { identifier: email, token: createHash("sha256").update(raw).digest("hex"), expires: new Date(Date.now() + 86_400_000) },
    });
    const mail = await ctx.newPage();
    await go(mail, `/auth/confirm-email?email=${encodeURIComponent(email)}&token=${raw}`);
    await shot(mail, `o${String(++n).padStart(2, "0")}-link-opened`);
    await tap(mail, ["[data-auth-confirm]"]);
    await settle(mail, 1200);
    await shot(mail, `o${String(++n).padStart(2, "0")}-link-confirmed`);
    await tap(mail, ['button:has-text("Continue to Needt")', 'a:has-text("Continue to Needt")']);
    await settle(mail, 2500);
    note(`SIGNUP ${variant}: "Continue to Needt" lands on ${mail.url().replace(HOST, "")}`);
    await shot(mail, `o${String(++n).padStart(2, "0")}-continue-to-needt`);
    await mail.close();
    await page.bringToFront();
    // The rest of the flow, opened directly: the person above never gets here by themselves.
    await go(page, "/start?step=gift");
    await page.waitForTimeout(2000);
    await snap("gift");
    await tap(page, [".ob3-cta"], "gift cta");
    await page.waitForTimeout(1800);
    await snap("plans", 4);
    await tap(page, ['.ob3 button.ob3-alt:has-text("Lifetime")']);
    await snap("plans-lifetime");
    await tap(page, [".ob3-cta"], "lifetime cta");
    await page.waitForTimeout(1800);
    await snap("card-lifetime");
    await tap(page, [".ob3-back"], "back");
    await page.waitForTimeout(1200);
    await tap(page, [".ob3-pro"]);
    await tap(page, [".ob3-cta"], "pro cta");
    await page.waitForTimeout(1800);
    await snap("card-pro");
    await page.locator('.ob3 input[type="checkbox"]').first().check({ force: true }).catch(() => note("NOTFOUND waiver on card step"));
    await page.route("**/api/billing/checkout", (r) =>
      r.request().method() === "POST" ? r.fulfill({ status: 502, json: { error: "Could not start checkout." } }) : r.continue()
    );
    await tap(page, [".ob3-cta"], "checkout");
    await snap("card-error");
    await page.unroute("**/api/billing/checkout");
    await page.route("**/api/billing/checkout", async (r) => {
      if (r.request().method() !== "POST") return r.continue();
      await new Promise((res) => setTimeout(res, 8000));
      await r.fulfill({ status: 502, json: { error: "Could not start checkout." } }).catch(() => {});
    });
    await tap(page, [".ob3-cta"], "checkout slow");
    await snap("card-slow", 1);
    await page.waitForTimeout(8000);
    await page.unroute("**/api/billing/checkout");
    await tap(page, ['button:has-text("Continue without a subscription")'], "skip subscription");
    await page.waitForTimeout(1800);
    await snap("bar");
    await tap(page, [".ob3-cta"], "bar cta");
    await page.waitForTimeout(1500);
    await shot(page, `o${String(++n).padStart(2, "0")}-opening`);
    await page.waitForURL(/\/(calendar|connections|today)/, { timeout: 40_000 }).catch(() => note("STUCK on opening"));
    await settle(page, 2500);
    await shot(page, "f01-first-screen-after-onboarding");
    for (const route of ["today", "tasks", "calendar", "habits", "connections"]) {
      await go(page, "/" + route);
      await scrolled(page, `f02-new-account-${route}`, 2);
    }
  });
}

/* ---------------- app: trial, locks, paywall, billing states --------------- */

async function app() {
  const see = (user, route, name, fn, opts = {}) =>
    step(name, () =>
      withPage(user, opts, async (page, ctx) => {
        await go(page, route);
        if (fn) await fn(page, ctx);
        else await scrolled(page, name);
      })
    );

  for (const route of ["today", "calendar", "tasks", "habits", "goals", "connections"]) {
    await see("empty", "/" + route, `e01-empty-${route}`);
  }
  await see("empty", "/today", "e02-new-task", async (p) => {
    if (PHONE) await tap(p, ["[data-nfb-add]", 'button[aria-label="New task"]'], "new task");
    else await p.keyboard.press("n");
    await p.waitForTimeout(900);
    await shot(p, "e02-new-task");
  });

  for (const u of ["day1", "left3", "left1", "ended", "free", "long"]) {
    await see(u, "/today", `t01-today-${u}`);
  }
  for (const u of ["left3", "left1", "ended", "free", "day1"]) {
    await see(u, "/today", `t02-popup-${u}`, async (p) => {
      await p.waitForTimeout(7000);
      await shot(p, `t02-popup-${u}`);
    }, { popups: true });
  }
  for (const route of ["calendar", "habits", "goals", "connections", "moodboards", "projects", "budget", "agents"]) {
    await see("ended", "/" + route, `l01-ended-${route}`);
  }
  await see("ended", "/today", "l02-plan-my-day", async (p) => {
    if (await tap(p, ['button:has-text("Plan my day")', '[data-agent-plan]'], "Plan my day")) await shot(p, "l02-plan-my-day");
  });
  await see("ended", "/today", "l03-ask", async (p) => {
    if (await tap(p, ['[data-nfb-place="ask"]', '[data-nfb-place="ai"]', "button[data-chat-pill]", "[data-chat-pill] button", 'button[aria-label="Ask Needt"]'], "Ask Needt")) await shot(p, "l03-ask-locked");
  });
  await see("ended", "/habits", "l04-add-habit", async (p) => {
    if (await tap(p, ['button:has-text("New habit")', 'button[aria-label*="habit" i]', 'button:has-text("Add habit")'], "add habit")) await shot(p, "l04-add-habit-over-limit");
  });

  // Paywall entry points and states.
  for (const u of ["day1", "left3", "ended", "free"]) {
    await see(u, "/upgrade", `p01-paywall-${u}`, async (p) => {
      await settle(p, 1500);
      await scrolled(p, `p01-paywall-${u}`, 4);
    });
  }
  const paywall = (name, fn) =>
    see("ended", "/upgrade", name, async (p, ctx) => {
      await settle(p, 1200);
      await fn(p, ctx);
    });
  const tick = (p) => p.locator('.kp-card input[type="checkbox"]').first().check({ force: true }).catch(() => note("NOTFOUND waiver on paywall"));
  const fake = (p, status, json, delay = 0) =>
    p.route("**/api/billing/checkout", async (r) => {
      if (r.request().method() !== "POST") return r.continue();
      if (delay) await new Promise((res) => setTimeout(res, delay));
      await r.fulfill({ status, json }).catch(() => {});
    });
  await paywall("p02-paywall-lifetime", async (p) => {
    await tap(p, ["[data-pw-plan=lifetime]"], "lifetime row");
    await scrolled(p, "p02-paywall-lifetime", 2);
  });
  await paywall("p03-paywall-monthly-ticked", async (p) => {
    await tap(p, ["[data-pw-cycle=monthly]"]);
    await tick(p);
    await shot(p, "p03-paywall-monthly-ticked");
  });
  await paywall("p04-checkout-error", async (p) => {
    await fake(p, 502, { error: "Could not start checkout." });
    await tick(p);
    await tap(p, [".kp-cta"]);
    await scrolled(p, "p04-checkout-error", 2);
  });
  await paywall("p05-checkout-slow", async (p) => {
    await fake(p, 502, { error: "Could not start checkout." }, 8000);
    await tick(p);
    await tap(p, [".kp-cta"]);
    await shot(p, "p05-checkout-slow");
  });
  await paywall("p06-checkout-refused", async (p) => {
    await fake(p, 409, { error: "Pro is already active on this account.", code: "ALREADY_PRO" });
    await tick(p);
    await tap(p, [".kp-cta"]);
    await shot(p, "p06-checkout-refused");
  });
  await paywall("p07-paywall-offline", async (p, ctx) => {
    await ctx.setOffline(true);
    await p.waitForTimeout(800);
    await shot(p, "p07-paywall-offline");
  });
  await paywall("p08-paywall-keyboard", async (p) => {
    for (let i = 1; i <= 6; i++) {
      await p.keyboard.press("Tab");
      await p.waitForTimeout(250);
      if (i % 2 === 0) await shot(p, `p08-paywall-keyboard-tab${i}`);
    }
  });
  await see("free", "/today", "p09-account-menu", async (p) => {
    if (!PHONE && (await tap(p, [".sb-profile"], "account menu"))) await shot(p, "p09-account-menu");
  });

  // Back from checkout.
  await see("free", "/settings?billing=success#billing", "r01-return-success-not-granted", async (p) => {
    await settle(p, 1500);
    await scrolled(p, "r01-return-success-not-granted", 2);
  });
  await see("monthly", "/settings?billing=success#billing", "r02-return-success-granted", async (p) => {
    await settle(p, 1500);
    await shot(p, "r02-return-success-granted");
  });
  await see("free", "/start?billing=success&step=bar", "r03-onboarding-return-success", async (p) => {
    await settle(p, 1500);
    await shot(p, "r03-onboarding-return-success");
  });

  // Settings, plan page, every state.
  for (const u of ["day1", "left3", "ended", "free", "monthly", "yearly", "cancelled", "cancelsched", "lifetime", "pastdue", "failed", "long"]) {
    await see(u, "/settings#plan", `b01-plan-${u}`, async (p) => {
      await settle(p, 1500);
      await scrolled(p, `b01-plan-${u}`, 4);
    });
  }
  for (const u of ["pastdue", "failed", "cancelled", "cancelsched"]) await see(u, "/today", `b02-today-${u}`);
  await see("monthly", "/today", "b05-paid-user-plan-error", async (p) => {
    await p.route("**/api/billing", (r) => r.fulfill({ status: 500, json: { error: "boom" } }));
    await go(p, "/settings#plan");
    await p.waitForTimeout(5000);
    await shot(p, "b05-paid-user-plan-error");
  });
  await see("free", "/today", "p10-slow-session", async (p) => {
    await p.route("**/api/auth/session", () => {});
    await p.goto(HOST + "/today", { waitUntil: "domcontentloaded" }).catch(() => {});
    await p.waitForTimeout(5000);
    await shot(p, "p10-slow-session");
  });
  await see("day1", "/settings#plan", "b03-plan-loading", async (p) => {
    await p.route("**/api/billing", () => {});
    await go(p, "/settings#plan");
    await shot(p, "b03-plan-loading");
  });
  await see("day1", "/today", "b04-plan-error", async (p) => {
    await p.route("**/api/billing", (r) => r.fulfill({ status: 500, json: { error: "boom" } }));
    await go(p, "/settings#plan");
    await p.waitForTimeout(5000);
    await shot(p, "b04-plan-error");
  });
}

try {
  if (group === "checks") await checks();
  else if (group === "signup") {
    await step("onboarding", onboarding);
    await signinStates();
  } else if (group === "app") await app();
  else throw new Error("unknown group " + group);
} finally {
  await browser.close();
  await prisma.$disconnect();
}
