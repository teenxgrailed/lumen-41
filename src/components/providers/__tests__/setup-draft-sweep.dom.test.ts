/**
 * @jest-environment jsdom
 *
 * Unfinished setup answers do not stay in a browser whose owner never came
 * back to the setup, nor after somebody has an account.
 */
import { act, createElement as h } from "react";

import { type Root, createRoot } from "react-dom/client";

import { useAppSession } from "@/components/providers/app-session-context";

import { SetupDraftSweep } from "../SetupDraftSweep";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("@/components/providers/app-session-context", () => ({
  useAppSession: jest.fn(),
}));

const VISITOR = "ob3-draft-visitor";
const OWNED = "ob3-draft-owned";
const keep = (key: string, expires: unknown) =>
  localStorage.setItem(key, JSON.stringify({ a: { name: "Anna" }, expires }));
const kept = () =>
  [VISITOR, OWNED].map((k) => localStorage.getItem(k) !== null);

let root: Root;
const open = (status: string) => {
  jest.mocked(useAppSession).mockReturnValue({ status } as never);
  return act(async () => root.render(h(SetupDraftSweep)));
};

beforeEach(() => {
  localStorage.clear();
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(() => root.unmount()));

it("deletes what is older than a day on any page, signed in or not", async () => {
  for (const status of ["loading", "unauthenticated", "authenticated"]) {
    keep(VISITOR, Date.now() - 1);
    keep(OWNED, Date.now() - 1);
    await open(status);
    expect(kept()).toEqual([false, false]);
  }
});

it("keeps what can still be used", async () => {
  keep(VISITOR, Date.now() + 60_000);
  keep(OWNED, Date.now() + 60_000);
  await open("unauthenticated");
  expect(kept()).toEqual([true, true]);
});

it("deletes a copy it cannot read", async () => {
  localStorage.setItem(VISITOR, "{");
  keep(OWNED, "soon");
  await open("loading");
  expect(kept()).toEqual([false, false]);
});

/* Password, emailed code and Google all end here: a session on the next page,
   whichever page that is. */
it("an account ends the visitor's copy at once, and leaves the account's", async () => {
  keep(VISITOR, Date.now() + 60_000);
  keep(OWNED, Date.now() + 60_000);
  await open("loading");
  expect(kept()).toEqual([true, true]);
  await open("authenticated");
  expect(kept()).toEqual([false, true]);
});
