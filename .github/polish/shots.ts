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
const DESK: Size = { phone: false, width: 1440, height: 900 };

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
/* ---------- the strip under the reader's bar ---------- */

const LONG = Array.from(
  { length: 14 },
  (_, i) =>
    `<p>${i + 1}. Could you confirm the amount so I can close the month? The hang tags, the boxes and the courier are on the same invoice.</p>`
).join("");

async function barFacts(page: Page, key: string) {
  fact(
    key,
    await page.locator(".pml-sheet .pk-sheet-foot").evaluate((el) => {
      const r = el.getBoundingClientRect();
      const after = getComputedStyle(el, "::after");
      return {
        barBottom: Math.round(r.bottom),
        below: after.content === "none" ? 0 : parseFloat(after.height),
        screen: window.innerHeight,
        pinned: el.classList.contains("is-pinned"),
      };
    })
  );
}

async function strip(theme: Theme) {
  const p = await person();
  const s = await stage(PHONE, p, theme);
  const { page } = s;
  const reader = async (name: string) => {
    await open(page, "/mail");
    await mailRow(page, p).click();
    await sleep(1800);
    await barFacts(page, name);
    await shot(page, name);
  };
  await reader(`reader-${theme}`);
  // Text long enough to scroll under the bar.
  await prisma.mailMessage.update({
    where: { id: `mail-lena-${p.id}` },
    data: { bodyHtml: LONG },
  });
  await reader(`reader-long-${theme}`);
  // The installed app's home indicator.
  const cdp = await s.context.newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", {
    insets: { bottom: 34, bottomMax: 34 },
  });
  await reader(`reader-home-${theme}`);
  await s.browser.close();
}

/* ---------- agents ---------- */

interface Agent {
  name: string;
  token: string;
}

async function must(agent: Agent, tool: string, args: Record<string, unknown>) {
  const r = await fetch(HOST + "/api/mcp", {
    method: "POST",
    headers: {
      authorization: `Bearer ${agent.token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: tool, arguments: args },
    }),
  });
  const raw = await r.text();
  const line = raw.startsWith("{")
    ? raw
    : (raw.split("\n").find((l) => l.startsWith("data:")) ?? "").slice(5);
  const result = JSON.parse(line || "{}").result;
  const text: string = result?.content?.[0]?.text ?? raw;
  if (!result || result.isError)
    throw new Error(`${tool} refused: ${text.slice(0, 300)}`);
  return JSON.parse(text) as { item: { id: string } };
}

const TITLE = "Draft the launch notes";
const LIVE = "Review the signup page copy";

async function agents() {
  const p = await createPerson();
  await seedWeek(p);
  const s = await stage(DESK, p, "dark");
  await open(s.page, "/agents?tab=tasks");
  const r = await s.context.request.post(HOST + "/api/agent-hub/agents", {
    data: { name: "Claude", kind: "claude" },
    headers: { origin: HOST },
  });
  if (!r.ok()) throw new Error(`agent: ${r.status()} ${await r.text()}`);
  const claude = { name: "Claude", token: (await r.json()).token as string };
  await must(claude, "needt_agent_register", {
    name: "Claude",
    kind: "claude",
    capabilities: "Writes and edits",
    skills: ["writing"],
  });
  const made = await must(claude, "needt_agent_task_create", {
    title: TITLE,
    goal: "Write the launch notes for the landing page release.",
    doneCriteria: ["Highlights listed", "Short intro written"],
    context:
      "Audience is existing customers of the studio. Keep it short and plain.",
    risks: [],
    assignee: "any",
    requiredSkills: ["writing"],
  });
  const id = made.item.id;
  await must(claude, "needt_agent_task_claim", { id, leaseMinutes: 120 });
  await must(claude, "needt_agent_task_update", {
    id,
    status: "in_progress",
    message: "Drafting the highlights",
  });
  await must(claude, "needt_agent_task_complete", {
    id,
    outcome: "done",
    criteriaMet: [true, true],
    criteriaNote: "All covered.",
    result: { summary: "Launch notes drafted: intro and four highlights" },
  });
  // A live item: it must still say who holds it and until when.
  const live = await must(claude, "needt_agent_task_create", {
    title: LIVE,
    goal: "Check the signup page copy before the landing page ships.",
    doneCriteria: ["Headline checked"],
    context: "The page goes live on Friday. Keep every label short and clear.",
    risks: [],
    assignee: "Claude",
  });
  await must(claude, "needt_agent_task_claim", {
    id: live.item.id,
    leaseMinutes: 120,
  });
  await s.browser.close();

  const v = await stage(DESK, p, "dark");
  await open(v.page, "/agents?tab=tasks");
  for (const [title, name] of [
    [LIVE, "row-live"],
    [TITLE, "row-done"],
  ]) {
    const row = v.page
      .locator("[data-ag-item]")
      .filter({ hasText: title })
      .first();
    await row.scrollIntoViewIfNeeded();
    await row.screenshot({ path: path.join(OUT, `${name}.png`) });
    fact(name, await row.locator(".ag-tt-sub").innerText());
  }
  await v.browser.close();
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
    ["strip-dark", () => strip("dark")],
    ["strip-light", () => strip("light")],
    ["agents", agents],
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
