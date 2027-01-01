/*
 * "Needt moved 3 tasks", with Undo, after a replan that ran by itself. Said
 * once per run on a device: from the realtime event when the app is open, and
 * from `GET /api/schedule/auto-plan` when it is opened later.
 */
import { notify } from "@/lib/notifications";

const SEEN_KEY = "needt.autoPlannedSeen";

export interface AutoPlanned {
  actionId?: string | null;
  message?: string | null;
}

/** The event's or the route's JSON; anything else reads as nothing. */
export function parseAutoPlanned(raw: string): AutoPlanned {
  try {
    const data = JSON.parse(raw) as AutoPlanned | null;
    return data && typeof data === "object" ? data : {};
  } catch {
    return {};
  }
}

const seen = (actionId: string) => {
  try {
    return window.localStorage.getItem(SEEN_KEY) === actionId;
  } catch {
    return false;
  }
};

const remember = (actionId: string) => {
  try {
    window.localStorage.setItem(SEEN_KEY, actionId);
  } catch {
    // Private mode: the line may be said again after a reload.
  }
};

export function announceAutoPlanned(
  run: AutoPlanned,
  undo: (actionId: string) => Promise<unknown>
): boolean {
  const { actionId, message } = run;
  if (!actionId || !message || seen(actionId)) return false;
  remember(actionId);
  notify.success(message, {
    dedupeKey: `auto-planned-${actionId}`,
    action: {
      label: "Undo",
      onClick: () =>
        void undo(actionId).catch(() =>
          notify.error("Couldn't undo. The plan has changed since.")
        ),
    },
  });
  return true;
}
