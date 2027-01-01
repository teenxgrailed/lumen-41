import type { SyncSource } from "./sync-source";

export type SyncKind = "saved" | "syncing" | "offline" | "error";

export interface SyncInput {
  online: boolean;
  /** Writes the offline queue reports; null until the worker has answered. */
  queued: number | null;
  /** Mutations in flight. */
  mutating: number;
  /** Mutations waiting for the network in this tab alone; a reload loses them. */
  held?: number;
  /** Mutations whose last run failed and that nothing newer has replaced. */
  failedMutations: number;
  source: SyncSource | null;
}

export interface SyncView {
  kind: SyncKind;
  /** The short label beside the dot. */
  label: string;
  /** The popover's heading. */
  title: string;
  /** What is waiting, if anything. */
  waiting: string | null;
  /** One sentence for the popover. */
  detail: string;
  retryable: boolean;
}

export function changesLabel(n: number) {
  return `${n} ${n === 1 ? "change" : "changes"}`;
}

/** One answer from the global queue and the open document's provider. */
export function deriveSyncStatus(input: SyncInput): SyncView {
  const { online, queued, mutating, failedMutations, source } = input;
  const held = input.held ?? 0;
  const queuedN = queued && queued > 0 ? queued : 0;
  if (!online) {
    const drafted = source?.save === "offline" || source?.save === "failed";
    // "Kept" is true of the worker's queue and of a document's own draft. A
    // write held by the open tab, or a board's canvas, is neither.
    const kept = queuedN > 0 || Boolean(source?.save);
    const waiting = queuedN + held;
    return {
      kind: "offline",
      label: held
        ? "Offline — keep this tab open"
        : kept
          ? "Offline — changes kept"
          : "Offline",
      title: "Offline",
      waiting: waiting ? `${changesLabel(waiting)} waiting` : null,
      detail: held
        ? "Keep this tab open until you are back online, or changes are lost."
        : drafted
          ? "Draft kept on this device. It syncs when you are back online."
          : kept
            ? "You can keep working. Edits sync when you are back online."
            : "Changes sync when you are back online. Keep this tab open until then.",
      retryable: false,
    };
  }
  if (source?.save === "failed") {
    return {
      kind: "error",
      label: "Not saved",
      title: "Not saved",
      waiting: "Draft kept on this device",
      detail: "The server has not saved your latest edit.",
      retryable: true,
    };
  }
  if (source?.collab === "local") {
    return {
      kind: "error",
      label: "Draft only",
      title: "Local draft only",
      waiting: "Draft kept on this device",
      detail: "Live sync is disconnected, so the server has not saved this.",
      retryable: true,
    };
  }
  if (failedMutations > 0) {
    return {
      kind: "error",
      label: "Not saved",
      title: "Not saved",
      waiting: `${changesLabel(failedMutations)} not saved`,
      detail: "A change did not reach the server.",
      retryable: true,
    };
  }
  if (
    queuedN > 0 ||
    mutating > 0 ||
    source?.save === "saving" ||
    source?.save === "offline" ||
    source?.collab === "connecting"
  ) {
    return {
      kind: "syncing",
      label: "Saving…",
      title: "Saving",
      waiting: mutating
        ? `${changesLabel(mutating)} sending`
        : queuedN
          ? `${changesLabel(queuedN)} waiting`
          : null,
      detail:
        source?.collab === "connecting"
          ? "Connecting to live sync."
          : "Sending your changes to the server.",
      retryable: false,
    };
  }
  return {
    kind: "saved",
    label: "Saved",
    title: "Saved",
    waiting: null,
    detail: "Everything is saved to the server.",
    retryable: false,
  };
}
