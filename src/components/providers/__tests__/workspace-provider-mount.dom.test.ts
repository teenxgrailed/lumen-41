/**
 * @jest-environment jsdom
 *
 * Signing in on an open page (the onboarding's account step) must not unmount
 * the screen: it lost every answer and went back to the welcome screen.
 */
import { act, createElement as h, useEffect } from "react";

import { type Root, createRoot } from "react-dom/client";

import { useAppSession } from "@/components/providers/app-session-context";

import { WorkspaceProvider } from "../WorkspaceProvider";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const mockQueries = {
  resetQueries: jest.fn(),
  clear: jest.fn(),
  cancelQueries: jest.fn(),
};
jest.mock("@tanstack/react-query", () => ({
  useQueryClient: () => mockQueries,
}));
jest.mock("@/components/providers/app-session-context", () => ({
  useAppSession: jest.fn(),
}));
jest.mock("@/store/calendar", () => ({
  useCalendarStore: { setState: jest.fn() },
}));
jest.mock("@/store/project", () => ({
  useProjectStore: { setState: jest.fn() },
}));
jest.mock("@/store/task", () => ({ useTaskStore: { setState: jest.fn() } }));
jest.mock("../workspace-bootstrap", () => ({
  loadWorkspaceStores: jest.fn(async () => ({
    projects: [],
    tags: [],
    tasks: [],
  })),
  reportWorkspaceBootstrapFailure: jest.fn(),
}));

let host: HTMLDivElement;
let root: Root;
const mounted = jest.fn();

function Child() {
  useEffect(() => {
    mounted();
  }, []);
  return h("p", null, "screen");
}

const signedInAs = (status: string) =>
  jest.mocked(useAppSession).mockReturnValue({ status } as never);

const render = () =>
  act(async () => {
    root.render(h(WorkspaceProvider, null, h(Child)));
  });

beforeEach(() => {
  mockQueries.resetQueries.mockClear();
  mounted.mockClear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  global.fetch = jest.fn(async () => ({
    ok: true,
    json: async () => ({ workspaces: [] }),
  })) as unknown as typeof fetch;
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("WorkspaceProvider children", () => {
  it("wait for the session on the first load", async () => {
    signedInAs("loading");
    await render();
    expect(host.textContent).toBe("");
  });

  it("stay mounted when a visitor signs in on the open page", async () => {
    signedInAs("unauthenticated");
    await render();
    expect(host.textContent).toBe("screen");

    let finish = () => {};
    global.fetch = jest.fn(
      () =>
        new Promise((resolve) => {
          finish = () =>
            resolve({ ok: true, json: async () => ({ workspaces: [] }) });
        })
    ) as unknown as typeof fetch;
    signedInAs("authenticated");
    await render();
    expect(host.textContent).toBe("screen");
    await act(async () => finish());
    expect(mounted).toHaveBeenCalledTimes(1);
  });
});

describe("the first workspace of a page load", () => {
  const personal = {
    role: "OWNER",
    workspace: { id: "w1", name: "Personal", kind: "PERSONAL", createdAt: "" },
  };
  beforeEach(() => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ workspaces: [personal] }),
    })) as unknown as typeof fetch;
  });

  it("does not ask again for what the screens just asked in its scope", async () => {
    signedInAs("loading");
    await render();
    signedInAs("authenticated");
    await render();
    expect(host.textContent).toBe("screen");
    expect(mockQueries.resetQueries).not.toHaveBeenCalled();
  });

  it("does ask again on a page that was open before it was known", async () => {
    signedInAs("unauthenticated");
    await render();
    expect(host.textContent).toBe("screen");
    signedInAs("authenticated");
    await render();
    expect(mockQueries.resetQueries).toHaveBeenCalledTimes(1);
  });
});
