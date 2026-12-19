/**
 * @jest-environment jsdom
 *
 * Day focus writes are optimistic: the cached day changes at once, a refusal
 * puts it back and says so through `notify`, and a success takes the server's
 * day. A 404 on the read (flag off) resolves to null, not an error.
 */
import { act, createElement as h } from "react";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type Root, createRoot } from "react-dom/client";

import {
  type DayFocusResponse,
  type FocusDay,
  type FocusProject,
  dayFocusKeys,
} from "@/lib/needt3/day-focus";

import {
  useAcceptProposal,
  useDayFocus,
  useDismissProposal,
  useSetDayFocus,
  useSetRotation,
} from "../day-focus";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const mockError = jest.fn();
jest.mock("@/lib/notifications", () => ({
  notify: {
    error: (...a: unknown[]) => mockError(...a),
    success: jest.fn(),
    info: jest.fn(),
  },
}));

const P = (id: string, name: string): FocusProject => ({
  id,
  name,
  color: "#8b6cf0",
  icon: null,
  coverUrl: null,
});
const A = P("a", "Needt");
const B = P("b", "Resale");
const DATE = "2026-12-20";
const KEY = dayFocusKeys.range("2026-12-14", "2026-12-20", true);

const seed = (): DayFocusResponse => ({
  from: "2026-12-14",
  to: DATE,
  days: [
    {
      date: DATE,
      planned: [],
      worked: [],
      proposed: [{ id: "sg1", project: B, note: "n", by: "claude" }],
      counts: { events: 1, tasks: 2 },
    },
  ],
  rotation: {},
});

const reply = (status: number, body: unknown) => ({
  ok: status < 400,
  status,
  statusText: "",
  text: async () => JSON.stringify(body),
  json: async () => body,
});

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;
let calls: { url: string; init?: RequestInit }[];
let respond: (url: string) => ReturnType<typeof reply>;
const api: {
  set?: ReturnType<typeof useSetDayFocus>;
  rot?: ReturnType<typeof useSetRotation>;
  accept?: ReturnType<typeof useAcceptProposal>;
  dismiss?: ReturnType<typeof useDismissProposal>;
  read?: ReturnType<typeof useDayFocus>;
} = {};

function Probe({ read }: { read: boolean }) {
  api.set = useSetDayFocus();
  api.rot = useSetRotation();
  api.accept = useAcceptProposal();
  api.dismiss = useDismissProposal();
  return read ? h(Reader) : null;
}
function Reader() {
  api.read = useDayFocus("2026-12-14", DATE);
  return null;
}
const mount = (read = false) =>
  act(() =>
    root.render(h(QueryClientProvider, { client }, h(Probe, { read })))
  );
const day = () =>
  client.getQueryData<DayFocusResponse>(KEY)?.days[0] as FocusDay;
const flush = () =>
  act(async () => void (await new Promise((r) => setTimeout(r))));

beforeEach(() => {
  mockError.mockReset();
  calls = [];
  respond = () => reply(500, {});
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return respond(url);
  }) as unknown as typeof fetch;
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  client.setQueryData(KEY, seed());
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("day focus hooks", () => {
  it("setting a day sends ids and keeps the server's day on success", async () => {
    respond = () =>
      reply(200, {
        day: { ...seed().days[0], worked: [A], proposed: [] },
      });
    mount();
    let pending!: Promise<unknown>;
    act(() => {
      pending = api.set!.mutateAsync({
        date: DATE,
        kind: "worked",
        projects: [A],
      });
    });
    await flush();
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      date: DATE,
      kind: "worked",
      projectIds: ["a"],
    });
    await act(async () => void (await pending));
    expect(day().worked.map((p) => p.id)).toEqual(["a"]);
    expect(day().counts).toEqual({ events: 1, tasks: 2 });
    expect(mockError).not.toHaveBeenCalled();
  });

  it("a refused write puts the day back and tells the person", async () => {
    respond = () => reply(500, { error: "boom" });
    mount();
    await act(async () => {
      await api
        .set!.mutateAsync({ date: DATE, kind: "planned", projects: [A] })
        .catch(() => undefined);
    });
    expect(day().planned).toEqual([]);
    expect(mockError).toHaveBeenCalledWith(
      "Could not save the focus. Try again."
    );
  });

  it("accepting moves the suggestion to planned; a refusal restores it", async () => {
    respond = () => reply(409, { error: "Already planned" });
    mount();
    await act(async () => {
      await api
        .accept!.mutateAsync({ id: "sg1", date: DATE })
        .catch(() => undefined);
    });
    expect(day().proposed.map((p) => p.id)).toEqual(["sg1"]);
    expect(day().planned).toEqual([]);
    expect(mockError).toHaveBeenCalledWith("Already planned");

    respond = () =>
      reply(200, {
        day: {
          ...seed().days[0],
          proposed: [],
          planned: [{ project: B, source: "manual" }],
        },
      });
    await act(
      async () =>
        void (await api.accept!.mutateAsync({ id: "sg1", date: DATE }))
    );
    expect(day().proposed).toEqual([]);
    expect(day().planned.map((x) => x.project.id)).toEqual(["b"]);
  });

  it("dismissing removes the suggestion and restores it on failure", async () => {
    respond = () => reply(500, {});
    mount();
    await act(async () => {
      await api
        .dismiss!.mutateAsync({ id: "sg1", date: DATE })
        .catch(() => undefined);
    });
    expect(day().proposed).toHaveLength(1);
    expect(mockError).toHaveBeenCalledWith("Could not dismiss the suggestion.");
    expect(calls[0].init?.method).toBe("DELETE");
  });

  it("the rotation is written as ids and rolled back when refused", async () => {
    respond = () => reply(500, {});
    mount();
    await act(async () => {
      await api
        .rot!.mutateAsync({ rules: { "6": [A, B] } })
        .catch(() => undefined);
    });
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      rules: { "6": ["a", "b"] },
    });
    expect(client.getQueryData<DayFocusResponse>(KEY)?.rotation).toEqual({});
    expect(mockError).toHaveBeenCalledWith("Could not save the rotation.");
  });

  it("a 404 on the read means the flag is off: null, not an error", async () => {
    client.clear();
    respond = () => reply(404, { error: "Not found" });
    mount(true);
    await flush();
    await flush();
    expect(api.read?.isSuccess).toBe(true);
    expect(api.read?.data).toBeNull();
  });
});
