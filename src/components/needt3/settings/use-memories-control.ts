"use client";

import { useState } from "react";

import { useMemories, useMemoryActions } from "@/lib/needt3/hooks/memories";
import { notify } from "@/lib/notifications";

export {
  SOURCE_LABEL,
  memoryCaption,
  memoryDay,
  memorySourceLabel,
} from "./memory-labels";

const fail = (error: unknown) =>
  notify.error(
    error instanceof Error ? error.message : "Could not save that change."
  );

/**
 * The behaviour of Settings, Memories, shared by the desktop group and the
 * phone one: the switch (asking keep or delete when it is turned off with
 * memories on the list), inline edit, delete and Forget all.
 */
export function useMemoriesControl() {
  const state = useMemories();
  const { setEnabled, setShowAi, edit, forget } = useMemoryActions();
  const [asking, setAsking] = useState(false);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(
    null
  );

  const enabled = state.data?.enabled === true;
  const all = state.data?.memories ?? [];
  // "Show AI notes and memory": off, the list stays out of sight (still stored,
  // still readable through the API); on, it is listed muted with an AI mark.
  const showAi = state.data?.showAi === true;
  const memories = showAi ? all : [];

  const turn = (on: boolean) => {
    if (!on && all.length > 0) {
      setAsking(true);
      return;
    }
    setEnabled.mutate({ enabled: on }, { onError: fail });
  };
  const turnOff = (keep: boolean) => {
    setAsking(false);
    setEnabled.mutate(
      { enabled: false, memories: keep ? "keep" : "delete" },
      { onError: fail }
    );
  };
  const save = () => {
    if (!editing) return;
    const text = editing.text.trim();
    if (text.length < 3) return;
    edit.mutate(
      { memoryId: editing.id, content: text },
      { onSuccess: () => setEditing(null), onError: fail }
    );
  };
  const remove = (memoryId: string) =>
    forget.mutate({ memoryId }, { onError: fail });
  const forgetAll = () => forget.mutate({ all: true }, { onError: fail });

  return {
    loaded: !!state.data,
    enabled,
    showAi,
    /** Every memory there is, shown or not. */
    total: all.length,
    memories,
    switchingShowAi: setShowAi.isPending,
    turnShowAi: (on: boolean) =>
      setShowAi.mutate(on, {
        onError: fail,
      }),
    switching: setEnabled.isPending,
    forgetting: forget.isPending,
    saving: edit.isPending,
    asking,
    cancelAsking: () => setAsking(false),
    editing,
    setEditing,
    turn,
    turnOff,
    save,
    remove,
    forgetAll,
  };
}
