import { useQuery } from "@tanstack/react-query";

import { NO_TRIAL_DATA, type ProTrial } from "@/lib/needt3/charge-words";
import { qk } from "@/lib/needt3/query-keys";

import { fetchJson } from "./core";

/**
 * Creem's free days on Pro monthly and yearly (`GET /api/billing/checkout`,
 * the same answer onboarding reads); unknown until read and while checkout is
 * closed.
 */
export function useProTrial(enabled = true): ProTrial {
  const query = useQuery({
    queryKey: qk.proTrial(),
    queryFn: () => fetchJson<{ trialDays?: ProTrial }>("/api/billing/checkout"),
    enabled,
    staleTime: 10 * 60_000,
    retry: false,
  });
  return query.data?.trialDays ?? NO_TRIAL_DATA;
}
