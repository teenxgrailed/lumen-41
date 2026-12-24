/**
 * @jest-environment jsdom
 *
 * Settings, Focus, Blocking, on both faces: hidden while the flag is off, the
 * paywall row on Free, loading, error and empty states, a long list, a site
 * that is not a domain, create, preset, edit and remove with Undo.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import {
  type BlockingAccessState,
  type BlockingProfileView,
  emptyDraft,
  presetDraft,
} from "@/lib/needt3/blocking";

import { PhoneBlockingGroup } from "../../phone/settings/BlockingGroup";
import { PsProvider } from "../../phone/settings/parts";
import { BlockingGroup } from "../blocking/BlockingGroup";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let access: BlockingAccessState;
let query: {
  data: BlockingProfileView[] | undefined;
  isError: boolean;
  refetch: jest.Mock;
};
const save = jest.fn().mockResolvedValue(undefined);
const remove = jest.fn().mockResolvedValue(undefined);
const setEnabled = jest.fn().mockResolvedValue(undefined);
const openPaywall = jest.fn();
const success = jest.fn();
const push = jest.fn();

jest.mock("@/lib/needt3/hooks/blocking", () => ({
  useBlockingAccess: () => access,
  useBlockingProfiles: () => query,
  useBlockingActions: () => ({
    save: { mutateAsync: save, isPending: false },
    setEnabled: { mutateAsync: setEnabled, isPending: false },
    remove: { mutateAsync: remove, isPending: false },
  }),
}));
jest.mock("@/lib/needt3/hooks/events", () => ({
  useCalendars: () => ({
    data: [{ id: "c1", name: "Uni", type: "GOOGLE" }],
    isError: false,
  }),
}));
jest.mock("@/lib/needt3/hooks/projects", () => ({
  useProjects: () => ({ data: undefined, isError: true }),
}));
jest.mock("@/lib/notifications", () => ({
  notify: {
    success: (...a: unknown[]) => success(...a),
    error: jest.fn(),
  },
}));
jest.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
jest.mock("../../paywall", () => ({
  openPaywall: (f: string) => openPaywall(f),
}));

const saved = (
  id: string,
  patch: Partial<BlockingProfileView> = {}
): BlockingProfileView => ({
  id,
  ...emptyDraft(),
  name: `Profile ${id}`,
  sites: ["reddit.com"],
  ...patch,
});

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  jest.clearAllMocks();
  access = "on";
  query = { data: [], isError: false, refetch: jest.fn() };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const byText = (text: string) =>
  Array.from(host.querySelectorAll('button, [role="button"]')).find((el) =>
    el.textContent?.trim().startsWith(text)
  ) as HTMLElement | undefined;
const click = async (el: Element | undefined | null) => {
  expect(el).toBeTruthy();
  await act(async () => {
    el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
};
const field = (label: string) => {
  const found = Array.from(host.querySelectorAll("label")).find(
    (l) => l.textContent === label
  );
  return host.querySelector<HTMLInputElement>(
    `[id="${found?.getAttribute("for")}"]`
  )!;
};
const type = async (label: string, value: string) => {
  const input = field(label);
  const set = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value"
  )!.set!;
  await act(async () => {
    set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

describe.each([
  ["desktop", BlockingGroup],
  ["phone", PhoneBlockingGroup],
])("%s", (_face, Group) => {
  // The phone's rows reach the paywall through their sheet's context.
  const ps = {
    pick: jest.fn(),
    upgrade: (feature?: string) => openPaywall(feature),
    leave: jest.fn(),
    pill: null,
    setPill: jest.fn(),
    news: jest.fn(),
  };
  const render = () =>
    act(() => root.render(h(PsProvider, { value: ps }, h(Group))));

  it("draws nothing while the flag is off", () => {
    access = "off";
    render();
    expect(host.innerHTML).toBe("");
  });

  it("shows Free the locked row and no list", async () => {
    access = "upgrade";
    render();
    expect(host.textContent).not.toContain("New profile");
    await click(byText("Focus blocking"));
    expect(openPaywall).toHaveBeenCalledWith("Focus blocking");
  });

  it("says who blocks, and nothing about Mac or iPhone blocking", () => {
    render();
    expect(host.textContent).toContain(
      "Only the Needt browser extension blocks"
    );
    expect(host.textContent).toContain(
      "The Mac app and iPhone do not block anything."
    );
  });

  it("has loading, error and empty states", async () => {
    query = { data: undefined, isError: false, refetch: jest.fn() };
    render();
    expect(host.textContent).toContain("Loading…");
    query = { data: undefined, isError: true, refetch: jest.fn() };
    render();
    expect(host.textContent).toContain("Could not load your profiles");
    await click(byText("Try again"));
    expect(query.refetch).toHaveBeenCalled();
    query = { data: [], isError: false, refetch: jest.fn() };
    render();
    expect(host.textContent).toContain("No profiles yet");
  });

  it("lists the most profiles and then takes no more", () => {
    query.data = Array.from({ length: 20 }, (_, i) => saved(String(i)));
    render();
    expect(host.textContent).toContain("Profile 19");
    expect(byText("New profile")).toBeUndefined();
    expect(host.textContent).toContain("20 profiles is the most");
  });

  it("keeps a site that is not a domain out, and says so", async () => {
    render();
    await click(byText("New profile"));
    await type("Name", "Deep work");
    await type("Sites", "youtube.com nonsense");
    await click(byText("Create"));
    expect(save).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Not a site: nonsense"
    );
    expect(field("Sites").value).toBe("nonsense");
    expect(host.textContent).toContain("youtube.com");
  });

  it("creates with what was typed and not yet entered", async () => {
    render();
    await click(byText("New profile"));
    await click(byText("Create"));
    expect(host.textContent).toContain("Give it a name.");
    expect(save).not.toHaveBeenCalled();
    await type("Name", "Deep work");
    await type("Sites", "https://www.youtube.com/feed");
    await click(byText("Uni"));
    await click(byText("Create"));
    expect(save).toHaveBeenCalledWith({
      id: undefined,
      draft: {
        ...emptyDraft(),
        name: "Deep work",
        sites: ["youtube.com"],
        calendarFeedIds: ["c1"],
      },
    });
    expect(host.querySelector("form")).toBeNull();
  });

  it("keeps the form when the server refuses", async () => {
    save.mockRejectedValueOnce(new Error("Invalid profile"));
    render();
    await click(byText("New profile"));
    await type("Name", "Deep work");
    await click(byText("Create"));
    expect(host.querySelector("form")).not.toBeNull();
  });

  it("does not move the form when a box with text loses focus", async () => {
    render();
    await click(byText("New profile"));
    await type("Sites", "youtube.com");
    await act(async () => {
      field("Sites").dispatchEvent(
        new FocusEvent("focusout", { bubbles: true })
      );
    });
    expect(field("Sites").value).toBe("youtube.com");
    expect(host.querySelector('[aria-label="Remove youtube.com"]')).toBeNull();
    // The typed line still counts.
    expect(host.textContent).not.toContain("it blocks nothing");
  });

  it("creates one profile when Enter lands twice", async () => {
    let finish = () => {};
    save.mockImplementationOnce(
      () => new Promise<void>((resolve) => (finish = resolve))
    );
    render();
    await click(byText("New profile"));
    await type("Name", "Deep work");
    const submit = () =>
      host
        .querySelector("form")!
        .dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true })
        );
    await act(async () => void submit());
    await act(async () => void submit());
    expect(save).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    expect(host.querySelector("form")).toBeNull();
  });

  it("does not switch a profile back on when its edit is saved", async () => {
    query.data = [saved("1")];
    render();
    await click(byText("Profile 1"));
    // Switched off elsewhere while the form is open: the row's own switch on
    // the desktop, anything else on the phone.
    query.data = [saved("1", { enabled: false })];
    render();
    await click(byText("Save"));
    const { draft } = save.mock.calls[0][0];
    if (_face === "desktop") expect(draft).not.toHaveProperty("enabled");
    else expect(draft).toHaveProperty("enabled");
  });

  it("does not call an entry outside the list removed", async () => {
    query.data = [saved("1", { calendarFeedIds: ["elsewhere"] })];
    render();
    await click(byText("Profile 1"));
    expect(host.textContent).toContain("Other calendar");
    expect(host.textContent).not.toContain("Removed");
  });

  it("adds the YouTube and X preset once", async () => {
    render();
    await click(host.querySelector('[aria-label^="Add: Block YouTube"]'));
    expect(save).toHaveBeenCalledWith({ draft: presetDraft() });
    query.data = [{ id: "p", ...presetDraft() }];
    render();
    expect(host.textContent).not.toContain("Block YouTube and X during focus");
  });

  it("edits a profile, and removes it with Undo", async () => {
    query.data = [saved("1", { projectIds: ["gone"] })];
    render();
    await click(byText("Profile 1"));
    expect(host.textContent).toContain("Could not load this list.");
    await click(host.querySelector('[aria-label="Remove reddit.com"]'));
    await click(byText("Save"));
    expect(save.mock.calls[0][0]).toMatchObject({
      id: "1",
      draft: { sites: [], projectIds: ["gone"] },
    });

    await click(byText("Profile 1"));
    await click(byText("Delete"));
    expect(remove).toHaveBeenCalledWith("1");
    await act(async () => success.mock.calls[0][1].action.onClick());
    expect(save.mock.calls[1][0].draft).toMatchObject({
      name: "Profile 1",
      sites: ["reddit.com"],
    });
  });
});
