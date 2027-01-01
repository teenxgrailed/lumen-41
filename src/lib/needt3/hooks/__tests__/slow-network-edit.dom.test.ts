/**
 * @jest-environment jsdom
 *
 * A person types faster than the server answers. Their changes must not clash
 * with each other, and no answer may take back what they typed after it. The
 * fake server compares what a change says it saw with what it has, as the task
 * route does, and stores notes without the line break at their end.
 */
import { act, createElement as h } from "react";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type Root, createRoot } from "react-dom/client";

import type { V3Task, V3TaskPatch } from "@/lib/needt3/map";
import { qk } from "@/lib/needt3/query-keys";
import { notify } from "@/lib/notifications";

import { useUpdateTask } from "../tasks";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("@/lib/notifications", () => ({
  notify: { error: jest.fn(), success: jest.fn(), info: jest.fn() },
}));

type Row = Record<string, unknown>;
const COLUMN: Record<string, string> = {
  title: "title",
  notes: "description",
  estimatedMinutes: "estimatedMinutes",
};

/** Its own task for every test: writes to one task wait for each other. */
let id = "t0";
let client: QueryClient;
let root: Root;
let update: ReturnType<typeof useUpdateTask>;
let stored: Row;
let answers: number[];
/** Requests the server has not answered yet, oldest first. */
let open: Array<() => void>;
let breaks: number;
const refetched = jest.fn();

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
/** The server answers the oldest request. */
const answer = async () => {
  open.shift()!();
  await settle();
};
const type = async (patch: V3TaskPatch) => {
  act(() => {
    update.mutateAsync({ id, patch }).catch(() => undefined);
  });
  await settle();
};
const row = () => client.getQueryData<V3Task[]>(qk.tasks())![0];

beforeEach(() => {
  jest.clearAllMocks();
  id = `t${Number(id.slice(1)) + 1}`;
  answers = [];
  open = [];
  breaks = 0;
  stored = {
    id,
    title: "Call",
    description: "",
    status: "todo",
    estimatedMinutes: 30,
    updatedAt: "2027-01-01T10:00:00.000Z",
  };
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { controller: {} },
  });
  global.fetch = jest.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method !== "PUT")
      return { ok: true, status: 204, headers: new Headers() };
    await new Promise<void>((resolve) => open.push(resolve));
    const { seen, ...body } = JSON.parse(String(init.body)) as {
      seen: { fields: Row };
    } & Row;
    const clash = Object.entries(seen.fields).some(
      ([key, value]) => stored[COLUMN[key]] !== value
    );
    const status = breaks-- > 0 ? 500 : clash ? 409 : 200;
    if (status === 200) {
      stored = { ...stored, ...body };
      stored.description = String(stored.description).trimEnd();
      stored.updatedAt = `2027-01-01T10:00:0${answers.length + 1}.000Z`;
    }
    answers.push(status);
    const text = JSON.stringify(stored);
    return {
      ok: status === 200,
      status,
      statusText: "",
      headers: new Headers(),
      text: async () => text,
    };
  }) as unknown as typeof fetch;
  client = new QueryClient();
  client.setQueryData(qk.tasks(), [
    {
      id,
      title: "Call",
      notes: "",
      done: false,
      status: "todo",
      estimatedMinutes: 30,
      updatedAt: stored.updatedAt,
    } as V3Task,
  ]);
  jest
    .spyOn(client, "invalidateQueries")
    .mockImplementation(async (filters) => {
      refetched(filters?.queryKey);
    });
  root = createRoot(document.createElement("div"));
  const Probe = () => {
    update = useUpdateTask();
    return null;
  };
  act(() => root.render(h(QueryClientProvider, { client }, h(Probe))));
});
afterEach(() => act(() => root.unmount()));

it("saves three titles typed in a row, the last after the first answer", async () => {
  await type({ title: "Call A" });
  await type({ title: "Call An" });
  await answer();
  // The answer to the first must not take the second off the screen, nor may a
  // new reading of the list before the second is stored.
  expect(row().title).toBe("Call An");
  expect(refetched).not.toHaveBeenCalledWith(qk.tasks());
  await type({ title: "Call Ann" });
  await answer();
  expect(row().title).toBe("Call Ann");
  await answer();
  expect(answers).toEqual([200, 200, 200]);
  expect(stored.title).toBe("Call Ann");
  expect(row()).toMatchObject({
    title: "Call Ann",
    updatedAt: stored.updatedAt,
  });
  expect(refetched).toHaveBeenCalled();
  expect(notify.error).not.toHaveBeenCalled();
});

it("saves three titles typed before any answer", async () => {
  for (const title of ["Call A", "Call An", "Call Ann"]) await type({ title });
  for (let i = 0; i < 3; i++) await answer();
  expect(answers).toEqual([200, 200, 200]);
  expect(row().title).toBe("Call Ann");
});

it("goes on from what the server made of the change before", async () => {
  await type({ notes: "Buy milk\n" });
  await type({ notes: "Buy milk\nand bread" });
  await answer();
  await answer();
  expect(answers).toEqual([200, 200]);
  expect(stored.description).toBe("Buy milk\nand bread");
});

it("keeps a change of another field while the title is on its way", async () => {
  await type({ title: "Call A" });
  await type({ estimatedMinutes: 45 });
  await answer();
  expect(row()).toMatchObject({ title: "Call A", estimatedMinutes: 45 });
  await answer();
  expect(answers).toEqual([200, 200]);
  expect(stored).toMatchObject({ title: "Call A", estimatedMinutes: 45 });
});

it("saves the next change when the one before it failed", async () => {
  breaks = 1;
  await type({ title: "Call A" });
  await type({ title: "Call An" });
  await answer();
  expect(row().title).toBe("Call An");
  await answer();
  expect(answers).toEqual([500, 200]);
  expect(row().title).toBe("Call An");
  expect(notify.error).toHaveBeenCalledTimes(1);
});

it("still does not write over somebody else, and then reads their change", async () => {
  await type({ title: "Call A" });
  await type({ title: "Call An" });
  await answer();
  stored = { ...stored, title: "Theirs" };
  await answer();
  expect(answers).toEqual([200, 409]);
  expect(stored.title).toBe("Theirs");
  expect(notify.error).toHaveBeenCalledTimes(1);
  expect(refetched).toHaveBeenCalled();
});
