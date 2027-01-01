/**
 * @jest-environment jsdom
 *
 * A sign-out that is refused (no server, or changes still on the device) must
 * not leave a control on "Logging out...".
 */
import { act, createElement as h } from "react";

import { createRoot } from "react-dom/client";

import { UserMenu } from "@/components/navigation/UserMenu";

import { AccountSettings } from "../AccountSettings";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("@/lib/auth/client-sign-out", () => ({
  signOutOfNeedt: jest.fn(async () => false),
}));
jest.mock("next-auth/react", () => ({ signIn: jest.fn() }));
jest.mock("next/image", () => () => null);
jest.mock("next/link", () => () => null);
jest.mock("lucide-react", () =>
  Object.fromEntries(
    [
      "Activity",
      "Building2",
      "Check",
      "CircleDot",
      "HelpCircle",
      "Loader2",
      "LogOut",
      "Monitor",
      "MonitorSmartphone",
      "Moon",
      "Settings",
      "ShieldCheck",
      "SlidersHorizontal",
      "Sun",
      "Sunset",
      "Trash2",
      "UserRound",
    ].map((name) => [name, () => null])
  )
);
jest.mock("@/components/providers/app-session-context", () => ({
  useAppSession: () => ({
    data: { user: { id: "u1", name: "Sam", email: "sam@example.com" } },
    status: "authenticated",
  }),
}));
jest.mock("@/components/providers/ThemeProvider", () => ({
  useTheme: () => ({ theme: "light", setTheme: jest.fn() }),
}));
jest.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    activeWorkspace: null,
    isLoading: false,
    selectWorkspace: jest.fn(),
    workspaces: [],
  }),
}));
jest.mock("@/components/ui/dropdown-menu", () => {
  const { createElement } = jest.requireActual("react");
  const Box = ({ children }: { children?: unknown }) =>
    createElement("div", null, children);
  const Item = (props: { children?: unknown; onClick?: () => void }) =>
    createElement("button", { onClick: props.onClick }, props.children);
  return {
    DropdownMenu: Box,
    DropdownMenuContent: Box,
    DropdownMenuItem: Item,
    DropdownMenuLabel: Box,
    DropdownMenuSeparator: () => null,
    DropdownMenuTrigger: Box,
  };
});
jest.mock("@/lib/use-store-distribution", () => ({
  useStoreDistribution: () => true,
}));
jest.mock("@/lib/notifications", () => ({
  notify: { error: jest.fn(), success: jest.fn() },
}));

async function pressLogOut(component: () => unknown) {
  global.fetch = jest.fn(async () => ({
    ok: true,
    json: async () => ({ providers: [] }),
  })) as never;
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(h(component as never)));
  const button = [...host.querySelectorAll("button")].find((b) =>
    /log ?out/i.test(b.textContent ?? "")
  )!;
  await act(async () => button.click());
  const label = button.textContent;
  act(() => root.unmount());
  return label;
}

it("the account settings offer signing out again", async () => {
  await expect(pressLogOut(AccountSettings)).resolves.toBe("Log out");
});

it("the profile menu offers signing out again", async () => {
  await expect(pressLogOut(UserMenu)).resolves.toMatch(/^log ?out$/i);
});
