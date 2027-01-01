/**
 * @jest-environment jsdom
 *
 * Without a network an edit of a task goes to the offline worker, which keeps
 * it and answers 202. The change stays on screen; nothing is put back and
 * nothing is said to have failed.
 */
import { act, createElement as h } from "react";

import {
  QueryClient,
  QueryClientProvider,
  onlineManager,
} from "@tanstack/react-query";
import { type Root, createRoot } from "react-dom/client";

import type { V3Task } from "@/lib/needt3/map";
import { qk } from "@/lib/needt3/query-keys";
import { notify } from "@/lib/notifications";

import { useDeleteTaskForever, useUpdateTask } from "../tasks";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("@/lib/notifications", () => ({
  notify: { error: jest.fn(), success: jest.fn(), info: jest.fn() },
}));

let client: QueryClient;
let root: Root;
let update: ReturnType<typeof useUpdateTask>;
let remove: ReturnType<typeof useDeleteTaskForever>;
const answer = jest.fn();

function mount(worker: boolean, row0: Partial<V3Task> = {}) {
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: worker ? { controller: {} } : undefined,
  });
  client = new QueryClient();
  client.setQueryData(qk.tasks(), [
    {
      id: "t1",
      title: "Tick me",
      done: false,
      status: "todo",
      updatedAt: "2027-01-01T10:00:00.000Z",
      ...row0,
    } as V3Task,
  ]);
  root = createRoot(document.createElement("div"));
  const Probe = () => {
    update = useUpdateTask();
    remove = useDeleteTaskForever();
    return null;
  };
  act(() => root.render(h(QueryClientProvider, { client }, h(Probe))));
}
const row = () => client.getQueryData<V3Task[]>(qk.tasks())![0];

beforeEach(() => {
  jest.clearAllMocks();
  onlineManager.setOnline(false);
  answer.mockReturnValue({
    status: 202,
    body: { queued: true, offline: true, code: "SAVED_LOCALLY" },
  });
  global.fetch = jest.fn(async () => {
    const { status, body } = answer();
    return {
      ok: status < 300,
      status,
      statusText: "",
      headers: new Headers(),
      text: async () => JSON.stringify(body),
    };
  }) as unknown as typeof fetch;
});
afterEach(() => {
  act(() => root.unmount());
  onlineManager.setOnline(true);
});

it("reaches the worker and stays on screen", async () => {
  mount(true);
  let result!: V3Task;
  await act(async () => {
    ({ result } = await update.mutateAsync({
      id: "t1",
      patch: { done: true },
    }));
  });
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(row()).toMatchObject({ id: "t1", title: "Tick me", done: true });
  expect(result).toMatchObject({ id: "t1", done: true });
  expect(notify.error).not.toHaveBeenCalled();
});

it("says what was on screen before the change, and before its Undo", async () => {
  mount(true, { repeat: null, trashedAt: null });
  let undo!: () => Promise<void>;
  await act(async () => {
    ({ undo } = await update.mutateAsync({ id: "t1", patch: { done: true } }));
  });
  await act(undo);
  const seen = jest
    .mocked(global.fetch)
    .mock.calls.map(([, init]) => JSON.parse(String(init?.body)).seen.fields);
  expect(seen).toEqual([{ done: false }, { done: true }]);
});

it("says what the row read last showed", async () => {
  mount(true, { estimatedMinutes: 60 });
  client.setQueryData(qk.task("t1"), {
    ...row(),
    estimatedMinutes: 30,
    updatedAt: "2026-12-31T10:00:00.000Z",
  });
  await act(async () => {
    await update.mutateAsync({ id: "t1", patch: { estimatedMinutes: 45 } });
  });
  const [, init] = jest.mocked(global.fetch).mock.calls[0];
  expect(JSON.parse(String(init?.body)).seen.fields).toEqual({
    estimatedMinutes: 60,
  });
});

it("a refusal still puts the row back and says so", async () => {
  answer.mockReturnValue({
    status: 503,
    body: { queued: false, offline: true },
  });
  mount(true);
  await act(async () => {
    await update
      .mutateAsync({ id: "t1", patch: { done: true } })
      .catch(() => undefined);
  });
  expect(row().done).toBe(false);
  expect(notify.error).toHaveBeenCalledTimes(1);
});

it("without the worker it waits for the network, as before", async () => {
  mount(false);
  await act(async () => {
    void update.mutateAsync({ id: "t1", patch: { done: true } });
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(global.fetch).not.toHaveBeenCalled();
});

it("says at once that deleting for good needs a network, and deletes nothing later", async () => {
  mount(true);
  global.fetch = jest.fn(async () => {
    throw new TypeError("Failed to fetch");
  }) as unknown as typeof fetch;
  await act(async () => {
    await expect(remove.mutateAsync({ id: "t1" })).rejects.toThrow();
  });
  expect(notify.error).toHaveBeenCalledTimes(1);
  expect(row().title).toBe("Tick me");
  // The logger sends its own request; only the deletes count.
  const deletes = () =>
    jest
      .mocked(global.fetch)
      .mock.calls.filter(([, init]) => init?.method === "DELETE").length;
  const asked = deletes();
  expect(asked).toBeGreaterThan(0);
  await act(async () => onlineManager.setOnline(true));
  expect(deletes()).toBe(asked);
});

it.each<
  [string, Partial<V3Task>, Parameters<typeof update.mutate>[0]["patch"]]
>([
  ["a repeating task", { repeat: "FREQ=DAILY" }, { done: true }],
  ["a new title", {}, { title: "Other" }],
])("lets %s wait in the page instead", async (_, more, patch) => {
  mount(true, more);
  await act(async () => update.mutate({ id: "t1", patch }));
  expect(global.fetch).not.toHaveBeenCalled();
  expect(client.getMutationCache().getAll()[0].state.isPaused).toBe(true);
});
