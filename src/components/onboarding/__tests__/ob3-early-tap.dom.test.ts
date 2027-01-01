/**
 * @jest-environment jsdom
 */
import { EARLY_TAP_SCRIPT, takeEarlyTap } from "../ob3-early-tap";

const script = () => {
  (window as { __ob3Tap?: number }).__ob3Tap = undefined;
  new Function(EARLY_TAP_SCRIPT)();
};

beforeEach(() => {
  document.body.innerHTML =
    '<button class="ob3-cta"><span>Get started</span></button><a href="#x">Other</a>';
});

it("keeps a tap made before the flow could answer, and gives it once", () => {
  script();
  document.querySelector("span")!.click();
  expect(takeEarlyTap()).toBe(true);
  expect(takeEarlyTap()).toBe(false);
});

it("a tap elsewhere, or after the flow took over, is not one", () => {
  script();
  document.querySelector("a")!.click();
  expect(takeEarlyTap()).toBe(false);
  document.querySelector("span")!.click();
  expect(takeEarlyTap()).toBe(false);
});
