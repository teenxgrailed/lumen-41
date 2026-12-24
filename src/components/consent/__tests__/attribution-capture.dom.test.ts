/**
 * @jest-environment jsdom
 *
 * With first touch off (as shipped) the tags cookie behaves exactly as before:
 * only after Accept, only `utm_*`, the latest link wins, no referring host.
 * The first block uses nothing new, so it also passes on the old component.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { AttributionCapture } from "../AttributionCapture";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

const tags = () =>
  document.cookie
    .split("; ")
    .find((part) => part.startsWith("needt_utm="))
    ?.slice("needt_utm=".length);

function visit(search: string, referrer = "") {
  window.history.replaceState(null, "", `/${search}`);
  Object.defineProperty(document, "referrer", {
    configurable: true,
    get: () => referrer,
  });
  act(() => root.unmount());
  root = createRoot(host);
  act(() => root.render(h(AttributionCapture)));
}

beforeEach(() => {
  document.cookie = "needt_utm=; Max-Age=0; Path=/";
  document.cookie = "needt_consent=; Max-Age=0; Path=/";
  host = document.createElement("div");
  root = createRoot(host);
});

afterEach(() => act(() => root.unmount()));

describe("off: the same as before", () => {
  it("writes nothing without Accept", () => {
    visit("?utm_source=a&ref_host=t.co", "https://reddit.com/r/x");
    expect(tags()).toBeUndefined();
  });

  it("keeps the latest tags after Accept", () => {
    document.cookie = "needt_consent=accepted; Path=/";
    visit("?utm_source=first");
    expect(tags()).toBe("utm_source%3Dfirst");
    visit("?utm_source=second");
    expect(tags()).toBe("utm_source%3Dsecond");
  });

  it("keeps no referring host, from the referrer or the address", () => {
    document.cookie = "needt_consent=accepted; Path=/";
    visit("?ref_host=t.co", "https://reddit.com/r/x");
    expect(tags()).toBeUndefined();
  });
});
