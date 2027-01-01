/**
 * @jest-environment jsdom
 *
 * Taking the time or the day off a planned task turns its planning off, on
 * every screen, because all of them write through `useUpdateTask`. Undo puts
 * the time and the planning back.
 */
import { act, createElement as h } from "react";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type Root, createRoot } from "react-dom/client";

import type { V3Task, V3TaskPatch } from "@/lib/needt3/map";
import { withoutPlacement } from "@/lib/needt3/placement";
import { qk } from "@/lib/needt3/query-keys";

import { useUpdateTask } from "../tasks";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("@/lib/notifications", () => ({
  notify: { error: jest.fn(), success: jest.fn(), info: jest.fn() },
}));

let sent: Record<string, unknown>[];
let update: ReturnType<typeof useUpdateTask>;
let root: Root;

beforeEach(() => {
  sent = [];
  global.fetch = jest.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "PUT") sent.push(JSON.parse(String(init.body)));
    return {
      ok: true,
      status: 200,
      statusText: "",
      text: async () =>
        JSON.stringify({ id: "t1", title: "Call Anna", status: "todo" }),
    };
  }) as unknown as typeof fetch;
  const client = new QueryClient();
  client.setQueryData(qk.tasks(), [
    {
      id: "t1",
      title: "Call Anna",
      dueDate: "2027-03-09",
      notBefore: null,
      scheduledStart: "2027-03-09T09:00",
      scheduledEnd: "2027-03-09T09:30",
      isFixed: false,
      auto: true,
    } as V3Task,
  ]);
  root = createRoot(document.createElement("div"));
  const Probe = () => {
    update = useUpdateTask();
    return null;
  };
  act(() => root.render(h(QueryClientProvider, { client }, h(Probe))));
});
afterEach(() => act(() => root.unmount()));

it("sends planning off with the time, and Undo sends both back", async () => {
  let undo!: () => Promise<void>;
  await act(async () => {
    ({ undo } = await update.mutateAsync({
      id: "t1",
      patch: { scheduledStart: null, scheduledEnd: null, isFixed: false },
    }));
  });
  expect(sent[0]).toMatchObject({
    scheduledStart: null,
    isAutoScheduled: false,
  });
  await act(async () => undo());
  expect(sent[1]).toMatchObject({ isAutoScheduled: true });
  expect(sent[1].scheduledStart).not.toBeNull();
});

it("a move sends the day twice, and Undo takes back what was there", async () => {
  // The task in the cache has a limit from a connected AI: no "not before".
  let undo!: () => Promise<void>;
  await act(async () => {
    ({ undo } = await update.mutateAsync({
      id: "t1",
      patch: { dueDate: "2027-03-10" },
    }));
  });
  expect(sent[0].dueDate).toBeTruthy();
  expect(sent[0].availableFrom).toBe(sent[0].dueDate);
  await act(async () => undo());
  expect(sent[1]).toMatchObject({ availableFrom: null });
  expect(sent[1].dueDate).not.toBe(sent[0].dueDate);
});

it.each<[string, V3TaskPatch, boolean | undefined]>([
  ["no time", { scheduledStart: null }, false],
  ["no day", { dueDate: null }, false],
  ["belongs to no day", { noSlot: true }, false],
  ["another day", { dueDate: "2027-03-10" }, undefined],
  [
    "another day without its hour",
    { dueDate: "2027-03-10", scheduledStart: null },
    undefined,
  ],
  ["Auto picked with it", { scheduledStart: null, auto: true }, true],
  ["a new name", { title: "Call Bob" }, undefined],
])("%s", (_, patch, auto) => {
  expect(withoutPlacement(patch).auto).toBe(auto);
});
