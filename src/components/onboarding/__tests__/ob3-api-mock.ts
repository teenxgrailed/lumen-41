/**
 * The API stub of the Ob3Flow suites. Its week comes from the real planner, as
 * the server's does. Apart from ob3-harness.ts: a `jest.mock` factory that
 * loaded the flow would go round in a circle.
 */
import type { OnboardingAnswers } from "@/lib/onboarding/answers";
import { planWeek } from "@/lib/onboarding/plan";

export const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** A new person: an empty calendar, planned from now on. */
export const planFor = (answers: OnboardingAnswers) =>
  planWeek({
    answers,
    events: [],
    timeZone: ZONE,
    now: new Date(),
    fromNow: true,
  });

export const apiMock = () => ({
  browserZone: () => "UTC",
  fetchPlan: jest.fn(async (a: OnboardingAnswers) => planFor(a)),
  fetchSavedAnswers: jest.fn(async () => null),
  saveAnswersRemote: jest.fn(async () => undefined),
  commitWeek: jest.fn(() => new Promise(() => undefined)),
  startGift: jest.fn(async () => ({ started: false, used: false })),
  signInProviders: jest.fn(async () => []),
  publicSignupOpen: jest.fn(async () => true),
  registerEmail: jest.fn(async () => undefined),
  confirmAge: jest.fn(async () => undefined),
  emailVerified: jest.fn(async () => false),
  resendVerification: jest.fn(async () => undefined),
});
