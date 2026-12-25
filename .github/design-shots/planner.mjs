// Shoots the calendar with the invented week (seed-planner.ts).
//   node planner.mjs <variant> <users.json> <out dir>
import fs from "node:fs";
import { chromium, devices } from "@playwright/test";

const [variant, usersFile, out] = process.argv.slice(2);
const HOST = "http://127.0.0.1:3000";
const PHONE = variant.startsWith("phone");
const { planner } = JSON.parse(fs.readFileSync(usersFile, "utf8"));
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const size = PHONE
  ? { ...devices["iPhone 13"], viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 }
  : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };
const ctx = await browser.newContext({ ...size, colorScheme: "light", locale: "en-US", timezoneId: "Europe/Zurich" });
const base = { domain: "127.0.0.1", path: "/", sameSite: "Lax" };
await ctx.addCookies([
  { ...base, name: "needt_consent", value: "declined" },
  { ...base, name: "next-auth.session-token", value: planner.token, httpOnly: true },
]);
await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
await ctx.route("**/api/popups/next**", (r) => r.fulfill({ json: { popup: null } }));
const page = await ctx.newPage();
await page.clock.setFixedTime(new Date("2027-01-12T10:20:00+01:00"));
await page.goto(HOST + "/calendar", { waitUntil: "domcontentloaded", timeout: 90_000 });
await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
await page.waitForTimeout(8000);
// The one-off nudge in the Ask Needt corner is not part of the planner.
await page.addStyleTag({ content: "[data-nudge],[data-island]{visibility:hidden!important}" });
await page.evaluate(() => {
  const hit = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Change in Settings");
  let box = hit;
  while (box && getComputedStyle(box).position !== "fixed" && getComputedStyle(box).position !== "absolute") box = box.parentElement;
  if (box) box.style.visibility = "hidden";
});
await page.screenshot({ path: `${out}/planner--${variant}.png` });
// Names cut by an ellipsis would read as unfinished on a landing page.
const cut = await page.evaluate(() =>
  [...document.querySelectorAll("body *")]
    .filter((e) => !e.children.length && e.textContent.trim() && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).textOverflow === "ellipsis")
    .map((e) => e.textContent.trim()),
);
console.log("CUT", JSON.stringify(cut));
fs.writeFileSync(`${out}/cut.txt`, JSON.stringify(cut));
await browser.close();
