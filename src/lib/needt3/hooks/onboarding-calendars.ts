"use client";

import { useQuery } from "@tanstack/react-query";

import { qk } from "@/lib/needt3/query-keys";
import type { OnboardingAnswers } from "@/lib/onboarding/answers";

import { fetchJson } from "./core";

type Calendars = OnboardingAnswers["calendars"];

const NONE: Calendars = [];

/**
 * The calendars picked in onboarding, from the answers the account saved.
 * Undefined while they load; empty when there are none or the read fails, so
 * nothing waits on them for good.
 */
export function useOnboardingCalendars(): Calendars | undefined {
  const q = useQuery({
    queryKey: qk.onboardingCalendars(),
    queryFn: () =>
      fetchJson<{ answers: OnboardingAnswers | null }>(
        "/api/onboarding/answers"
      ),
    retry: false,
  });
  if (q.isError) return NONE;
  return q.data ? (q.data.answers?.calendars ?? NONE) : undefined;
}
