"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type {
  BlockingAccessState,
  BlockingProfileView,
  BlockingWrite,
} from "@/lib/needt3/blocking";
import { qk } from "@/lib/needt3/query-keys";
import { notify } from "@/lib/notifications";

import { fetchJson, sendJson } from "./core";

const PROFILES = "/api/blocking/profiles";

/** Whether this person sees blocking at all. Unknown and failed read "off". */
export function useBlockingAccess(): BlockingAccessState {
  const query = useQuery({
    queryKey: qk.blockingAccess(),
    queryFn: () =>
      fetchJson<{ state: BlockingAccessState }>("/api/blocking/access"),
    staleTime: 5 * 60_000,
    retry: false,
  });
  return query.data?.state ?? "off";
}

export function useBlockingProfiles(enabled: boolean) {
  return useQuery({
    queryKey: qk.blockingProfiles(),
    queryFn: async () =>
      (await fetchJson<{ profiles: BlockingProfileView[] }>(PROFILES)).profiles,
    enabled,
    retry: 1,
  });
}

/** Create, change and remove. A failure keeps the screen and says why. */
export function useBlockingActions() {
  const qc = useQueryClient();
  const refresh = () =>
    qc.invalidateQueries({ queryKey: qk.blockingProfiles() });
  const failed = (what: string) => (error: Error) =>
    void notify.error(`Could not ${what}`, { description: error.message });

  const save = useMutation({
    mutationFn: ({ id, draft }: { id?: string; draft: BlockingWrite }) =>
      sendJson<{ profile: BlockingProfileView }>(
        id ? `${PROFILES}/${id}` : PROFILES,
        id ? "PATCH" : "POST",
        draft
      ),
    retry: false,
    onSuccess: refresh,
    onError: failed("save the profile"),
  });

  const setEnabled = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      sendJson(`${PROFILES}/${id}`, "PATCH", { enabled }),
    retry: false,
    onMutate: async ({ id, enabled }) => {
      await qc.cancelQueries({ queryKey: qk.blockingProfiles() });
      qc.setQueryData<BlockingProfileView[]>(qk.blockingProfiles(), (list) =>
        list?.map((p) => (p.id === id ? { ...p, enabled } : p))
      );
    },
    onError: failed("change the profile"),
    onSettled: refresh,
  });

  const remove = useMutation({
    mutationFn: (id: string) => sendJson(`${PROFILES}/${id}`, "DELETE"),
    retry: false,
    onSuccess: refresh,
    onError: failed("remove the profile"),
  });

  return { save, setEnabled, remove };
}
