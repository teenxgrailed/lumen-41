import { parseTasksForUser } from "@/services/ai/parse-tasks";
import { createDayPlanDb } from "@/services/day-plan/__tests__/fake-db";
import {
  NOW,
  OTHER,
  TODAY,
  USER,
  dayDate,
  seedPlan,
  seedTask,
} from "@/services/day-plan/__tests__/helpers";
import { randomInt } from "crypto";

import { recordActivation } from "@/lib/activation-events";
import { logger } from "@/lib/logger";

import { buildTouchMessage, handleIncoming } from "../core";
import { createLinkCode, findActiveLink } from "../links";
import { SECRET_HEADER, createTelegramAdapter } from "../telegram/adapter";
import { type FetchLike, createTelegramClient } from "../telegram/client";
import { processWebhook } from "../webhook";

const mockState = { db: createDayPlanDb() };

jest.mock("crypto", () => {
  const actual = jest.requireActual("crypto");
  return { ...actual, randomInt: jest.fn(actual.randomInt) };
});
jest.mock("@/lib/prisma", () => ({
  get prisma() {
    return mockState.db.client;
  },
}));
jest.mock("@/lib/logger", () => ({
  logger: {
    error: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    debug: jest.fn(),
  },
}));
jest.mock("@/lib/activation-events", () => ({ recordActivation: jest.fn() }));
jest.mock("@/lib/security/rate-limit", () => ({
  enforceRateLimits: jest.fn().mockResolvedValue(null),
  accountRule: jest.fn(),
  ipRule: jest.fn(),
}));
jest.mock("@/services/ai/parse-tasks", () => ({
  parseTasksForUser: jest.fn(),
}));
jest.mock("@/lib/auth/workspace-auth", () => ({
  ...jest.requireActual("@/lib/auth/workspace-auth"),
  resolveWorkspaceAccess: jest.fn().mockResolvedValue({
    enabled: false,
    workspaceId: "ws-1",
    workspaceKind: "PERSONAL",
    role: "OWNER",
    dataScope: { mode: "legacy", userId: "user-1" },
  }),
}));
jest.mock("@/services/connectors/webhooks", () => ({
  sendConnectorWebhook: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("@/services/focus/completion-ends-focus", () => ({
  endFocusForCompletedTask: jest.fn().mockResolvedValue({ ended: false }),
}));
jest.mock("@/services/reminders/reminders", () => ({
  rescheduleRemindersSoon: jest.fn(),
}));
jest.mock("@/services/scheduling/TaskSchedulingService", () => ({
  scheduleAllTasksForUser: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("@/services/time-tracking/timeEntries", () => ({
  recomputeTaskActuals: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("@/lib/realtime/publish", () => ({
  publishRealtimeEventSafe: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("@/lib/task-block-push", () => ({
  schedulePushTaskBlock: jest.fn(),
  deleteTaskBlockEvent: jest.fn(),
}));
jest.mock("@/lib/task-sync/task-change-tracker", () => {
  const trackChange = jest.fn().mockResolvedValue(undefined);
  return {
    TaskChangeTracker: jest.fn().mockImplementation(() => ({
      compareTaskObjects: jest.fn().mockReturnValue({ status: "completed" }),
      trackChange,
    })),
    __trackChange: trackChange,
  };
});
jest.mock("@/lib/auth/personal-workspace", () => ({
  ensurePersonalWorkspaceRow: jest.fn().mockResolvedValue({ id: "ws-1" }),
}));

const parse = parseTasksForUser as jest.Mock;
const record = recordActivation as jest.Mock;
const db = () => mockState.db;

const SECRET = "hook_secret_1";
const CHAT = "5001";
const clock = { now: () => NOW };

/** A tiny stand-in for the AI/fallback parser: splits on commas and "and". */
function fakeParse() {
  parse.mockImplementation(async (_user: string, text: string) => ({
    fallback: false,
    tasks: text
      .replace(/^tomorrow\s+/i, "")
      .split(/,|\band\b|\n/)
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => ({ title: part[0].toUpperCase() + part.slice(1) })),
  }));
}

function telegramFetch() {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const fetchMock: FetchLike = async (url, init) => {
    calls.push({ url, body: init?.body ? JSON.parse(init.body) : {} });
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, result: {} }),
      arrayBuffer: async () => new ArrayBuffer(0),
    };
  };
  return { fetchMock, calls };
}

function telegram(doneStickerFileId?: string) {
  const { fetchMock, calls } = telegramFetch();
  const adapter = createTelegramAdapter({
    client: createTelegramClient("bot-token", fetchMock),
    secret: SECRET,
    doneStickerFileId,
  });
  return { adapter, calls };
}

const hook = (body: unknown, secret: string | null = SECRET) =>
  new Request("http://localhost/api/channels/telegram/webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(secret ? { [SECRET_HEADER]: secret } : {}),
    },
    body: JSON.stringify(body),
  });

const textUpdate = (updateId: number, chat: string, text: string) => ({
  update_id: updateId,
  message: {
    message_id: updateId,
    chat: { id: Number(chat), type: "private" },
    text,
  },
});

const buttonUpdate = (updateId: number, chat: string, data: string) => ({
  update_id: updateId,
  callback_query: {
    id: `cb-${updateId}`,
    data,
    message: { message_id: 77, chat: { id: Number(chat), type: "private" } },
  },
});

function linkChat(userId: string, chat: string) {
  db().insert("channelLink", {
    userId,
    channel: "telegram",
    externalChatId: chat,
    linkedAt: NOW,
    unlinkedAt: null,
  });
}

const sentTexts = (calls: { body: Record<string, unknown> }[]) =>
  calls.map((c) => String(c.body.text ?? ""));

const taskTitles = (userId = USER) =>
  db()
    .tables.task.filter((t) => t.userId === userId)
    .map((t) => String(t.title));

beforeEach(() => {
  jest.clearAllMocks();
  mockState.db = createDayPlanDb();
  db().insert("userSettings", { userId: USER, timeZone: "Europe/Zurich" });
  db().insert("userSettings", { userId: OTHER, timeZone: "Europe/Zurich" });
  parse.mockReset();
  record.mockReset();
  (logger.error as jest.Mock).mockClear();
  fakeParse();
});

const drawn = randomInt as unknown as jest.Mock;

const settingsRow = () =>
  db().tables.planSettings.find((row) => row.userId === USER);

const buttonsOf = (call?: { body: Record<string, unknown> }) =>
  (
    (
      call?.body.reply_markup as {
        inline_keyboard?: { callback_data: string; text: string }[][];
      }
    )?.inline_keyboard ?? []
  ).flat();

const lastSend = (calls: { url: string; body: Record<string, unknown> }[]) =>
  [...calls]
    .reverse()
    .find((c) => /\/(sendMessage|editMessageText)$/.test(c.url));

async function send(text: string, updateId = Math.floor(Math.random() * 1e9)) {
  const tg = telegram();
  await processWebhook(
    tg.adapter,
    hook(textUpdate(updateId, CHAT, text)),
    clock
  );
  return tg;
}

async function press(data: string, updateId = Math.floor(Math.random() * 1e9)) {
  const tg = telegram();
  await processWebhook(
    tg.adapter,
    hook(buttonUpdate(updateId, CHAT, data)),
    clock
  );
  return tg;
}

describe("linking with 6 digits", () => {
  it("hands out a 6-digit code and stores only its hash", async () => {
    const { code } = await createLinkCode(USER, "telegram", NOW);
    expect(code).toMatch(/^\d{6}$/);
    expect(JSON.stringify(db().tables.channelLinkCode)).not.toContain(code);
  });

  it.each([
    ["the deep link", (code: string) => `/start ${code}`],
    ["the digits alone", (code: string) => code],
    [
      "the digits with a space",
      (code: string) => `${code.slice(0, 3)} ${code.slice(3)}`,
    ],
    ["/link", (code: string) => `/link ${code}`],
  ])("links through %s", async (_label, typed) => {
    db().insert("user", { id: USER, name: "Maksym Test" });
    const { code } = await createLinkCode(USER, "telegram", NOW);
    const { calls } = await send(typed(code));
    expect(await findActiveLink("telegram", CHAT)).not.toBeNull();
    expect(sentTexts(calls)[0]).toBe(
      "Linked to Maksym's Needt.\nYour plan comes here at 08:00. /settings to change that."
    );
  });

  it("asks for the digits on a bare /link", async () => {
    const { calls } = await send("/link");
    expect(sentTexts(calls)[0]).toMatch(/Send \/link and the 6 digits/);
  });

  it("limits code tries to 5 per chat in 10 minutes", async () => {
    const hits = new Map<string, number>();
    const allow = jest.fn(async (key: string, limit: number) => {
      const n = (hits.get(key) ?? 0) + 1;
      hits.set(key, n);
      return n <= limit;
    });
    const outs: (string | null)[] = [];
    for (let i = 0; i < 7; i += 1) {
      const out = await handleIncoming(
        {
          channel: "telegram",
          externalChatId: CHAT,
          event: { kind: "link", code: "000000" },
        },
        { ...clock, allow }
      );
      outs.push(out?.text ?? null);
    }
    expect(allow).toHaveBeenCalledWith(`link:telegram:${CHAT}`, 5, 600);
    expect(allow).toHaveBeenCalledWith("link-all:telegram", 200, 600);
    expect(outs.slice(0, 5).every((t) => /didn't work/.test(t ?? ""))).toBe(
      true
    );
    expect(outs[5]).toMatch(/Too many tries/);
    expect(outs[6]).toBeNull();
  });

  it("clears a used code with the same digits instead of failing", async () => {
    drawn.mockReturnValueOnce(123456).mockReturnValueOnce(123456);
    const first = await createLinkCode(USER, "telegram", NOW);
    expect(first.code).toBe("123456");
    await handleIncoming(
      {
        channel: "telegram",
        externalChatId: CHAT,
        event: { kind: "link", code: "123456" },
      },
      clock
    );
    const second = await createLinkCode(OTHER, "telegram", NOW);
    expect(second.code).toBe("123456");
    expect(db().tables.channelLinkCode).toHaveLength(1);
  });

  it("draws again while another person's code with those digits is live", async () => {
    drawn
      .mockReturnValueOnce(42)
      .mockReturnValueOnce(42)
      .mockReturnValueOnce(777777);
    expect((await createLinkCode(USER, "telegram", NOW)).code).toBe("000042");
    expect((await createLinkCode(OTHER, "telegram", NOW)).code).toBe("777777");
  });
});

describe("bare digits from a linked chat", () => {
  it("are read as a message, not a link attempt", async () => {
    linkChat(USER, CHAT);
    const { calls } = await send("483920");
    expect(sentTexts(calls)[0]).not.toMatch(/already linked|didn't work/);
    expect(db().tables.channelLinkCode).toHaveLength(0);
  });
});

describe("/today", () => {
  it("shows today's plan with Done and Later on each open task", async () => {
    linkChat(USER, CHAT);
    const anna = seedTask(db(), { title: "Call Anna" });
    const gym = seedTask(db(), { title: "Gym" });
    seedPlan(db(), TODAY, [anna.id, gym.id], { status: "active" });
    const { calls } = await send("/today");
    const text = sentTexts(calls)[0];
    expect(text).toBe(
      "Today, Thursday\n1. Call Anna\n2. Gym\n\nTap ✓ as you go. /tasks for the rest."
    );
    const buttons = buttonsOf(lastSend(calls));
    expect(buttons.map((b) => b.text)).toEqual(["✓ 1", "✓ 2", "Later…"]);
    expect(buttons.map((b) => b.callback_data)).toEqual([
      `d:${anna.id}:20261119`,
      `d:${gym.id}:20261119`,
      "v:l:p:20261119",
    ]);
  });

  it("swaps the numbers to Later on the same message, and back", async () => {
    linkChat(USER, CHAT);
    const anna = seedTask(db(), { title: "Call Anna" });
    const gym = seedTask(db(), { title: "Gym" });
    seedPlan(db(), TODAY, [anna.id, gym.id], { status: "active" });
    const later = await press("v:l:p:20261119");
    const shown = lastSend(later.calls);
    expect(shown?.url).toMatch(/editMessageText$/);
    expect(buttonsOf(shown).map((b) => [b.text, b.callback_data])).toEqual([
      ["→ 1", `l:${anna.id}:20261119`],
      ["→ 2", `l:${gym.id}:20261119`],
      ["‹ Back", "v:d:p:20261119"],
    ]);
    const back = await press("v:d:p:20261119");
    expect(buttonsOf(lastSend(back.calls)).map((b) => b.text)).toEqual([
      "✓ 1",
      "✓ 2",
      "Later…",
    ]);
  });

  it("builds today's plan when the morning push has not run yet", async () => {
    linkChat(USER, CHAT);
    seedTask(db(), { title: "Order dyson", dueDate: dayDate(TODAY) });
    const { calls } = await send("/today");
    expect(sentTexts(calls)[0]).toBe(
      "Today, Thursday\n1. Order dyson\n\nTap ✓ as you go. /tasks for the rest."
    );
  });

  it("leaves out tasks handed to bots, in /today and /tasks", async () => {
    linkChat(USER, CHAT);
    const bot = seedTask(db(), { title: "[grok:Needt Social] Post: IG, X" });
    const gym = seedTask(db(), { title: "Gym" });
    seedPlan(db(), TODAY, [bot.id, gym.id], { status: "active" });
    const today = await send("/today");
    expect(sentTexts(today.calls)[0]).toBe(
      "Today, Thursday\n1. Gym\n\nTap ✓ as you go. /tasks for the rest."
    );
    expect(buttonsOf(lastSend(today.calls)).map((b) => b.text)).toEqual([
      "✓ 1",
      "Later…",
    ]);
    const tasks = await send("/tasks");
    expect(sentTexts(tasks.calls)[0]).not.toContain("grok");
  });

  it("says the day is empty when nothing is planned", async () => {
    linkChat(USER, CHAT);
    const { calls } = await send("/today");
    expect(sentTexts(calls)[0]).toBe(
      "Nothing planned for today.\nSend me a task, or /add one, and I'll put it in."
    );
  });

  it("counts what is left after Done", async () => {
    linkChat(USER, CHAT);
    const anna = seedTask(db(), { title: "Call Anna" });
    const gym = seedTask(db(), { title: "Gym" });
    seedPlan(db(), TODAY, [anna.id, gym.id], { status: "active" });
    const { calls } = await press(`d:${anna.id}:20261119`);
    expect(String(lastSend(calls)?.body.text)).toMatch(
      /^Done\. 1 left today\./
    );
  });
});

describe("/tasks", () => {
  it("lists open tasks soonest first, flags overdue, skips the rest", async () => {
    linkChat(USER, CHAT);
    seedTask(db(), { title: "No date" });
    seedTask(db(), {
      title: "Late",
      dueDate: new Date("2026-11-17T10:00:00Z"),
    });
    seedTask(db(), {
      title: "Soon",
      dueDate: new Date("2026-11-22T10:00:00Z"),
    });
    seedTask(db(), { title: "Done one", status: "completed" });
    seedTask(db(), { title: "Parked", somedayAt: NOW });
    seedTask(db(), { title: "An idea", kind: "IDEA" });
    seedTask(db(), { title: "Not mine", userId: OTHER });
    const { calls } = await send("/tasks");
    expect(sentTexts(calls)[0]).toBe(
      [
        "Next up",
        "1 task is past its date.",
        "Do it today, or tap Later to clear it off.",
        "",
        "1. Late · overdue",
        "2. Soon · 22 Nov",
        "3. No date",
      ].join("\n")
    );
    const data = buttonsOf(lastSend(calls)).map((b) => b.callback_data);
    expect(data.slice(0, 3).every((d) => /^D:/.test(d))).toBe(true);
    expect(data.slice(3)).toEqual(["v:l:t"]);
  });

  it("says how many more there are past 8", async () => {
    linkChat(USER, CHAT);
    for (let i = 0; i < 10; i += 1) seedTask(db());
    const { calls } = await send("/tasks");
    expect(sentTexts(calls)[0]).toMatch(/and 2 more in Needt$/);
  });

  it("completes a task from the list with the app's completion", async () => {
    linkChat(USER, CHAT);
    const bill = seedTask(db(), { title: "Pay bill" });
    seedTask(db(), { title: "Gym" });
    const { calls } = await press(`D:${bill.id}`);
    expect(db().tables.task.find((t) => t.id === bill.id)?.status).toBe(
      "completed"
    );
    const edit = calls.find((c) => c.url.endsWith("/editMessageText"));
    expect(String(edit?.body.text)).toMatch(/^Done\.\n\n1\. Gym$/);
  });

  it("moves a task to Later and out of today's plan", async () => {
    linkChat(USER, CHAT);
    const bill = seedTask(db(), { title: "Pay bill" });
    seedPlan(db(), TODAY, [bill.id], { status: "active" });
    const { calls } = await press(`L:${bill.id}`);
    expect(db().tables.task.find((t) => t.id === bill.id)?.somedayAt).toEqual(
      NOW
    );
    expect(
      db().tables.dayPlanItem.filter((i) => i.taskId === bill.id)
    ).toHaveLength(0);
    expect(String(lastSend(calls)?.body.text)).toMatch(/^Moved to Later\./);
  });

  it("marks today's plan row done for a repeating task", async () => {
    linkChat(USER, CHAT);
    const walk = seedTask(db(), { title: "Walk", isRecurring: true });
    seedPlan(db(), TODAY, [walk.id], { status: "active" });
    await press(`D:${walk.id}`);
    expect(
      db().tables.dayPlanItem.find((i) => i.taskId === walk.id)?.resolution
    ).toBe("done");
  });

  it("will not touch another person's task", async () => {
    linkChat(USER, CHAT);
    const theirs = seedTask(db(), { title: "Theirs", userId: OTHER });
    const { calls } = await press(`D:${theirs.id}`);
    expect(db().tables.task.find((t) => t.id === theirs.id)?.status).toBe(
      "todo"
    );
    expect(sentTexts(calls).at(-1)).toMatch(/already done or gone/);
  });
});

describe("/add", () => {
  it("adds one task with the text as its title", async () => {
    linkChat(USER, CHAT);
    const { calls } = await send("/add Call the landlord");
    expect(taskTitles()).toEqual(["Call the landlord"]);
    expect(db().tables.task[0]).toMatchObject({
      status: "todo",
      workspaceId: "ws-1",
    });
    expect(sentTexts(calls)[0]).toBe(
      "Added: Call the landlord.\nIt's in your tasks; I'll fit it into a day."
    );
    expect(parse).not.toHaveBeenCalled();
  });

  it("asks what to add when the text is missing", async () => {
    linkChat(USER, CHAT);
    const { calls } = await send("/add");
    expect(taskTitles()).toHaveLength(0);
    expect(sentTexts(calls)[0]).toMatch(/What should I add\?/);
  });
});

describe("/settings", () => {
  it("shows the two daily messages and four controls", async () => {
    linkChat(USER, CHAT);
    const { calls } = await send("/settings");
    expect(sentTexts(calls)[0]).toBe(
      "Morning plan: 08:00\nEvening review: on (21:00)"
    );
    expect(
      buttonsOf(lastSend(calls)).map((b) => [b.text, b.callback_data])
    ).toEqual([
      ["Morning time", "s:mm"],
      ["Evening: off", "s:e:0"],
      ["Pause", "s:p:1"],
      ["Unlink", "s:ua"],
    ]);
  });

  it("sets the morning time through the app's plan settings", async () => {
    linkChat(USER, CHAT);
    const menu = await press("s:mm");
    expect(
      buttonsOf(lastSend(menu.calls)).map((b) => b.callback_data)
    ).toContain("s:m:0730");
    const { calls } = await press("s:m:0730");
    expect(settingsRow()).toMatchObject({
      morningTime: "07:30",
      morningOn: true,
    });
    expect(String(lastSend(calls)?.body.text)).toMatch(
      /^Your plan comes at 07:30 now\./
    );
  });

  it("turns the evening review off and on", async () => {
    linkChat(USER, CHAT);
    await press("s:e:0");
    expect(settingsRow()?.eveningOn).toBe(false);
    await press("s:e:1");
    expect(settingsRow()?.eveningOn).toBe(true);
  });

  it("pauses and resumes both daily messages", async () => {
    linkChat(USER, CHAT);
    const paused = await press("s:p:1");
    expect(settingsRow()).toMatchObject({ morningOn: false, eveningOn: false });
    expect(String(lastSend(paused.calls)?.body.text)).toMatch(/^Paused\./);
    expect(buttonsOf(lastSend(paused.calls)).map((b) => b.text)).toContain(
      "Resume"
    );
    await press("s:p:0");
    expect(settingsRow()).toMatchObject({ morningOn: true, eveningOn: true });
  });

  it("unlinks only after the second press", async () => {
    linkChat(USER, CHAT);
    await press("s:ua");
    expect(await findActiveLink("telegram", CHAT)).not.toBeNull();
    const { calls } = await press("s:u");
    expect(await findActiveLink("telegram", CHAT)).toBeNull();
    expect(String(lastSend(calls)?.body.text)).toBe(
      "Unlinked. I won't message you here any more."
    );
  });

  it("ignores a forged time", async () => {
    linkChat(USER, CHAT);
    await press("s:m:2599");
    expect(settingsRow()).toBeUndefined();
  });
});

describe("other messages", () => {
  it("lists the commands on an unknown one", async () => {
    linkChat(USER, CHAT);
    const { calls } = await send("/whatever");
    expect(sentTexts(calls)[0]).toMatch(
      /^I know \/today, \/tasks, \/add, \/settings and \/stop\./
    );
  });

  it("says so when handling fails on our side", async () => {
    linkChat(USER, CHAT);
    const spy = jest
      .spyOn(
        db().client.task as unknown as { findMany: () => Promise<unknown> },
        "findMany"
      )
      .mockRejectedValueOnce(new Error("db down"));
    const { calls } = await send("/tasks");
    expect(sentTexts(calls).at(-1)).toBe(
      "That didn't go through on my side. Try again in a minute."
    );
    spy.mockRestore();
  });

  it("builds the morning plan in the bot's voice", async () => {
    const anna = seedTask(db(), { title: "Call Anna" });
    seedPlan(db(), TODAY, [anna.id], { status: "active" });
    const morning = await buildTouchMessage(USER, "morning", NOW);
    expect(morning.text).toMatch(/^🌅 Today, Thursday\n1\. Call Anna/);
    const evening = await buildTouchMessage(USER, "evening", NOW);
    expect(evening.text).toBe(
      "🌙 Today: 0 of 1 done.\nLeft open: Call Anna.\nReply with tomorrow's tasks, one per line, or a voice note."
    );
  });
});
