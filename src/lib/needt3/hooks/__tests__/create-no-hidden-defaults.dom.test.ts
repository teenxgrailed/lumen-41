/**
 * @jest-environment jsdom
 *
 * Creating from the app adds nothing the person did not ask for: a task goes
 * out with "no priority" and with the server's default reminders switched
 * off, unless the draft names a priority. A doc made blank is only kept if
 * something is written in it; left empty, it goes to Trash.
 */
import { act, createElement as h } from "react";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type Root, createRoot } from "react-dom/client";

import {
  composerDraft,
  composerParse,
} from "@/components/needt3/composer/parse";
import {
  datePatch,
  timePatch,
} from "@/components/needt3/dialogs/TaskDialogModel";
import { mailTaskDraft } from "@/components/needt3/phone/mail/model";
import { composeFromLine } from "@/components/needt3/phone/overlays/compose";

import { discardBlankDoc, useCreateDoc } from "../docs";
import { useCreateTask } from "../tasks";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("@/lib/notifications", () => ({
  notify: { error: jest.fn(), success: jest.fn(), info: jest.fn() },
}));

interface Call {
  url: string;
  method: string;
  body: Record<string, unknown> | undefined;
}
let calls: Call[];
const api: {
  task?: ReturnType<typeof useCreateTask>;
  doc?: ReturnType<typeof useCreateDoc>;
} = {};

function Probe() {
  api.task = useCreateTask();
  api.doc = useCreateDoc();
  return null;
}

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;
beforeEach(() => {
  calls = [];
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({
      url,
      method,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    const body =
      url === "/api/tasks"
        ? { id: "t1", title: "Buy milk", status: "todo", priority: "none" }
        : url === "/api/pages" && method === "POST"
          ? { page: { id: "pg1", title: "" } }
          : {};
    return {
      ok: true,
      status: 200,
      statusText: "",
      text: async () => JSON.stringify(body),
    };
  }) as unknown as typeof fetch;
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(h(QueryClientProvider, { client }, h(Probe))));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("a task made in the app", () => {
  it("has no priority and no default reminder unless it was asked for", async () => {
    await act(async () => {
      await api.task!.mutateAsync({ draft: { title: "Buy milk" } });
    });
    const post = calls.find((c) => c.url === "/api/tasks");
    expect(post?.body).toMatchObject({
      title: "Buy milk",
      priority: "none",
      defaultReminders: false,
    });
    expect(post?.body).not.toHaveProperty("priorityLevel");
  });

  it("keeps the priority the quick-add line named", async () => {
    await act(async () => {
      await api.task!.mutateAsync({
        draft: { title: "Pay rent", priority: "high" },
      });
    });
    const post = calls.find((c) => c.url === "/api/tasks");
    expect(post?.body).toMatchObject({
      priorityLevel: "HIGH",
      priority: null,
      defaultReminders: false,
    });
  });
});

describe("who finds the time for a task made in the app", () => {
  const sent = async (draft: Record<string, unknown>) => {
    calls.length = 0;
    await act(async () => {
      await api.task!.mutateAsync({ draft: { title: "Call Anna", ...draft } });
    });
    return calls.find((c) => c.url === "/api/tasks")!.body!;
  };
  const line = (text: string) => {
    const now = new Date(2027, 0, 4, 9);
    const draft = composerDraft(composerParse(text, now), now, "task");
    return draft.kind === "task" ? draft.task : {};
  };

  it("Needt, when it has a day and no clock: the card says Auto", async () => {
    expect(await sent(line("call Anna"))).toMatchObject({
      isAutoScheduled: true,
    });
    expect(await sent(line("call Anna friday 15 min"))).toMatchObject({
      isAutoScheduled: true,
    });
    const mail = { id: "m1", subject: "Invoice", suggestedTask: null };
    expect(
      await sent(mailTaskDraft(mail, "today", "2027-01-04"))
    ).toMatchObject({ isAutoScheduled: true });
  });

  it("Needt, for a line typed on the phone", async () => {
    const now = new Date(2027, 0, 4, 9);
    const typed = (text: string) =>
      composeFromLine(text, now, "2027-01-04", [])!.draft;
    expect(await sent(typed("call Anna"))).toMatchObject({
      isAutoScheduled: true,
    });
    expect(await sent(typed("call Anna 15:00"))).toMatchObject({
      scheduleLocked: true,
    });
    expect(calls.at(-1)?.body?.isAutoScheduled).not.toBe(true);
  });

  it("the person, when the line names a clock", async () => {
    expect(await sent(line("call Anna 15:00"))).toMatchObject({
      isAutoScheduled: false,
      scheduleLocked: true,
    });
  });

  it("nobody yet, for a task with no day", async () => {
    expect(await sent({})).not.toHaveProperty("isAutoScheduled");
    const mail = { id: "m1", subject: "Invoice", suggestedTask: null };
    expect(
      await sent(mailTaskDraft(mail, "later", "2027-01-04"))
    ).not.toHaveProperty("isAutoScheduled");
  });

  it("nobody, after Someday or No time in the task window", async () => {
    const today = "2027-01-04";
    const timed = {
      dueDate: today,
      scheduledStart: `${today}T15:00`,
      scheduledEnd: `${today}T15:30`,
      estimatedMinutes: 30,
      isFixed: true,
      auto: false,
    };
    const someday = { ...timed, ...datePatch(timed, null, today) };
    expect((await sent(someday)).isAutoScheduled).toBe(false);
    const noTime = { ...timed, ...timePatch(timed, null, today) };
    expect((await sent(noTime)).isAutoScheduled).toBe(false);
    expect(await sent({ dueDate: today, noSlot: true })).not.toHaveProperty(
      "isAutoScheduled"
    );
  });

  it("whoever the caller names", async () => {
    expect(await sent({ dueDate: "2027-01-04", auto: false })).toMatchObject({
      isAutoScheduled: false,
    });
  });
});

describe("a doc made blank", () => {
  const made = async () => {
    await act(async () => {
      await api.doc!.mutateAsync({ draft: { title: "" } });
    });
    calls.length = 0;
  };

  it("goes to Trash when it is left without a word", async () => {
    await made();
    expect(discardBlankDoc(client, "pg1", false)).toBe(true);
    expect(calls.filter((c) => c.method !== "GET")).toEqual([
      expect.objectContaining({
        url: "/api/pages/pg1",
        method: "PATCH",
        body: { trashed: true },
      }),
    ]);
  });

  it("is kept when anything was typed in it", async () => {
    await made();
    expect(discardBlankDoc(client, "pg1", true)).toBe(false);
    expect(calls.filter((c) => c.method !== "GET")).toHaveLength(0);
    // and it is no longer a candidate on a later visit
    expect(discardBlankDoc(client, "pg1", false)).toBe(false);
  });

  it("is kept when the page could not be read on the way out", async () => {
    await made();
    expect(discardBlankDoc(client, "pg1", null)).toBe(false);
    expect(discardBlankDoc(client, "pg1", false)).toBe(true);
  });

  it("is left alone when it was never made blank here", () => {
    expect(discardBlankDoc(client, "someone-elses", false)).toBe(false);
    expect(calls.filter((c) => c.method !== "GET")).toHaveLength(0);
  });
});
