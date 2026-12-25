// THROWAWAY (branch shots/admin-test-alert): Admin > Operations before the click and
// after success, desktop and phone, light and dark. The success answer is faked in
// the browser; the server here has no Resend key, so it cannot send anything.
//   node alert-shots.mjs <cookie.txt> <outDir>
import fs from "node:fs";
import path from "node:path";

import { chromium, devices } from "@playwright/test";

const [cookieFile, out] = process.argv.slice(2);
const HOST = "http://127.0.0.1:3000";
const URL_PATH = "/api/admin/operations/test-alert";
const [cookieName, ...rest] = fs.readFileSync(cookieFile, "utf8").trim().split("=");
const cookie = { name: cookieName, value: rest.join("="), domain: "127.0.0.1", path: "/", httpOnly: true, sameSite: "Lax" };
const sizes = [
  { tag: "desktop", options: { viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 } },
  { tag: "phone", options: { ...devices["iPhone 13"], viewport: { width: 390, height: 844 } } },
];

fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
try {
  for (const scheme of ["light", "dark"]) {
    for (const size of sizes) {
      const ctx = await browser.newContext({ ...size.options, colorScheme: scheme, locale: "en-US", timezoneId: "Europe/Zurich" });
      await ctx.addCookies([cookie, { name: "needt_consent", value: "declined", domain: "127.0.0.1", path: "/", sameSite: "Lax" }]);
      const set = await ctx.request.patch(HOST + "/api/user-settings", { data: { theme: scheme } });
      console.log("theme", scheme, set.status());
      const page = await ctx.newPage();
      const shot = async (name) => {
        await page.waitForTimeout(1200);
        await page.screenshot({ path: path.join(out, `${name}-${scheme}-${size.tag}.png`) });
      };
      const open = async () => {
        await page.goto(HOST + "/admin/operations", { waitUntil: "domcontentloaded", timeout: 60_000 });
        await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => console.log("WARN networkidle"));
        await page.getByText("Goes to hello@needt.app").waitFor({ timeout: 30_000 });
        await page.getByText("Memory", { exact: true }).waitFor({ timeout: 30_000 });
        console.log("open", scheme, size.tag, page.url().replace(HOST, ""));
      };
      const button = page.getByRole("button", { name: "Send a test alert" });
      await open();
      await button.scrollIntoViewIfNeeded();
      await shot("before");

      // The real route first: no RESEND_API_KEY here, so it must refuse.
      const real = page.waitForResponse((r) => r.url().endsWith(URL_PATH) && r.request().method() === "POST");
      await button.click();
      const answer = await real;
      console.log("real POST", answer.status(), await answer.text());
      await page.getByRole("status").filter({ hasText: "Resend is not configured" }).waitFor({ timeout: 15_000 });
      await shot("refused");

      await page.route("**" + URL_PATH, (route) =>
        route.request().method() === "POST"
          ? route.fulfill({ json: { sent: true, to: "hello@needt.app", messageId: "4f9c1a2e-7b3d-4c18-9e55-2a6d0b8f1c34" } })
          : route.continue()
      );
      await open();
      await button.click();
      await page.getByRole("status").filter({ hasText: "Handed to Resend" }).waitFor({ timeout: 15_000 });
      await button.scrollIntoViewIfNeeded();
      await shot("after");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      console.log("sideways overflow px", scheme, size.tag, overflow);
      await ctx.close();
    }
  }
} finally {
  await browser.close();
}
