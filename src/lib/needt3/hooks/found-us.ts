"use client";

import { useCallback } from "react";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { FoundUsRequest } from "@/lib/found-us";
import { notify } from "@/lib/notifications";

import { fetchJson, sendJson } from "./core";

const API = "/api/account/found-us";
/* Outside `qk.all()`: a task being ticked must not re-ask the server, which
   would answer "already shown" and pull the row from under the person. */
const KEY = ["found-us"] as const;

/** Whether Home asks "Where did you find Needt?", and the three writes. */
export function useFoundUs() {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: KEY,
    queryFn: async () =>
      (await fetchJson<{ ask?: boolean } | undefined>(API))?.ask === true,
    staleTime: Infinity,
    gcTime: Infinity,
    // A failed read just means no row; never an error on Home.
    retry: false,
  });
  const write = useMutation({
    mutationFn: (body: FoundUsRequest) =>
      sendJson<{ ok: true }>(API, "POST", body),
  });
  const { mutate } = write;

  const seen = useCallback(() => mutate({ action: "seen" }), [mutate]);
  /** Skip or an answer: the row leaves at once and comes back if the write fails. */
  const finish = useCallback(
    (body: Exclude<FoundUsRequest, { action: "seen" }>) => {
      qc.setQueryData(KEY, false);
      mutate(body, {
        onError: () => {
          qc.setQueryData(KEY, true);
          notify.error("Could not save that. Try again.");
        },
      });
    },
    [qc, mutate]
  );
  return { ask: query.data === true, seen, finish };
}
