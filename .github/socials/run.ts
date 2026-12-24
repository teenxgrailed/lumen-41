// The nine social scenes: stills and recordings of the real app.
//
//   MODE=stills|video|all SCENES=1,2,3 OFFSET_SEC=... npx tsx .github/socials/run.ts
import type { Locator } from "@playwright/test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import {
  HOST,
  OUT,
  type Recorder,
  type Size,
  type Stage,
  beat,
  click,
  hover,
  open,
  record,
  reveal,
  sleep,
  stage,
  still,
  type,
} from "./kit";
import {
  type Person,
  at,
  createPerson,
  dateOnly,
  day,
  owner,
  prisma,
  seedHabits,
  seedIdeas,
  seedMail,
  seedWeek,
} from "./seed";

const MODE = process.env.MODE ?? "all";
const WANT = (process.env.SCENES ?? "1,2,3,4,5,6,7,8,9").split(",").map(Number);
const stills = MODE !== "video";
const films = MODE !== "stills";

const log = (...parts: unknown[]) => {
  const line = parts
    .map((p) => (typeof p === "string" ? p : JSON.stringify(p)))
    .join(" ");
  console.log(line);
  fs.appendFileSync(path.join(OUT, "run-log.txt"), line + "\n");
};

let current: Stage | null = null;
async function begin(size: Size, person: Person) {
  current = await stage(size, person);
  return current;
}
async function end() {
  if (!current) return;
  if (current.errors.length)
    log("page/API errors:", current.errors.slice(0, 12));
  await current.browser.close();
  current = null;
}

/** Record `play`, holding the last frame until the scene is `seconds` long. */
async function film(
  s: Stage,
  name: string,
  seconds: number,
  play: (rec: Recorder) => Promise<void>
) {
  const rec = await record(s, name);
  const started = performance.now();
  await play(rec);
  const left = seconds * 1000 - (performance.now() - started);
  if (left > 0) await sleep(left);
  await rec.stop();
}

/* ---------- 1: the three objects of "Plan January" ---------- */

async function plan() {
  const p = await createPerson();
  await prisma.calendarFeed.create({
    data: { userId: p.id, name: "Work", type: "LOCAL", enabled: true },
  });
  const s = await begin("desktop", p);
  await open(s, "/calendar");
  const api = async (route: string, data?: unknown) => {
    const r = await s.context.request.post(HOST + route, {
      data: data ?? {},
      headers: { origin: HOST },
    });
    const body = await r.text();
    log("POST", route, r.status(), body.slice(0, 300));
    return body;
  };
  // The landing page task: the app's own scheduler picks its time.
  await prisma.task.create({
    data: {
      ...owner(p),
      assigneeId: p.id,
      title: "Ship the landing page",
      status: "todo",
      estimatedMinutes: 90,
      duration: 90,
      dueDate: dateOnly(day(4)),
      deadline: at(day(4), "18:00"),
      availableFrom: at(day(3), "00:00"),
      isAutoScheduled: true,
      autoScheduled: true,
    },
  });
  await prisma.task.create({
    data: {
      ...owner(p),
      assigneeId: p.id,
      title: "Call mom",
      status: "todo",
      estimatedMinutes: 30,
      duration: 30,
      dueDate: dateOnly(day(6)),
      scheduledStart: at(day(6), "11:00"),
      scheduledEnd: at(day(6), "11:30"),
      isRecurring: true,
      recurrenceRule: "FREQ=WEEKLY;BYDAY=SU",
    },
  });
  const habit = await prisma.habit.create({
    data: {
      ...owner(p),
      title: "Gym",
      icon: "🏋️",
      estimatedMinutes: 60,
      quota: 3,
      targetOccurrencesPerWeek: 3,
      daysOfWeek: [1, 3, 5],
    },
  });
  // The app's own endpoint that puts a habit's week on the calendar.
  await api(`/api/habits/${habit.id}/schedule`);
  log(
    "plan blocks",
    (
      await prisma.task.findMany({
        where: { userId: p.id },
        orderBy: { scheduledStart: "asc" },
        select: { title: true, scheduledStart: true, scheduledEnd: true },
      })
    ).map((t) => `${t.title} ${t.scheduledStart?.toISOString()}`)
  );
  await open(s, "/calendar");
  if (stills) await still(s, "01-p0-plan");
  if (films) {
    await film(s, "01-p0-plan", 12, async () => {
      await beat();
      for (const name of [/Gym/, /Ship the landing page/, /Call mom/]) {
        const block = s.page.getByRole("button", { name }).first();
        await hover(s.page, block, false);
        await beat();
      }
    });
  }
}

/* ---------- 2: the week ---------- */

async function week() {
  const p = await createPerson();
  await seedWeek(p);
  const s = await begin("desktop", p);
  await open(s, "/calendar");
  if (stills) await still(s, "02-b-week");
  if (films) {
    await film(s, "02-b-week", 8, async () => {
      await beat();
      for (const name of [
        /Client call/,
        /Photograph the products/,
        /Pick the courier/,
      ]) {
        await hover(s.page, s.page.getByRole("button", { name }).first());
        await beat();
      }
    });
  }
}

/* ---------- 3: idea cards on the phone ---------- */

async function ideasStage() {
  const p = await createPerson();
  await seedWeek(p);
  await seedIdeas(p);
  const s = await begin("phone", p);
  await open(s, "/today");
  await s.page.locator("[data-idea-card]").first().waitFor({ timeout: 20_000 });
  await sleep(1000);
  return s;
}

async function ideas() {
  let s = await ideasStage();
  if (stills) await still(s, "03-d1-ideas");
  if (!films) return;
  await end();
  s = await ideasStage();
  const { page } = s;
  await film(s, "03-d1-ideas", 20, async () => {
    await beat();
    const card = (title: string) =>
      page.locator("[data-idea-card]").filter({ hasText: title }).first();
    await reveal(card("Read the AI news"));
    await beat();
    await click(page, card("Read the AI news").locator("[data-idea-take]"));
    await page
      .locator("[data-idea-added]")
      .first()
      .waitFor({ timeout: 15_000 });
    await sleep(1600);
    const second = card("Watch a breakdown");
    await second.waitFor({ timeout: 15_000 });
    await reveal(second);
    await beat();
    await click(page, second.locator("[data-idea-skip]"));
    await sleep(1800);
    await click(page, page.locator("[data-nva-open]").first(), false);
    await sleep(900);
    await click(page, page.locator('[data-nva-row="profile"]').first());
    await sleep(900);
    await click(page, page.locator('[data-ps-open="tasks"]').first());
    await sleep(900);
    const toggle = page.getByRole("switch", { name: "Idea cards" });
    await reveal(toggle);
    await beat();
    await click(page, toggle);
    await sleep(1500);
  });
}

/* ---------- 4: habits on a Free account ---------- */

async function habitsStage(plan: "FREE" | "PRO") {
  const p = await createPerson(plan);
  await seedHabits(p);
  const s = await begin("phone", p);
  await open(s, "/habits");
  return { p, s };
}

async function habits() {
  if (stills) {
    // The picture: a Pro account, so no upsell card sits above the habits.
    const { s } = await habitsStage("PRO");
    await s.page
      .locator(".hc-today-body")
      .first()
      .evaluate((el) =>
        el.closest("section")?.scrollIntoView({ block: "start" })
      );
    await sleep(800);
    await still(s, "04-d2-habits");
    await end();
  }
  if (!films) return;
  const { p, s } = await habitsStage("FREE");
  const { page } = s;
  let started = 0;
  await film(s, "04-d2-habits", 20, async () => {
    started = performance.now();
    await beat();
    await click(page, page.getByText("Edit past days").first());
    await sleep(900);
    const gym = page
      .locator("[data-phb-habit]")
      .filter({ hasText: "Gym" })
      .first();
    await reveal(gym);
    await beat();
    await click(page, gym.locator("[data-phb-past-toggle]"));
    await sleep(900);
    await click(page, gym.locator(`[data-phb-day="${day(-1)}"]`));
    await sleep(900);
    await reveal(gym.locator(".phb-habit-cap"));
    await beat();
    await page.evaluate(() => {
      for (const el of document.querySelectorAll("*"))
        if (el.scrollTop > 0) el.scrollTo({ top: 0, behavior: "smooth" });
    });
    await sleep(2200);
    log(
      "habits: limit shown, New tapped after",
      (performance.now() - started) / 1000
    );
    await click(page, page.locator("[data-phb-new]").first(), false);
    await page.locator("[data-pov-paywall]").waitFor({ timeout: 15_000 });
    await sleep(2500);
  });
  log(
    "habits: kept yesterday",
    await prisma.habitCompletion.count({
      where: { habit: { userId: p.id }, date: dateOnly(day(-1)) },
    })
  );
}

/* ---------- 5: mail to task ---------- */

async function mail() {
  const p = await createPerson();
  await seedWeek(p);
  await seedMail(p);
  const s = await begin("phone", p);
  const { page } = s;
  await open(s, "/mail");
  if (stills) await still(s, "05-d3-mail");
  if (!films) return;
  await film(s, "05-d3-mail", 15, async () => {
    await beat();
    await click(page, page.locator('[data-pml-row="mail-lena"] .pk-row-open'));
    await sleep(1600);
    await click(page, page.locator('[data-pml-act="task"]'));
    await sleep(900);
    await click(page, page.locator('[data-pml-act="later"]'));
    await sleep(1600);
    await page.keyboard.press("Escape");
    await sleep(900);
    await click(page, page.locator("[data-nva-open]").first(), false);
    await sleep(900);
    const places = page.locator("[data-ntm-places]");
    if (await places.count()) {
      await click(page, places.first());
      await sleep(800);
      await click(page, page.locator('[data-ntm-place="tasks"]').first());
    } else {
      await click(page, page.locator('[data-nva-row="tasks"]').first());
    }
    await sleep(1200);
    await click(page, page.locator('[data-ptk-tab="inbox"]'));
    await sleep(1800);
  });
  log(
    "mail task",
    await prisma.task.findMany({
      where: { userId: p.id, title: { contains: "Invoice" } },
      select: { title: true, originKind: true },
    })
  );
}

/* ---------- agents ---------- */

interface Agent {
  name: string;
  token: string;
}

async function mcp(agent: Agent, tool: string, args: Record<string, unknown>) {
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
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  log(
    `${agent.name} ${tool} -> ${result?.isError ? "REFUSED" : "ok"} ${text.slice(0, 220)}`
  );
  return {
    refused: Boolean(result?.isError),
    data: data as { item: { id: string } },
  };
}

async function must(agent: Agent, tool: string, args: Record<string, unknown>) {
  const out = await mcp(agent, tool, args);
  if (out.refused) throw new Error(`${tool} refused for ${agent.name}`);
  return out.data;
}

const AGENTS = [
  {
    name: "Claude",
    kind: "claude",
    skills: ["writing"],
    about: "Writes and edits",
  },
  {
    name: "Codex",
    kind: "codex",
    skills: ["writing", "code"],
    about: "Code and copy",
  },
  {
    name: "Grok Bot",
    kind: "grok",
    skills: ["research"],
    about: "Research and routines",
  },
];

async function connectAgents(s: Stage) {
  const out: Record<string, Agent> = {};
  for (const a of AGENTS) {
    const r = await s.context.request.post(HOST + "/api/agent-hub/agents", {
      data: { name: a.name, kind: a.kind },
      headers: { origin: HOST },
    });
    if (!r.ok())
      throw new Error(`agent ${a.name}: ${r.status()} ${await r.text()}`);
    const agent = { name: a.name, token: (await r.json()).token as string };
    await must(agent, "needt_agent_register", {
      name: a.name,
      kind: a.kind,
      capabilities: a.about,
      skills: a.skills,
    });
    out[a.name] = agent;
  }
  return { claude: out.Claude, codex: out.Codex, grok: out["Grok Bot"] };
}

interface Work {
  title: string;
  goal: string;
  doneCriteria: string[];
  context: string;
  risks?: string[];
  assignee: string;
  requiredSkills?: string[];
}

async function create(by: Agent, w: Work) {
  const data = await must(by, "needt_agent_task_create", { risks: [], ...w });
  return data.item.id as string;
}

async function claim(agent: Agent, id: string, message?: string) {
  await must(agent, "needt_agent_task_claim", { id, leaseMinutes: 120 });
  if (message)
    await must(agent, "needt_agent_task_update", {
      id,
      status: "in_progress",
      message,
    });
}

async function complete(agent: Agent, id: string, summary: string, n: number) {
  await must(agent, "needt_agent_task_complete", {
    id,
    outcome: "done",
    criteriaMet: Array(n).fill(true),
    criteriaNote: "All covered.",
    result: { summary },
  });
}

const NOTES_WORK: Work = {
  title: "Draft the launch notes",
  goal: "Write the launch notes for the landing page release.",
  doneCriteria: ["Highlights listed", "Short intro written"],
  context:
    "Audience is existing customers of the studio. Keep it short and plain.",
  assignee: "any",
  requiredSkills: ["writing"],
};

const EMAILS_WORK: Work = {
  title: "Send 3 emails to clients",
  goal: "Send the January update to the three open clients.",
  doneCriteria: ["Three emails drafted", "Three emails sent"],
  context:
    "Use the draft from the Studio project. Sending needs the owner's approval.",
  risks: ["send_message"],
  assignee: "Codex",
};

/** The work already on the board when the camera starts. */
async function background(a: Awaited<ReturnType<typeof connectAgents>>) {
  const review = await create(a.claude, {
    title: "Review the signup page copy",
    goal: "Check the signup page copy before the landing page ships.",
    doneCriteria: ["Headline checked", "Form labels checked"],
    context: "The page goes live on Friday. Keep every label short and clear.",
    assignee: "Codex",
  });
  await claim(a.codex, review, "Checking the form labels");
  const prices = await create(a.claude, {
    title: "Collect competitor prices",
    goal: "Collect the prices of five similar shops for the product page.",
    doneCriteria: ["Five shops listed", "Prices in CHF"],
    context: "Only public prices, shipping included, compared in Swiss francs.",
    assignee: "Grok Bot",
  });
  await claim(a.grok, prices);
  await complete(a.grok, prices, "Five shops compared, prices in CHF.", 2);
  await create(a.claude, {
    title: "Resize the lookbook photos",
    goal: "Export the lookbook photos in the three sizes the shop needs.",
    doneCriteria: ["Three sizes exported"],
    context: "Originals are in the Studio project folder. Keep the file names.",
    assignee: "Grok Bot",
  });
  await must(a.grok, "needt_memory_write", {
    text: "Prices are compared in CHF, shipping included.",
    tags: ["facts"],
  });
}

async function agentStage() {
  const p = await createPerson();
  await seedWeek(p);
  const s = await begin("desktop", p);
  await open(s, "/agents?tab=tasks");
  const a = await connectAgents(s);
  return { p, s, a };
}

const row = (s: Stage, title: string): Locator =>
  s.page.locator("[data-ag-item]").filter({ hasText: title }).first();

const tab = (s: Stage, name: string) =>
  s.page.locator(`[data-ag-tab="${name}"]`).first();

/** Wait, off camera, for the board's 15 s refresh to show an agent's change. */
async function seen(rec: Recorder, target: Locator) {
  await rec.cut(async () => {
    await target.first().waitFor({ timeout: 40_000 });
    await sleep(500);
  });
}

async function board() {
  // The picture: a board in the middle of the work.
  if (stills) {
    const { s, a } = await agentStage();
    await background(a);
    const notes = await create(a.codex, NOTES_WORK);
    await claim(a.claude, notes, "Drafting the highlights");
    const emails = await create(a.codex, EMAILS_WORK);
    await claim(a.codex, emails);
    await must(a.codex, "needt_agent_task_escalate", {
      id: emails,
      question: "Send the 3 emails now?",
      options: ["Send", "Hold"],
      risk: "send_message",
    });
    await open(s, "/agents?tab=tasks");
    await still(s, "06-c1-board");
    await open(s, "/agents?tab=map&seed=1");
    await sleep(5000);
    await still(s, "06-c1-board-map");
    await end();
  }
  if (!films) return;
  const { s, a } = await agentStage();
  const { page } = s;
  await background(a);
  const notes = await create(a.codex, NOTES_WORK);
  await open(s, "/agents?tab=tasks");
  await film(s, "06-c1-board", 25, async (rec) => {
    await beat();
    await hover(page, row(s, NOTES_WORK.title));
    await beat();
    await claim(a.claude, notes, "Drafting the highlights");
    await seen(
      rec,
      page
        .locator("[data-ag-progress] [data-ag-item]")
        .filter({ hasText: NOTES_WORK.title })
    );
    await sleep(1800);
    // Real attempt, really refused; the board shows no trace of it.
    const refused = await mcp(a.codex, "needt_agent_task_claim", { id: notes });
    if (!refused.refused) throw new Error("the second claim was not refused");
    await click(page, row(s, NOTES_WORK.title).locator("button.ag-trow"));
    await sleep(2500);
    await must(a.claude, "needt_memory_write", {
      text: "Launch notes live in the Studio project.",
      tags: ["launch"],
      itemId: notes,
    });
    await complete(
      a.claude,
      notes,
      "Launch notes drafted: intro and four highlights.",
      2
    );
    await seen(
      rec,
      page
        .locator("[data-ag-rest] [data-ag-item]")
        .filter({ hasText: NOTES_WORK.title })
    );
    const open_ = row(s, NOTES_WORK.title).locator(
      'button.ag-trow[aria-expanded="false"]'
    );
    if (await open_.count()) await click(page, open_);
    await reveal(row(s, NOTES_WORK.title));
    await sleep(3000);
    await click(page, tab(s, "activity"), false);
    await sleep(3500);
    await click(page, tab(s, "memory"), false);
    await sleep(900);
    const note = page.locator("[data-ag-note]").first();
    await reveal(note);
    await sleep(2000);
  });
}

async function recurring() {
  const { p, s, a } = await agentStage();
  const { page } = s;
  await background(a);
  await open(s, "/agents?tab=tasks");
  const title = "Daily standup summary";
  await film(s, "07-c2-recurring", 25, async (rec) => {
    await beat();
    // No screen creates a repeat: the agent does it through the API.
    const made = await must(a.grok, "needt_agent_task_create", {
      title,
      goal: "Summarise yesterday's work and today's plan in five lines.",
      doneCriteria: ["Summary posted"],
      context:
        "Runs on weekday mornings. Read the board and the calendar first.",
      risks: [],
      assignee: "Grok Bot",
      recurrence: {
        rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9",
        timezone: "Europe/Zurich",
      },
    });
    await seen(rec, row(s, title));
    await beat();
    await click(page, row(s, title).locator("button.ag-trow"));
    await sleep(2800);
    await claim(a.grok, made.item.id, "Reading the board");
    await seen(
      rec,
      page
        .locator("[data-ag-progress] [data-ag-item]")
        .filter({ hasText: title })
    );
    await reveal(row(s, title));
    await sleep(1800);
    await complete(
      a.grok,
      made.item.id,
      "3 done yesterday, 2 in progress, 1 waiting on you.",
      1
    );
    await seen(
      rec,
      page.locator("[data-ag-rest] [data-ag-item]").filter({ hasText: title })
    );
    await reveal(row(s, title));
    await sleep(1800);
    // Second morning, accelerated: the repeat is made due and the worker's own
    // spawner runs once.
    await rec.cut(async () => {
      const { spawnDueRecurrences } = await import(
        "../../src/services/agent-hub/recurrences"
      );
      await prisma.hubRecurrence.updateMany({
        where: { userId: p.id },
        data: { nextRunAt: new Date(Date.now() - 60_000) },
      });
      log("spawned", await spawnDueRecurrences());
    });
    const open2 = page
      .locator(
        "[data-ag-rest] [data-ag-item], [data-ag-progress] [data-ag-item]"
      )
      .filter({ hasText: title });
    await rec.cut(async () => {
      await page.waitForFunction(
        (t) =>
          [...document.querySelectorAll("[data-ag-item]")].filter((e) =>
            e.textContent?.includes(t)
          ).length >= 2,
        title,
        { timeout: 40_000 }
      );
    });
    await reveal(open2.first());
    await beat();
    const second = await prisma.hubItem.findFirstOrThrow({
      where: { userId: p.id, title, status: "open" },
    });
    await claim(a.grok, second.id, "Reading the board");
    await seen(
      rec,
      page
        .locator("[data-ag-progress] [data-ag-item]")
        .filter({ hasText: title })
    );
    await sleep(1500);
    await complete(a.grok, second.id, "2 done yesterday, 3 planned today.", 1);
    await rec.cut(async () => {
      await page.waitForFunction(
        (t) =>
          ![
            ...document.querySelectorAll("[data-ag-progress] [data-ag-item]"),
          ].some((e) => e.textContent?.includes(t)),
        title,
        { timeout: 40_000 }
      );
    });
    await reveal(row(s, title));
    await sleep(2000);
  });
}

async function approval() {
  const { s, a } = await agentStage();
  const { page } = s;
  await background(a);
  const emails = await create(a.codex, EMAILS_WORK);
  await claim(a.codex, emails);
  const early = await mcp(a.codex, "needt_agent_task_complete", {
    id: emails,
    outcome: "done",
    criteriaMet: [true, true],
    criteriaNote: "All covered.",
    result: { summary: "Sent." },
  });
  if (!early.refused)
    throw new Error("completing before approval was accepted");
  await must(a.codex, "needt_agent_task_escalate", {
    id: emails,
    question: "Send the 3 emails now?",
    options: ["Send", "Hold"],
    risk: "send_message",
  });
  await open(s, "/agents?tab=tasks");
  if (stills) await still(s, "08-c3-approval-waiting");
  await open(s, "/agents?tab=chat");
  if (stills) await still(s, "08-c3-approval");
  if (!films) return;
  await open(s, "/agents?tab=tasks");
  await film(s, "08-c3-approval", 30, async (rec) => {
    await beat();
    await hover(page, row(s, EMAILS_WORK.title));
    await sleep(1500);
    await click(page, tab(s, "chat"), false);
    await sleep(1200);
    const bar = page.locator("[data-ag-pending-bar] button").first();
    if (await bar.count()) {
      await click(page, bar, false);
      await sleep(900);
    }
    const card = page.locator(`[data-ag-ask="${emails}"]`).first();
    await reveal(card);
    await sleep(1500);
    await click(page, card.getByRole("button", { name: "Answer" }));
    await beat();
    await click(page, card.locator("[data-ag-approve]"));
    await sleep(2500);
    await rec.cut(async () => {
      await sleep(4500);
    });
    await click(page, page.locator("[data-ag-chat-input]").first(), false);
    await type(page, "Go ahead");
    await beat();
    await click(page, page.locator("[data-ag-chat-send]").first(), false);
    await sleep(2000);
    await click(page, tab(s, "tasks"), false);
    await claim(a.codex, emails, "Sending the 3 emails");
    await seen(
      rec,
      page
        .locator("[data-ag-progress] [data-ag-item]")
        .filter({ hasText: EMAILS_WORK.title })
    );
    await reveal(row(s, EMAILS_WORK.title));
    await sleep(2500);
    await complete(
      a.codex,
      emails,
      "Three emails sent to the open clients.",
      2
    );
    await seen(
      rec,
      page
        .locator("[data-ag-rest] [data-ag-item]")
        .filter({ hasText: EMAILS_WORK.title })
    );
    await click(page, row(s, EMAILS_WORK.title).locator("button.ag-trow"));
    await sleep(2500);
  });
}

/* ---------- 9: delete and undo ---------- */

async function remove() {
  const p = await createPerson();
  await seedWeek(p);
  const pack = `pack-${p.id}`;
  const s = await begin("desktop", p);
  const { page } = s;
  await open(s, "/tasks");
  const today = page.getByRole("tab", { name: /Today/ }).first();
  if (await today.count()) await today.click();
  await sleep(1200);
  if (stills) await still(s, "09-e-delete");
  if (!films) return;
  await film(s, "09-e-delete", 15, async () => {
    await beat();
    await click(page, page.locator(`[data-task="${pack}"]`).first());
    await sleep(900);
    const dialog = page.getByRole("dialog", { name: "Pack the orders" });
    await click(
      page,
      dialog.getByRole("button", { name: "More" }).first(),
      false
    );
    await sleep(500);
    await click(page, page.getByRole("menuitem", { name: "Delete" }), false);
    await sleep(1000);
    await click(page, page.locator('[data-sb-place="more"]').first(), false);
    await sleep(500);
    await click(page, page.getByRole("menuitem", { name: /^Trash/ }), false);
    await page.locator(`.pl-trash-row[data-ctx-id="${pack}"]`).waitFor();
    await sleep(1100);
    await click(
      page,
      page.getByRole("button", { name: "Undo" }).first(),
      false
    );
    await sleep(1500);
    await click(page, page.locator('[data-sb-place="tasks"]').first(), false);
    await sleep(900);
    await hover(page, page.locator(`[data-task="${pack}"]`).first());
    await sleep(1500);
  });
  log(
    "after undo, trashedAt:",
    await prisma.task.findUnique({
      where: { id: pack },
      select: { trashedAt: true },
    })
  );
}

const SCENES = [
  plan,
  week,
  ideas,
  habits,
  mail,
  board,
  recurring,
  approval,
  remove,
];

async function main() {
  fs.mkdirSync(path.join(OUT, "check"), { recursive: true });
  fs.mkdirSync(path.join(OUT, "debug"), { recursive: true });
  log("clock", new Date().toISOString(), "offset", process.env.OFFSET_SEC);
  execFileSync("ffmpeg", ["-version"], {
    env: { ...process.env, LD_PRELOAD: "" },
  });
  let failed = 0;
  for (const n of WANT) {
    log(`--- scene ${n}`);
    try {
      await SCENES[n - 1]();
    } catch (e) {
      failed++;
      log(`FAIL scene ${n}:`, (e as Error).message.slice(0, 1500));
      if (current) {
        const base = path.join(OUT, "debug", `scene-${n}`);
        await current.page.screenshot({ path: `${base}.png` }).catch(() => {});
        const tree = await current.page
          .locator("body")
          .ariaSnapshot({ timeout: 5000 })
          .catch(() => "");
        fs.writeFileSync(`${base}.txt`, tree);
      }
    } finally {
      await end().catch(() => {});
    }
  }
  await prisma.$disconnect();
  log(`done, ${failed} scene(s) failed`);
  process.exit(failed ? 1 : 0);
}

main();
