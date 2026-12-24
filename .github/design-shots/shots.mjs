// Throwaway: the states of "Switch to yearly", with /api/billing answers faked.
// Nothing here reaches Creem.
import fs from "node:fs";
import path from "node:path";

import { chromium, devices } from "@playwright/test";

const [cookieFile, out, , scheme = "light"] = process.argv.slice(2);
const HOST = "http://127.0.0.1:3000";
const [cookieName, ...rest] = fs.readFileSync(cookieFile, "utf8").trim().split("=");
const cookie = { name: cookieName, value: rest.join("="), domain: "127.0.0.1", path: "/", httpOnly: true, sameSite: "Lax" };
const end = new Date(Date.now() + 20 * 86_400_000).toISOString();
const nextYear = new Date(Date.now() + 365 * 86_400_000).toISOString();

const monthly = {
  configured: true, checkoutEnabled: true, plan: "PRO", isTrial: false, trialEndsAt: null,
  status: "ACTIVE", interval: "month", currentPeriodEnd: end, cancelAtPeriodEnd: false,
  canManageBilling: true, source: "creem", manageUrl: null, alsoBilledBy: null,
  discountApplied: false, trialEligible: false, yearlySwitch: "offer",
};
const yearly = { ...monthly, interval: "year", currentPeriodEnd: nextYear, yearlySwitch: null };
const states = [
  { name: "1-offer", billing: monthly },
  { name: "2-confirm", billing: monthly, clicks: 1 },
  { name: "3-in-progress", billing: monthly, clicks: 2, portal: "hang" },
  { name: "4-error", billing: monthly, clicks: 2, portal: "fail" },
  { name: "5-waiting", billing: monthly, marker: true },
  { name: "6-success", billing: yearly, marker: true },
  { name: "7-already-yearly", billing: yearly },
  { name: "8-cancelled-still-active", billing: { ...monthly, cancelAtPeriodEnd: true, yearlySwitch: "cancelled" } },
  { name: "9-past-due", billing: { ...monthly, status: "PAST_DUE", yearlySwitch: "past_due" } },
  { name: "10-confirm-discounted", billing: { ...monthly, discountApplied: true }, clicks: 1 },
];

const sizes = [
  { tag: "desktop", options: { viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 } },
  { tag: "phone", options: { ...devices["iPhone 13"], viewport: { width: 390, height: 844 } } },
];

fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
let failed = 0;
try {
  for (const size of sizes) {
    for (const s of states) {
      const ctx = await browser.newContext({ ...size.options, colorScheme: scheme, locale: "en-US", timezoneId: "Europe/Zurich", serviceWorkers: "block" });
      await ctx.addCookies([cookie, { name: "needt_consent", value: "declined", domain: "127.0.0.1", path: "/", sameSite: "Lax" }]);
      await ctx.route("**/api/billing", async (route) => {
        const res = await route.fetch();
        const body = await res.json();
        await route.fulfill({ response: res, json: { ...body, ...s.billing } });
      });
      await ctx.route("**/api/billing/portal", async (route) => {
        if (s.portal === "hang") return;
        await route.fulfill({ status: 502, json: { error: "Could not open billing management." } });
      });
      if (s.marker) {
        await ctx.addInitScript(() => window.sessionStorage.setItem("needt:yearly-switch", String(Date.now())));
      }
      const page = await ctx.newPage();
      const file = path.join(out, `${s.name}-${size.tag}-${scheme}.png`);
      try {
        await page.goto(HOST + "/settings#billing", { waitUntil: "domcontentloaded", timeout: 60_000 });
        await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
        const card = page.locator("[data-settings-plan-card], [data-ps-plan-card]").first();
        await card.waitFor({ state: "visible", timeout: 30_000 });
        if (s.clicks) await page.getByRole("button", { name: /Switch to yearly/ }).first().click();
        if (s.clicks > 1) await page.getByRole("button", { name: /Continue to Creem/ }).click();
        await page.waitForTimeout(1500);
        const target = page.locator("[data-yearly-switch]").first();
        if (await target.count()) await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
        else await card.scrollIntoViewIfNeeded();
        await page.waitForTimeout(500);
        console.log("shot", file, (await target.count()) ? await target.getAttribute("data-yearly-switch") : "no switch", page.url().replace(HOST, ""));
      } catch (e) {
        failed++;
        console.log("FAIL", s.name, size.tag, e.message.split("\n")[0]);
      }
      await page.screenshot({ path: file }).catch(() => {});
      await ctx.close();
    }
  }
} finally {
  await browser.close();
}
if (failed) { console.log(`${failed} state(s) failed`); process.exit(1); }
