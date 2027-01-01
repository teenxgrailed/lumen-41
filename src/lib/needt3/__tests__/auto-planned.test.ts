/** @jest-environment jsdom */
import { announceAutoPlanned, parseAutoPlanned } from "../auto-planned";

const success = jest.fn();
const error = jest.fn();
jest.mock("@/lib/notifications", () => ({
  notify: {
    success: (...a: unknown[]) => success(...a),
    error: (...a: unknown[]) => error(...a),
  },
}));

beforeEach(() => {
  jest.clearAllMocks();
  window.localStorage.clear();
});

const run = { actionId: "a1", message: "Needt moved 2 tasks" };

it("says a run once, with an Undo for that run", async () => {
  const undo = jest.fn().mockResolvedValue({});
  expect(announceAutoPlanned(run, undo)).toBe(true);
  expect(announceAutoPlanned(run, undo)).toBe(false);
  expect(success).toHaveBeenCalledTimes(1);
  success.mock.calls[0][1].action.onClick();
  expect(undo).toHaveBeenCalledWith("a1");
});

it("says when Undo was refused", async () => {
  announceAutoPlanned(run, () => Promise.reject(new Error("conflict")));
  success.mock.calls[0][1].action.onClick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(error).toHaveBeenCalled();
});

it("says nothing for an empty or broken answer", () => {
  expect(announceAutoPlanned(parseAutoPlanned("nope"), jest.fn())).toBe(false);
  expect(announceAutoPlanned({ actionId: null }, jest.fn())).toBe(false);
});
