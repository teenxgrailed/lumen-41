/**
 * @jest-environment jsdom
 *
 * The page editor as a person uses it: the "/" menu opens after a word, a
 * link goes onto selected text with Mod+K, an image pasted into the page is
 * uploaded and becomes a block, and a `#blockId` address scrolls to and marks
 * its block. The real PageWorkspace is mounted; only the network is faked.
 */
import { act, createElement as h } from "react";

import { Editor, type JSONContent } from "@tiptap/core";
import { type Root, createRoot } from "react-dom/client";

import { V3PortalScope } from "@/components/needt3/ctx/PortalScope";

import { LEGACY_PAGE_BLOCKS } from "@/lib/pages/__tests__/fixtures/legacy-blocks";

import { PageWorkspace } from "../PageWorkspace";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("next/navigation", () => {
  const router = { push: jest.fn(), replace: jest.fn() };
  return { useRouter: () => router };
});
jest.mock("lucide-react", () => {
  const icon = () => null;
  return new Proxy(
    { __esModule: true },
    { get: (t, k) => (k in t ? (t as never)[k] : icon) }
  );
});
jest.mock("@/components/pages/DatabaseWorkspace", () => ({
  DatabaseWorkspace: () => null,
}));
jest.mock("@/lib/notifications", () => ({
  notify: { error: jest.fn(), success: jest.fn(), info: jest.fn() },
}));

const reply = (status: number, body: unknown) => ({
  ok: status < 400,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

const paragraph = (id: string, text: string) => ({
  id,
  parentBlockId: null,
  type: "PARAGRAPH",
  position: id === "blk-1" ? 1024 : 2048,
  content: {
    json: { type: "paragraph", content: [{ type: "text", text }] },
  },
});

const page = (blocks: unknown[] = []) => ({
  id: "p1",
  parentId: null,
  title: "Notes",
  icon: null,
  isPrivate: false,
  isFavorite: false,
  contentRevision: 1,
  updatedAt: "2026-10-12T09:40:00.000Z",
  database: null,
  accessRole: "FULL_ACCESS",
  userId: "u1",
  workspaceId: "w1",
  coverUrl: null,
  blocks,
  children: [],
});

let host: HTMLDivElement;
let root: Root;
let loaded: ReturnType<typeof page>;
let uploads: number;
let createFails: boolean;

beforeEach(() => {
  uploads = 0;
  createFails = false;
  loaded = page();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  (global as unknown as { fetch: unknown }).fetch = jest.fn(
    async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (url === "/api/pages/p1" && method === "GET")
        return reply(200, { page: loaded });
      if (url.endsWith("/collaboration-token")) return reply(404, {});
      if (url === "/api/pages/p1/assets" && method === "POST") {
        uploads += 1;
        return reply(200, {
          asset: { id: "a1", originalName: "shot.png", mimeType: "image/png" },
          url: "/api/pages/p1/assets/a1",
        });
      }
      if (url === "/api/pages" && method === "POST") {
        if (createFails) return reply(500, { error: "boom" });
        return reply(201, {
          page: { id: "p-new", title: "Untitled", parentId: "p1" },
        });
      }
      return reply(200, { folders: [], tags: [], pages: [] });
    }
  );
  window.matchMedia =
    window.matchMedia ||
    ((q: string) =>
      ({
        matches: false,
        media: q,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }) as unknown as MediaQueryList);
  // jsdom has no layout: ProseMirror asks ranges for rectangles.
  Range.prototype.getClientRects = () =>
    ({
      length: 0,
      item: () => null,
      [Symbol.iterator]: [][Symbol.iterator],
    }) as never;
  Range.prototype.getBoundingClientRect = () =>
    ({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      toJSON: () => ({}),
    }) as DOMRect;
  Element.prototype.scrollIntoView = jest.fn();
  // jsdom ships without structuredClone, which the document loader uses.
  (globalThis as { structuredClone?: unknown }).structuredClone = (
    v: unknown
  ) => JSON.parse(JSON.stringify(v));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.restoreAllMocks();
});

const wait = (ms: number) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

const mount = async () => {
  await act(async () => {
    root.render(h(V3PortalScope, null, h(PageWorkspace, { pageId: "p1" })));
  });
  await wait(60);
};

const editorOf = () =>
  (
    host.querySelector(".needt-page-editor") as
      | (HTMLElement & { editor: Editor })
      | null
  )?.editor as Editor;

const menu = () => document.querySelector('[aria-label="Page commands"]');
const key = (editor: Editor, init: KeyboardEventInit) =>
  act(async () => {
    editor.view.dom.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })
    );
  });

describe("the slash menu", () => {
  it("opens after a word, not only in an empty block", async () => {
    await mount();
    const editor = editorOf();
    await act(async () => {
      editor.commands.insertContent("hello /");
    });
    expect(menu()).not.toBeNull();
    expect(menu()!.textContent).toContain("Heading 1");
  });

  it("does not open inside a word or a web address", async () => {
    await mount();
    const editor = editorOf();
    await act(async () => {
      editor.commands.insertContent("see https://example.com/");
    });
    expect(menu()).toBeNull();
  });

  it("says when nothing matches, and Enter then stays an ordinary Enter", async () => {
    await mount();
    const editor = editorOf();
    await act(async () => {
      editor.commands.insertContent("/qqq");
    });
    expect(menu()?.textContent).toContain("No blocks match");
    await key(editor, { key: "Enter" });
    expect(menu()).toBeNull();
    expect(editor.getText()).toContain("/qqq");
  });

  it("Escape closes the menu and takes the typed /word out of the text", async () => {
    await mount();
    const editor = editorOf();
    await act(async () => {
      editor.commands.insertContent("Plan /");
    });
    expect(menu()).not.toBeNull();
    await key(editor, { key: "Escape" });
    expect(menu()).toBeNull();
    expect(editor.getText()).toBe("Plan ");
    await act(async () => {
      editor.commands.insertContent("/hea");
    });
    await key(editor, { key: "Escape" });
    expect(editor.getText()).toBe("Plan ");
  });

  it("replaces only the typed /word with the chosen block", async () => {
    await mount();
    const editor = editorOf();
    await act(async () => {
      editor.commands.insertContent("Plan /head");
    });
    await key(editor, { key: "Enter" });
    const first = (editor.getJSON() as JSONContent).content?.[0];
    expect(first?.type).toBe("heading");
    expect(first?.content?.[0].text).toBe("Plan ");
  });
});

describe("a link on selected text", () => {
  it("Mod+K asks for an address and wraps the selected text", async () => {
    await mount();
    const editor = editorOf();
    await act(async () => {
      editor.commands.insertContent("read the docs now");
      editor.commands.setTextSelection({ from: 10, to: 14 });
    });
    await key(editor, { key: "k", metaKey: true });
    const input = document.getElementById(
      "page-link-href"
    ) as HTMLInputElement | null;
    expect(input).not.toBeNull();

    const set = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!;
    await act(async () => {
      set.call(input, "example.com");
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      input!.form!.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true })
      );
    });
    const text = (editor.getJSON() as JSONContent).content?.[0].content ?? [];
    const linked = text.find((node) =>
      node.marks?.some((mark) => mark.type === "link")
    );
    expect(linked?.text).toBe("docs");
    expect(linked?.marks?.[0].attrs?.href).toBe("https://example.com");
    // It is a mark on the words, not a separate block.
    expect(
      editor.getJSON().content?.some((n) => n.type === "needtPageBlock")
    ).toBe(false);
  });

  it("refuses an unsafe address and leaves the text alone", async () => {
    await mount();
    const editor = editorOf();
    await act(async () => {
      editor.commands.insertContent("click here");
      editor.commands.setTextSelection({ from: 1, to: 6 });
    });
    await key(editor, { key: "k", ctrlKey: true });
    const input = document.getElementById("page-link-href") as HTMLInputElement;
    const set = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!;
    await act(async () => {
      set.call(input, "javascript:alert(1)");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      input.form!.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true })
      );
    });
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    expect(JSON.stringify(editor.getJSON())).not.toContain('"link"');
  });

  it("leaves Mod+K to the palette when nothing is selected", async () => {
    await mount();
    const editor = editorOf();
    await act(async () => {
      editor.commands.insertContent("plain");
    });
    const event = new KeyboardEvent("keydown", {
      key: "k",
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      editor.view.dom.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(false);
    expect(document.getElementById("page-link-href")).toBeNull();
  });
});

describe("images pasted into the page", () => {
  it("uploads through the page assets route and inserts an image block", async () => {
    await mount();
    const editor = editorOf();
    const file = new File(["png"], "image.png", { type: "image/png" });
    const preventDefault = jest.fn();
    let handled: unknown;
    await act(async () => {
      handled = editor.view.someProp("handlePaste", (f) =>
        f(
          editor.view,
          {
            clipboardData: { files: [file], items: [] },
            preventDefault,
          } as never,
          null as never
        )
      );
    });
    await wait(30);
    expect(handled).toBe(true);
    expect(preventDefault).toHaveBeenCalled();
    expect(uploads).toBe(1);
    const block = editor
      .getJSON()
      .content?.find((node) => node.type === "needtPageBlock");
    expect(block?.attrs?.kind).toBe("IMAGE");
    expect(JSON.parse(String(block?.attrs?.data))).toMatchObject({
      url: "/api/pages/p1/assets/a1",
      assetId: "a1",
    });
  });

  it("lets text and non-image files paste as before", async () => {
    await mount();
    const editor = editorOf();
    const handled = editor.view.someProp("handlePaste", (f) =>
      f(
        editor.view,
        {
          clipboardData: {
            files: [new File(["x"], "a.pdf", { type: "application/pdf" })],
            items: [],
            getData: () => "",
          },
          preventDefault: jest.fn(),
        } as never,
        null as never
      )
    );
    expect(handled).toBeFalsy();
    expect(uploads).toBe(0);
  });
});

describe("opening a block by its link", () => {
  it("scrolls to the block named in the address and marks it", async () => {
    loaded = page([paragraph("blk-1", "First"), paragraph("blk-2", "Second")]);
    window.history.replaceState(null, "", "/pages/p1#blk-2");
    await mount();
    await wait(200);
    const marked = host.querySelectorAll("[data-block-flash]");
    expect(marked).toHaveLength(1);
    expect(marked[0].textContent).toBe("Second");
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it("does nothing for an address with no such block", async () => {
    loaded = page([paragraph("blk-1", "First")]);
    window.history.replaceState(null, "", "/pages/p1#nope");
    await mount();
    await wait(100);
    expect(host.querySelectorAll("[data-block-flash]")).toHaveLength(0);
  });
});

describe("Callout, Toggle and Columns from the slash menu", () => {
  it("Toggle goes in as a real toggle with the caret in its title", async () => {
    await mount();
    const editor = editorOf();
    await act(async () => {
      editor.commands.insertContent("/toggle");
    });
    await key(editor, { key: "Enter" });
    expect(host.querySelector(".needt-toggle")).not.toBeNull();
    // No dialog asking for text first, and typing goes into the title.
    expect(document.getElementById("page-block-value")).toBeNull();
    await act(async () => {
      editor.commands.insertContent("Details");
    });
    const first = (editor.getJSON() as JSONContent).content?.[0];
    expect(first?.type).toBe("needtToggle");
    expect(first?.content?.[0].content?.[0].text).toBe("Details");
    // The toggle has an id like every other block.
    expect(typeof first?.attrs?.blockId).toBe("string");
  });

  it("Callout and Columns go in empty and typeable", async () => {
    await mount();
    const editor = editorOf();
    await act(async () => {
      editor.commands.insertContent("/callout");
    });
    await key(editor, { key: "Enter" });
    await act(async () => {
      editor.commands.insertContent("Heads up");
    });
    await act(async () => {
      editor.commands.focus("end");
      editor.commands.insertContent("/split");
    });
    await key(editor, { key: "Enter" });
    await act(async () => {
      editor.commands.insertContent("Left");
    });
    const types = (editor.getJSON() as JSONContent).content?.map((n) => n.type);
    expect(types).toContain("needtCallout");
    expect(types).toContain("needtColumns");
    expect(editor.getText()).toContain("Heads up");
    expect(editor.getText()).toContain("Left");
    expect(host.querySelectorAll(".needt-column")).toHaveLength(2);
  });
});

const pageBlocks = (editor: Editor) =>
  ((editor.getJSON() as JSONContent).content ?? []).filter(
    (node) => node.type === "needtPageBlock"
  );
const blockData = (node: JSONContent) =>
  JSON.parse(String(node.attrs?.data)) as Record<string, string>;
const localToday = () => {
  const now = new Date();
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
};

describe("quick inserts from the slash menu", () => {
  it("/today puts today's date in with no dialog", async () => {
    await mount();
    const editor = editorOf();
    await act(async () => {
      editor.commands.insertContent("/today");
    });
    await key(editor, { key: "Enter" });
    expect(document.getElementById("page-block-value")).toBeNull();
    const blocks = pageBlocks(editor);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].attrs?.kind).toBe("DATE_MENTION");
    expect(blockData(blocks[0]).date).toBe(localToday());
    expect(editor.getText()).not.toContain("/today");
  });

  it("/tomorrow puts in the next day", async () => {
    await mount();
    const editor = editorOf();
    await act(async () => {
      editor.commands.insertContent("/tomorrow");
    });
    await key(editor, { key: "Enter" });
    const [block] = pageBlocks(editor);
    const next = new Date();
    next.setDate(next.getDate() + 1);
    const expected = [
      next.getFullYear(),
      String(next.getMonth() + 1).padStart(2, "0"),
      String(next.getDate()).padStart(2, "0"),
    ].join("-");
    expect(block.attrs?.kind).toBe("DATE_MENTION");
    expect(blockData(block).date).toBe(expected);
  });

  it("/new creates a page under this one and mentions it", async () => {
    await mount();
    const editor = editorOf();
    await act(async () => {
      editor.commands.insertContent("/new");
    });
    await key(editor, { key: "Enter" });
    await wait(20);
    const post = (fetch as jest.Mock).mock.calls.filter(
      ([url, init]) => url === "/api/pages" && init?.method === "POST"
    );
    expect(post).toHaveLength(1);
    expect(JSON.parse(post[0][1].body)).toEqual({
      title: "Untitled",
      parentId: "p1",
    });
    const blocks = pageBlocks(editor);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].attrs?.kind).toBe("PAGE_MENTION");
    expect(blockData(blocks[0])).toMatchObject({
      pageId: "p-new",
      title: "Untitled",
      url: "/pages/p-new",
    });
    expect(editor.getText()).not.toContain("/new");
  });

  it("says so when the page cannot be created, and leaves no mention", async () => {
    createFails = true;
    await mount();
    const editor = editorOf();
    await act(async () => {
      editor.commands.insertContent("/new");
    });
    await key(editor, { key: "Enter" });
    await wait(20);
    const { notify } = jest.requireMock("@/lib/notifications") as {
      notify: { error: jest.Mock };
    };
    expect(notify.error).toHaveBeenCalledWith("Could not create the page.");
    expect(pageBlocks(editor)).toHaveLength(0);
  });
});

describe("a page saved with the old atoms", () => {
  it("opens with editable Callout, Toggle and Columns", async () => {
    loaded = page(LEGACY_PAGE_BLOCKS as never);
    await mount();
    const editor = editorOf();
    expect(
      host.querySelector(".needt-callout .needt-callout-body")?.textContent
    ).toBe("Ship on the 26th");
    expect(host.querySelector(".needt-toggle")).not.toBeNull();
    expect(host.querySelectorAll(".needt-column")).toHaveLength(2);
    // The link block, which was not part of this change, is still an atom.
    expect(host.querySelector('[data-needt-page-block="LINK"]')).not.toBeNull();
    // And the callout takes an edit.
    await act(async () => {
      editor.commands.setTextSelection(3);
      editor.commands.insertContent("!");
    });
    expect(host.querySelector(".needt-callout-body")?.textContent).toContain(
      "!"
    );
  });
});

describe("the table bar", () => {
  it("shows its actions while the caret is in a table and runs them", async () => {
    await mount();
    const editor = editorOf();
    await act(async () => {
      editor.commands.insertTable({ rows: 2, cols: 2, withHeaderRow: true });
      editor.commands.setTextSelection(3);
    });
    await wait(60);
    const bar = document.querySelector('[aria-label="Table actions"]');
    expect(bar).not.toBeNull();
    const labels = Array.from(bar!.querySelectorAll("button")).map((b) =>
      b.getAttribute("aria-label")
    );
    expect(labels).toEqual(
      expect.arrayContaining([
        "Add row below",
        "Add column right",
        "Delete table",
        "Header row",
      ])
    );
    expect(
      bar!
        .querySelector('[data-table-action="headerRow"]')!
        .getAttribute("aria-pressed")
    ).toBe("true");
    await act(async () => {
      bar!
        .querySelector<HTMLButtonElement>('[data-table-action="rowBelow"]')!
        .click();
    });
    const rows = (editor.getJSON() as JSONContent).content?.find(
      (n) => n.type === "table"
    )?.content;
    expect(rows).toHaveLength(3);
  });
});

describe("the selection bar: underline, text colour, highlight", () => {
  const bar = () => document.querySelector('[aria-label="Text formatting"]')!;
  const click = async (el: Element | null) => {
    await act(async () => {
      (el as HTMLButtonElement).click();
    });
  };
  const select = async () => {
    await mount();
    const editor = editorOf();
    await act(async () => {
      editor.commands.insertContent("colour this word");
      editor.commands.setTextSelection({ from: 8, to: 12 });
    });
    // The bubble menu shows after its own update delay.
    await wait(400);
    return editor;
  };
  const marksOnSelection = (editor: Editor) =>
    JSON.stringify(
      ((editor.getJSON() as JSONContent).content?.[0].content ?? []).map(
        (n) => [n.text, n.marks?.map((m) => [m.type, m.attrs?.color])]
      )
    );

  it("underlines the selection", async () => {
    const editor = await select();
    await click(bar().querySelector('[aria-label="Underline"]'));
    expect(marksOnSelection(editor)).toContain('"underline"');
  });

  it("opens a swatch row of the document hues and sets a highlight", async () => {
    const editor = await select();
    expect(bar().querySelector('[role="group"]')).toBeNull();
    await click(bar().querySelector('[aria-label="Highlight"]'));
    const row = bar().querySelector('[role="group"][aria-label="Highlight"]');
    expect(row).not.toBeNull();
    const swatches = Array.from(row!.querySelectorAll("[data-swatch]")).map(
      (el) => el.getAttribute("data-swatch")
    );
    expect(swatches).toEqual([
      "none",
      "umber",
      "wine",
      "plum",
      "navy",
      "forest",
    ]);
    await click(row!.querySelector('[data-swatch="wine"]'));
    expect(marksOnSelection(editor)).toContain('["highlight","wine"]');
    // The row closes once a colour is chosen.
    expect(bar().querySelector('[role="group"]')).toBeNull();
  });

  it("sets and clears a text colour", async () => {
    const editor = await select();
    await click(bar().querySelector('[aria-label="Text colour"]'));
    await click(bar().querySelector('[data-swatch="navy"]'));
    expect(marksOnSelection(editor)).toContain('["textColor","navy"]');
    await click(bar().querySelector('[aria-label="Text colour"]'));
    await click(bar().querySelector('[data-swatch="none"]'));
    expect(marksOnSelection(editor)).not.toContain("textColor");
  });
});

describe("Export from Page options", () => {
  const openOptions = async () => {
    await act(async () => {
      document
        .querySelector<HTMLButtonElement>('[aria-label="Page options"]')!
        .dispatchEvent(
          new MouseEvent("pointerdown", { bubbles: true, button: 0 })
        );
      document
        .querySelector<HTMLButtonElement>('[aria-label="Page options"]')!
        .click();
    });
    await wait(30);
  };
  const item = (label: string) =>
    Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => b.textContent?.trim() === label
    );
  const readBlob = (blob: Blob) =>
    new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(blob);
    });

  it("downloads the page as Markdown, unsaved text included", async () => {
    loaded = page([paragraph("blk-1", "Saved text")]);
    await mount();
    const editor = editorOf();
    await act(async () => {
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      editor.commands.insertContent(" and typed text");
    });
    let blob: Blob | null = null;
    URL.createObjectURL = jest.fn((b: Blob) => {
      blob = b;
      return "blob:x";
    }) as never;
    URL.revokeObjectURL = jest.fn();
    const downloads: string[] = [];
    jest
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        downloads.push(this.download);
      });

    await openOptions();
    expect(item("Export as Markdown")).toBeDefined();
    await act(async () => {
      item("Export as Markdown")!.click();
    });

    expect(downloads).toEqual(["Notes.md"]);
    expect(await readBlob(blob!)).toBe(
      "# Notes\n\nSaved text and typed text\n"
    );
  });

  it("opens the print dialog for the sheet alone, then lets the page back", async () => {
    await mount();
    const frame = document.createElement("div");
    frame.className = "needt-v3";
    const sheet = document.createElement("div");
    sheet.setAttribute("data-doc-sheet", "");
    frame.appendChild(sheet);
    document.body.appendChild(frame);
    const printing: boolean[] = [];
    window.print = jest.fn(() => {
      printing.push(frame.hasAttribute("data-printing"));
    });

    await openOptions();
    await act(async () => {
      item("Export as PDF")!.click();
    });
    expect(window.print).toHaveBeenCalledTimes(1);
    expect(printing).toEqual([true]);
    expect(frame.hasAttribute("data-printing")).toBe(true);
    window.dispatchEvent(new Event("afterprint"));
    expect(frame.hasAttribute("data-printing")).toBe(false);
    frame.remove();
  });
});
