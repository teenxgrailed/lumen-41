/**
 * What the server sends: /start is readable before any script runs, every
 * other page still waits for its workspace.
 */
import { type ReactNode, createElement as h } from "react";

import { usePathname } from "next/navigation";

import { renderToString } from "react-dom/server";

import { WhenReady, WorkspaceProvider } from "../WorkspaceProvider";

jest.mock("next/navigation", () => ({ usePathname: jest.fn() }));
jest.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));
jest.mock("@/components/providers/app-session-context", () => ({
  useAppSession: () => ({ status: "loading" }),
}));
jest.mock("@/store/calendar", () => ({ useCalendarStore: {} }));
jest.mock("@/store/project", () => ({ useProjectStore: {} }));
jest.mock("@/store/task", () => ({ useTaskStore: {} }));
jest.mock("../workspace-bootstrap", () => ({
  loadWorkspaceStores: jest.fn(),
  reportWorkspaceBootstrapFailure: jest.fn(),
}));

const html = (path: string, child: ReactNode = h("p", null, "screen")) => {
  jest.mocked(usePathname).mockReturnValue(path);
  return renderToString(h(WorkspaceProvider, null, child));
};

it("sends the onboarding's first screen", () => {
  expect(html("/start")).toBe("<p>screen</p>");
});

it("keeps the app's pages back until the workspace is known", () => {
  expect(html("/calendar")).toBe("");
  expect(html("/today")).toBe("");
});

it("keeps back the part of /start that writes in a workspace", () => {
  expect(html("/start", h(WhenReady, null, h("p", null, "gift")))).toBe("");
});
