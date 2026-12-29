/**
 * @jest-environment jsdom
 *
 * The layer over the editor: handles only with a pointer that can hover, the
 * "+" edges, and the menus the table bar and the keyboard open.
 */
import { Fragment, act, createElement } from "react";

import { Editor } from "@tiptap/core";
import { type Root, createRoot } from "react-dom/client";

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
async function mount() {
  const host = document.createElement("main");
  document.body.appendChild(host);
  const element = document.createElement("div");
  editor = new Editor({
    element,
    extensions: pageEditorExtensions,
    content:
      "<table><tr><th>Item</th><th>Price</th></tr><tr><td>Jacket</td><td>45</td></tr><tr><td>Cap</td><td>15</td></tr></table>",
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
