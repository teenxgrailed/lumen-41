// Stills of the screens this polish touches, taken the same way on the old and
// the new commit: same invented data, same story clock, same sizes.
//
//   OFFSET_SEC=... OUT_DIR=... npx tsx .github/polish/shots.ts
import { encode } from "next-auth/jwt";

import { type Page, chromium, devices } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

import {
  type Person,
  ZONE,
  createPerson,
  prisma,
  seedMail,
  seedWeek,
} from "./seed";

const HOST = "http://127.0.0.1:3000";
const OUT = process.env.OUT_DIR ?? "polish-out";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const facts: Record<string, unknown> = {};
function fact(key: string, value: unknown) {
  facts[key] = value;
  console.log("fact", key, JSON.stringify(value));
}

// The browser is not under libfaketime: its Date is shifted by the same offset.
function clockScript(offsetMs: number) {
  return `(() => {
    const Real = Date; const off = ${offsetMs};
    class Shifted extends Real {
      constructor(...a) { if (a.length === 0) super(Real.now() + off); else super(...a); }
      static now() { return Real.now() + off; }
    }
    globalThis.Date = Shifted;
  })();`;
}

type Theme = "dark" | "light";
interface Size {
  phone: boolean;
  width: number;
  height: number;
}
const PHONE: Size = { phone: true, width: 390, height: 844 };

async function stage(size: Size, person: Person, theme: Theme) {
  await prisma.userSettings.update({
    where: { userId: person.id },
    data: { theme },
  });
  const env = { ...process.env } as Record<string, string>;
  delete env.LD_PRELOAD;
  delete env.FAKETIME;
  const browser = await chromium.launch({ env });
  const context = await browser.newContext({
    ...(size.phone ? devices["iPhone 13"] : {}),
    viewport: { width: size.width, height: size.height },
    deviceScaleFactor: 2,
    colorScheme: theme,
    locale: "en-US",
    timezoneId: ZONE,
  });
  const offset = Number(process.env.OFFSET_SEC ?? 0) * 1000;
  await context.addInitScript({ content: clockScript(offset) });
  await context.addInitScript(() => {
    sessionStorage.setItem("needt-ai-companion-intro-seen", "1");
    sessionStorage.setItem("needt:popup-shown", "1");
    localStorage.setItem("needt:agents-onboarded", "1");
  });
  const token = await encode({
    secret: process.env.NEXTAUTH_SECRET!,
    maxAge: 90 * 24 * 60 * 60,
    token: { sub: person.id, email: person.email, role: "user" },
  });
  const cookie = { domain: "127.0.0.1", path: "/", sameSite: "Lax" as const };
  await context.addCookies([
    {
      ...cookie,
      name: "next-auth.session-token",
      value: token,
      httpOnly: true,
    },
    { ...cookie, name: "needt_consent", value: "declined" },
    ...(size.phone ? [{ ...cookie, name: "needt-ui", value: "phone" }] : []),
  ]);
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
  return { browser, context, page };
}

async function open(page: Page, route: string) {
  await page.goto(HOST + route, { waitUntil: "domcontentloaded" });
  if (page.url().includes("/auth/")) throw new Error("signed out: " + route);
  await page
    .waitForLoadState("networkidle", { timeout: 20_000 })
    .catch(() => console.log("WARN networkidle", route));
  await page
    .waitForFunction(
      () =>
        !document.querySelector(
          '[data-skeleton],[aria-busy="true"],.animate-pulse'
        ),
      null,
      { timeout: 15_000 }
    )
    .catch(() => console.log("WARN still loading", route));
  await sleep(1500);
}

async function shot(page: Page, name: string) {
  await sleep(700);
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  console.log("still", name);
}

async function person() {
  const p = await createPerson();
  await seedWeek(p);
  await seedMail(p);
  return p;
}

const mailRow = (page: Page, p: Person) =>
  page.locator(`[data-pml-row="mail-lena-${p.id}"] .pk-row-open`);
/* ---------- the reader's bar on a 320 px phone ---------- */

const LONG = Array.from(
  { length: 14 },
  (_, i) =>
    `<p>${i + 1}. Could you confirm the amount so I can close the month? The hang tags and the boxes are on the same invoice.</p>`
).join("");

const words = (page: Page) =>
  page.locator(".pml-sheet .pk-sheet-foot .pk-btn-cut").evaluateAll((els) =>
    els.map((el) => ({
      text: el.textContent,
      width: el.clientWidth,
      needs: el.scrollWidth,
    }))
  );

/** What a tap at this point would land on. */
const hit = (page: Page, x: number, y: number) =>
  page.evaluate(
    ([px, py]) => {
      const el = document.elementFromPoint(px, py);
      return el ? `${el.tagName.toLowerCase()}.${el.className}` : null;
    },
    [x, y]
  );

async function narrow(width: number, height: number, theme: Theme) {
  const p = await person();
  const s = await stage({ phone: true, width, height }, p, theme);
  const { page } = s;
  const reader = async () => {
    await open(page, "/mail");
    await mailRow(page, p).click();
    await sleep(1800);
  };
  const tag = `${width}-${theme}`;
  await reader();
  fact(`words-${tag}`, await words(page));
  await shot(page, `bar-${tag}`);
  await page.locator('[data-pml-act="task"]').click();
  await sleep(1000);
  await page.locator('[data-pml-act="today"]').click();
  await sleep(6500);
  if (!(await page.locator('[data-pml-act="task"]').count())) await reader();
  fact(`words-made-${tag}`, await words(page));
  await shot(page, `bar-made-${tag}`);
  await s.browser.close();
}

/** Not for the board: what taps reach, and the card's edge during a drag. */
async function edges() {
  const p = await person();
  const s = await stage(PHONE, p, "light");
  const { page } = s;
  await prisma.mailMessage.update({
    where: { id: `mail-lena-${p.id}` },
    data: { bodyHtml: LONG },
  });
  await open(page, "/mail");
  await mailRow(page, p).click();
  await sleep(1800);
  fact("tap-in-strip", await hit(page, 195, 839));
  const style = await page.addStyleTag({
    content:
      ".needt-v3 .pk-sheet-foot.is-pinned::after{pointer-events:none!important}",
  });
  fact("tap-in-strip-if-let-through", await hit(page, 195, 839));
  await style.evaluate((el) => (el as Element).remove());
  // Up to the higher stop, then a few px down and hold.
  const head = (await page.locator(".pml-head").boundingBox())!;
  const x = head.x + head.width / 2;
  await page.mouse.move(x, head.y + head.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, 60, { steps: 20 });
  await page.mouse.up();
  await sleep(1500);
  const top = (await page.locator(".pml-head").boundingBox())!;
  const from = top.y + top.height / 2;
  await page.mouse.move(x, from);
  await page.mouse.down();
  await page.mouse.move(x, from + 14, { steps: 14 });
  await sleep(500);
  const card = (await page.locator(".pml-sheet").boundingBox())!;
  const bar = (await page.locator(".pml-sheet .pk-sheet-foot").boundingBox())!;
  fact("drag", {
    cardBottom: Math.round(card.y + card.height),
    barBottom: Math.round(bar.y + bar.height),
    pinned: await page
      .locator(".pml-sheet .pk-sheet-foot")
      .evaluate((el) => el.classList.contains("is-pinned")),
    underCard: await hit(page, 195, card.y + card.height + 2),
  });
  await shot(page, "drag-near-top");
  await page.mouse.up();
  await s.browser.close();
}

/** Agent-hub rows take their stamps from a clock libfaketime does not reach. */
async function storyStamps() {
  const offset = Math.round(Number(process.env.OFFSET_SEC ?? 0));
  if (!offset) return;
  await prisma.$executeRawUnsafe(`
    CREATE OR REPLACE FUNCTION polish_story_time() RETURNS trigger AS $$
    DECLARE
      k text; v timestamp; j jsonb := to_jsonb(NEW); patch jsonb := '{}';
      real_now timestamp := clock_timestamp() AT TIME ZONE 'utc';
    BEGIN
      FOREACH k IN ARRAY ARRAY['createdAt','updatedAt','closedAt','at'] LOOP
        IF j->>k IS NOT NULL THEN
          v := (j->>k)::timestamp;
          IF abs(extract(epoch FROM v - real_now)) < 7200 THEN
            patch := patch || jsonb_build_object(k, v + make_interval(secs => ${offset}));
          END IF;
        END IF;
      END LOOP;
      NEW := jsonb_populate_record(NEW, patch);
      RETURN NEW;
    END $$ LANGUAGE plpgsql`);
  for (const table of ["Task", "HubAgent", "HubItem", "HubItemEvent"])
    await prisma.$executeRawUnsafe(
      `CREATE OR REPLACE TRIGGER polish_story_time BEFORE INSERT OR UPDATE ON "${table}" FOR EACH ROW EXECUTE FUNCTION polish_story_time()`
    );
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  await storyStamps();
  let failed = 0;
  const scenes: [string, () => Promise<void>][] = [
    ["320-dark", () => narrow(320, 693, "dark")],
    ["320-light", () => narrow(320, 693, "light")],
    ["edges", edges],
  ];
  for (const [name, scene] of scenes) {
    console.log("--- scene", name);
    try {
      await scene();
    } catch (e) {
      failed++;
      console.log("FAIL", name, (e as Error).message.slice(0, 1500));
    }
  }
  fs.writeFileSync(
    path.join(OUT, "facts.json"),
    JSON.stringify(facts, null, 2)
  );
  await prisma.$disconnect();
  console.log(`done, ${failed} scene(s) failed`);
  process.exit(failed ? 1 : 0);
}

main();
