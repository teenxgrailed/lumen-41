import { useCallback, useContext, useSyncExternalStore } from "react";

import {
  type Mutation,
  QueryClientContext,
  useQueryClient,
} from "@tanstack/react-query";

function failedAfterLastSuccess<
  M extends { state: Pick<Mutation["state"], "status" | "submittedAt"> },
>(all: M[]) {
  let lastOk = 0;
  for (const m of all) {
    if (m.state.status === "success")
      lastOk = Math.max(lastOk, m.state.submittedAt);
  }
  return all.filter(
    (m) => m.state.status === "error" && m.state.submittedAt > lastOk
  );
}

/**
 * TanStack Query's mutation state for the sync status: how many are in flight
 * and how many failed with nothing newer succeeding after them.
 */
export function useMutationHealth() {
  const client = useQueryClient();
  const cache = client.getMutationCache();
  const read = useCallback(() => {
    const all = cache.getAll();
    const pending = all.filter((m) => m.state.status === "pending");
    return `${pending.length}:${failedAfterLastSuccess(all).length}`;
  }, [cache]);
  const key = useSyncExternalStore(
    (l) => cache.subscribe(l),
    read,
    () => "0:0"
  );
  const [mutating, failedMutations] = key.split(":").map(Number);
  const retry = useCallback(() => {
    for (const m of failedAfterLastSuccess(cache.getAll())) {
      void m.execute(m.state.variables).catch(() => undefined);
    }
  }, [cache]);
  return { mutating, failedMutations, retry };
}

/**
 * Writes waiting for the network in this tab alone. Nothing stores them, so a
 * reload or a closed tab loses them; only the offline worker's queue and a
 * document's own draft outlive the page. Zero where there is no query client.
 */
export function useHeldInTab() {
  const cache = useContext(QueryClientContext)?.getMutationCache();
  return useSyncExternalStore(
    useCallback(
      (l: () => void) => cache?.subscribe(l) ?? (() => undefined),
      [cache]
    ),
    () => cache?.getAll().filter((m) => m.state.isPaused).length ?? 0,
    () => 0
  );
}
