/**
 * @jest-environment jsdom
 *
 * A two-detent sheet opens at the lower one, so its bottom is below the screen
 * and the footer has to ride up. The phone mail reader is mounted shut with no
 * footer (there is no message yet): the footer that arrives with the message
 * must ride up all the same, not wait for a drag.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { PkSheet } from "..";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}

let frame: HTMLDivElement;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  jest.useFakeTimers();
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      addEventListener() {},
      removeEventListener() {},
    }),
  });
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = RO;
  // an 844 px screen; the sheet is as tall as its higher detent
  jest
    .spyOn(Element.prototype, "clientHeight", "get")
    .mockImplementation(() => 844);
  jest
    .spyOn(HTMLElement.prototype, "offsetHeight", "get")
    .mockImplementation(() => 776);
  frame = document.createElement("div");
  frame.className = "needt-v3";
  host = document.createElement("div");
  frame.appendChild(host);
  document.body.appendChild(frame);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  frame.remove();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

function mount(open: boolean, withFooter: boolean) {
  act(() =>
    root.render(
      h(
        PkSheet,
        {
          open,
          detents: [0.6, 0.92],
          label: "Thread",
          footer: withFooter ? h("button", null, "Reply") : undefined,
        },
        h("p", null, "body")
      )
    )
  );
  act(() => {
    jest.advanceTimersByTime(900);
  });
}

it("pins a footer that arrives as the sheet opens", () => {
  mount(false, false);
  mount(true, true);
  const foot = host.querySelector<HTMLElement>(".pk-sheet-foot")!;
  // (0.92 - 0.6) * 844
  expect(foot.style.transform).toBe("translate3d(0,-270.1px,0)");
  expect(foot.classList.contains("is-pinned")).toBe(true);
});
