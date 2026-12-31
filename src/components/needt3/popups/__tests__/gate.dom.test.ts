/**
 * @jest-environment jsdom
 *
 * canShowPopup on the phone: shut sheets stay mounted as inert dialogs (so
 * they can slide back) and must not block a popup; an open one still does.
 */
import { POPUP_SESSION_MS, canShowPopup, markPopupShown } from "../gate";

afterEach(() => {
  document.body.innerHTML = "";
  window.sessionStorage.clear();
});

function dialog(inert: boolean) {
  const layer = document.createElement("div");
  if (inert) layer.setAttribute("inert", "");
  const el = document.createElement("div");
  el.setAttribute("role", "dialog");
  layer.appendChild(el);
  document.body.appendChild(layer);
}

describe("canShowPopup and dialogs", () => {
  it("is free with no dialog", () => {
    expect(canShowPopup()).toBe(true);
  });

  it("ignores a shut sheet that stays mounted inert", () => {
    dialog(true);
    expect(canShowPopup()).toBe(true);
  });

  it("is blocked by an open dialog", () => {
    dialog(false);
    expect(canShowPopup()).toBe(false);
  });
});

describe("one popup per session", () => {
  afterEach(() => jest.useRealTimers());

  it("holds after a show and ends after some hours in an app left open", () => {
    jest.useFakeTimers();
    markPopupShown();
    expect(canShowPopup()).toBe(false);
    jest.advanceTimersByTime(POPUP_SESSION_MS - 1000);
    expect(canShowPopup()).toBe(false);
    jest.advanceTimersByTime(2000);
    expect(canShowPopup()).toBe(true);
  });
});
