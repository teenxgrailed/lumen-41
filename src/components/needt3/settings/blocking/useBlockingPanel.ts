"use client";

import { useRef, useState } from "react";

import { BLOCKING_PROFILES_MAX } from "@/lib/blocking-site";
import {
  type BlockingProfileView,
  type BlockingWrite,
  draftOf,
  hasPreset,
  presetDraft,
} from "@/lib/needt3/blocking";
import {
  useBlockingAccess,
  useBlockingActions,
  useBlockingProfiles,
} from "@/lib/needt3/hooks/blocking";
import { notify } from "@/lib/notifications";

import { useMark } from "../SettingsContext";

export const BLOCKING_COPY = {
  title: "Blocking",
  hint: "Only the Needt browser extension blocks, in the browser where you installed it. The Mac app and iPhone do not block anything.",
  empty: "No profiles yet",
  emptyDesc: "A profile lists sites and says when to block them.",
  connect: "Connect the extension",
  connectDesc: "Make a token in Connections and paste it into the extension.",
  upgrade: "Block sites while you focus, with the browser extension.",
} as const;

/** What both faces of the blocking group share: the data and the one open form. */
export function useBlockingPanel() {
  const mark = useMark();
  const access = useBlockingAccess();
  const query = useBlockingProfiles(access === "on");
  const { save, setEnabled, remove } = useBlockingActions();
  /** The profile being edited, "new" for a new one, or none. */
  const [open, setOpen] = useState<string | null>(null);
  const profiles = query.data;

  // The hooks already tell the person when a write fails; the form stays.
  const write = (vars: { id?: string; draft: BlockingWrite }) =>
    save.mutateAsync(vars).then(
      () => {
        mark();
        return true;
      },
      () => false
    );

  // A second Enter or press lands before `isPending` reaches the screen (and a
  // busy submit button does not stop Enter), so the guard is a ref.
  const sending = useRef(false);
  const writeOnce = (vars: { id?: string; draft: BlockingWrite }) => {
    if (sending.current) return Promise.resolve(false);
    sending.current = true;
    return write(vars).finally(() => {
      sending.current = false;
    });
  };

  return {
    access,
    profiles,
    failed: query.isError && !profiles,
    retry: () => void query.refetch(),
    open,
    toggleOpen: (id: string) => setOpen((was) => (was === id ? null : id)),
    close: () => setOpen(null),
    busy: save.isPending || remove.isPending,
    full: (profiles?.length ?? 0) >= BLOCKING_PROFILES_MAX,
    preset: !!profiles && !hasPreset(profiles),
    addPreset: () => void writeOnce({ draft: presetDraft() }),
    save: (id: string | undefined, draft: BlockingWrite) =>
      void writeOnce({ id, draft }).then((ok) => ok && setOpen(null)),
    setEnabled: (id: string, enabled: boolean) =>
      void setEnabled.mutateAsync({ id, enabled }).then(mark, () => undefined),
    remove: (profile: BlockingProfileView) =>
      void remove.mutateAsync(profile.id).then(
        () => {
          mark();
          setOpen(null);
          notify.success(`Removed ${profile.name}`, {
            action: {
              label: "Undo",
              onClick: () => void write({ draft: draftOf(profile) }),
            },
          });
        },
        () => undefined
      ),
  };
}
