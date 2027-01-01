/**
 * @jest-environment jsdom
 *
 * A kept copy of the `/start` answers is good for 24 hours from the first
 * write. The flow writes it again every time it restores it, and that must not
 * move the end.
 */
import { startingAnswers } from "@/lib/onboarding/answers";

import { readOwnedDraft, writeOwnedDraft } from "../ob3-owned-draft";
import { readVisitorDraft, writeVisitorDraft } from "../ob3-visitor-draft";

const HOUR = 60 * 60 * 1000;
const START = Date.UTC(2027, 0, 1, 9);
const at = (ms: number) => jest.setSystemTime(START + ms);

const a = { ...startingAnswers(), name: "Sam" };

beforeEach(() => {
  jest.useFakeTimers();
  localStorage.clear();
  at(0);
});
afterEach(() => jest.useRealTimers());

it("ends a visitor's copy 24 hours after the first write", () => {
  writeVisitorDraft({ a, step: "name" });

  at(HOUR);
  expect(readVisitorDraft()?.a.name).toBe("Sam");
  writeVisitorDraft({ a, step: "name" });

  at(23 * HOUR);
  expect(readVisitorDraft()?.a.name).toBe("Sam");
  writeVisitorDraft({ a, step: "name" });

  at(24 * HOUR + 60_000);
  expect(readVisitorDraft()).toBeNull();
});

it("starts a new day once the old copy has ended", () => {
  writeVisitorDraft({ a, step: "name" });
  at(25 * HOUR);
  writeVisitorDraft({ a, step: "name" });
  at(48 * HOUR);
  expect(readVisitorDraft()?.a.name).toBe("Sam");
});

it("ends an account's copy 24 hours after its first write", () => {
  writeOwnedDraft("sam@example.com", { a });
  at(23 * HOUR);
  writeOwnedDraft("Sam@Example.com", { a });
  at(24 * HOUR + 60_000);
  expect(readOwnedDraft("sam@example.com")).toBeNull();
});

it("gives another account its own 24 hours", () => {
  writeOwnedDraft("sam@example.com", { a });
  at(23 * HOUR);
  writeOwnedDraft("kim@example.com", { a });
  at(30 * HOUR);
  expect(readOwnedDraft("kim@example.com")).not.toBeNull();
});
