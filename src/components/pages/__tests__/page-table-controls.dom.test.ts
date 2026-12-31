/**
 * @jest-environment jsdom
 *
 * The layer over the editor: handles only with a pointer that can hover, the
 * "+" edges, and the menus the table bar and the keyboard open.
 */
import { Fragment, act, createElement } from "react";

import { Editor } from "@tiptap/core";
import Collaboration from "@tiptap/extension-collaboration";
import { type Root, createRoot } from "react-dom/client";
import * as Y from "yjs";

import { runTableAction } from "@/components/pages/page-table";
import { TableControls } from "@/components/pages/table/TableControls";

import { pageEditorExtensions } from "@/lib/pages/page-editor-schema";

// lucide-react ships ESM only, which Jest does not read; the glyphs do not
// matter here.
jest.mock(
  "lucide-react",
  () =>
    new Proxy({ __esModule: true }, { get: (t, k) => k in t || (() => null) })
);

// The real picker reads the user's settings; a button stands in for it.
jest.mock("@/components/ui/date-picker", () => ({
  DatePicker: () =>
    jest.requireActual("react").createElement("button", { type: "button" }),
}));

let editor: Editor;
let root: Root;
let finePointer = true;

beforeAll(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});
beforeEach(() => {
  finePointer = true;
  window.matchMedia = ((query: string) => ({
    matches: query.includes("hover") && finePointer,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView = () => {};
  window.scrollBy = () => {};
  // jsdom has no layout; ProseMirror asks a range where it is when focusing.
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  jest
    .spyOn(window, "requestAnimationFrame")
    .mockImplementation((run) => window.setTimeout(() => run(0), 0));
  jest
    .spyOn(window, "cancelAnimationFrame")
    .mockImplementation((id) => window.clearTimeout(id));
});
afterEach(() => {
  act(() => root.unmount());
  editor.destroy();
  document.body.innerHTML = "";
  jest.restoreAllMocks();
});

const frames = () =>
  act(() => new Promise<void>((done) => setTimeout(done, 20)));

/** The editor and the controls side by side, as the page lays them out. */
const TABLE =
  "<table><tr><th>Item</th><th>Price</th></tr><tr><td>Jacket</td><td>45</td></tr><tr><td>Cap</td><td>15</td></tr></table>";

async function mount(content = TABLE, shared?: Y.Doc) {
  const host = document.createElement("main");
  document.body.appendChild(host);
  const element = document.createElement("div");
  editor = new Editor({
    element,
    extensions: shared
      ? [...pageEditorExtensions, Collaboration.configure({ document: shared })]
      : pageEditorExtensions,
    content: shared ? undefined : content,
  });
  await act(async () => {
    root = createRoot(host);
    root.render(
      createElement(
        Fragment,
        null,
        createElement("div", {
          ref: (slot: HTMLElement | null) => {
            slot?.appendChild(element);
          },
        }),
        createElement(TableControls, { editor })
      )
    );
  });
  await frames();
}

const byLabel = (label: string) =>
  document.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const firstColumn = () =>
  Array.from(
    editor.view.dom.querySelectorAll("tr > :first-child"),
    (cell) => cell.textContent
  );

const hoverFirstBodyRow = async () => {
  editor.view.dom
    .querySelector("td")!
    .dispatchEvent(new MouseEvent("pointermove", { bubbles: true }));
  await frames();
};

it("shows handles and + edges under a mouse, and + adds at the end", async () => {
  await mount();
  await hoverFirstBodyRow();
  expect(document.querySelectorAll(".needt-table-handle")).toHaveLength(2);
  await act(async () => byLabel("Add row")!.click());
  await frames();
  expect(firstColumn()).toEqual(["Item", "Jacket", "Cap", ""]);
});

it.each(["Add row", "Add column"])(
  "gives the focus back to the page after %s, so undo works",
  async (label) => {
    await mount();
    await hoverFirstBodyRow();
    const button = byLabel(label)!;
    button.focus();
    expect(document.activeElement).toBe(button);
    await act(async () => button.click());
    expect(document.activeElement).toBe(editor.view.dom);
  }
);

it("draws no handles where the pointer cannot hover", async () => {
  finePointer = false;
  await mount();
  await hoverFirstBodyRow();
  expect(document.querySelector(".needt-table-handle")).toBeNull();
  expect(document.querySelector(".needt-table-add")).toBeNull();
});

it("opens the column menu asked for by the table bar", async () => {
  await mount();
  editor.commands.setTextSelection(4);
  await act(async () => {
    runTableAction(editor, "columnMenu");
  });
  await frames();
  const items = Array.from(
    document.querySelectorAll('[role="menuitemradio"]'),
    (item) => item.textContent
  );
  expect(items).toEqual([
    "Text",
    "Number",
    "Label",
    "Checkbox",
    "Date",
    "Link",
  ]);
  await act(async () => {
    document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')[1].click();
  });
  await frames();
  expect(editor.getHTML()).toContain('data-col-type="number"');
});

it("keeps the date picker while somebody types above the table", async () => {
  const mine = new Y.Doc();
  await mount(TABLE, mine);
  await act(async () => {
    editor.commands.setContent(
      '<p data-block-id="a">Above</p><table data-block-id="b"><tr><th data-col-type="date">Listed</th></tr><tr><td>2026-12-29</td></tr></table>'
    );
  });
  await frames();
  await act(async () => {
    editor.view.dom.querySelector<HTMLElement>(".needt-cell-date")!.click();
  });
  await frames();
  const picker = document.querySelector(".needt-table-date-anchor");
  expect(picker).not.toBeNull();

  const theirs = new Y.Doc();
  Y.applyUpdate(theirs, Y.encodeStateAsUpdate(mine));
  const above = theirs.getXmlFragment("default").get(0) as Y.XmlElement;
  (above.get(0) as Y.XmlText).insert(0, "Typed ");
  await act(async () => {
    Y.applyUpdate(
      mine,
      Y.encodeStateAsUpdate(theirs, Y.encodeStateVector(mine))
    );
  });
  await frames();
  expect(editor.state.doc.firstChild!.textContent).toBe("Typed Above");
  expect(document.querySelector(".needt-table-date-anchor")).toBe(picker);
});
