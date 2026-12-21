"use client";

import { useCallback, useEffect, useState } from "react";

import type { DailyAgentHealth } from "@/services/daily-agent/health";
import type {
  DailyAgentModel,
  PlatformGuide,
} from "@/services/daily-agent/prompt";

import { notify } from "@/lib/notifications";

export interface DailyAgentProject {
  id: string;
  name: string;
}

/** One task a run changed. from/to are dates (YYYY-MM-DD or ISO); null is "no date". */
export interface DailyAgentChange {
  taskId: string;
  title: string;
  action: string;
  project: DailyAgentProject | null;
  from?: string | null;
  to?: string | null;
}

export interface DailyAgentQuestion {
  text: string;
  options: string[];
  taskId?: string;
  project?: DailyAgentProject | null;
  /** The person's own answer, when they gave one. */
  answered: string | null;
}

export interface DailyAgentToConfirm {
  taskId: string;
  title: string;
  project: DailyAgentProject | null;
  why: string;
  /** The task is already complete in Needt. */
  done: boolean;
  answered: string | null;
}

export interface DailyAgentRun {
  itemId: string;
  /** done, open, failed or missed (a cancelled run is sent as missed). */
  status: string;
  openedAt: string;
  closedAt: string | null;
  /** One line, only for a finished run. */
  result: string | null;
}

/** The view of GET /api/daily-agent (the card and the Agents screen). */
export interface DailyAgentState {
  enabled: boolean;
  setUp: boolean;
  active: boolean;
  runTime: { hour: number; minute: number } | null;
  runTimes?: { hour: number; minute: number }[];
  timezone: string | null;
  nextRunAt: string | null;
  health: {
    status: DailyAgentHealth;
    reason: string;
    lastRunAt: string | null;
  };
  lastReport: {
    itemId: string;
    at: string;
    summary: string;
    data: Record<string, unknown>;
    changes: DailyAgentChange[];
    questions?: DailyAgentQuestion[];
    toConfirm?: DailyAgentToConfirm[];
  } | null;
  agent: { id: string; name: string; lastSeenAt: string | null } | null;
  promptVersion?: string;
  promptOutdated: boolean;
  runs?: DailyAgentRun[];
  prompt: string;
  setup: PlatformGuide[];
}

/** A POST body of /api/daily-agent that the Agents screen sends. */
export type DailyAgentAction =
  | { action: "pause" | "resume" | "run_now" }
  | { action: "setup"; times: string[] }
  | {
      action: "answer";
      itemId: string;
      question?: string;
      taskId?: string;
      answer: string;
    };

export function useDailyAgent() {
  const [state, setState] = useState<DailyAgentState | null>(null);
  const [model, setModel] = useState<DailyAgentModel>("sonnet");
  const [hidden, setHidden] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const r = await fetch(`/api/daily-agent?model=${model}`, { signal });
        if (r.status === 404) return setHidden(true);
        if (r.ok) {
          setState((await r.json()) as DailyAgentState);
          setFailed(false);
        } else setFailed(true);
      } catch {
        // Aborted by a newer model choice: the card stays as it was. Offline
        // is `failed`, so the Agents screen can say so and offer Retry.
        if (!signal?.aborted) setFailed(true);
      }
    },
    [model]
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const save = useCallback(
    async (body: {
      action: "setup" | "pause";
      time?: string;
    }): Promise<boolean> => {
      setBusy(true);
      try {
        const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        const r = await fetch("/api/daily-agent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...body, timezone }),
        });
        if (!r.ok) throw new Error(String(r.status));
        setState((await r.json()) as DailyAgentState);
        notify.success(
          body.action === "pause" ? "Daily agent paused" : "Daily agent set"
        );
        await load();
        return true;
      } catch {
        notify.error("Could not save the daily agent");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [load]
  );

  /**
   * Any action of the status screen. Updates the view from the answer; resolves
   * true when the call went through. `done` is the toast, when there is one.
   */
  const post = useCallback(
    async (body: DailyAgentAction, done?: string): Promise<boolean> => {
      setBusy(true);
      try {
        const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        const r = await fetch("/api/daily-agent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            body.action === "setup" ? { ...body, timezone } : body
          ),
        });
        if (!r.ok) throw new Error(String(r.status));
        setState((await r.json()) as DailyAgentState);
        if (done) notify.success(done);
        return true;
      } catch {
        notify.error("Could not reach the daily agent");
        return false;
      } finally {
        setBusy(false);
      }
    },
    []
  );

  return {
    state,
    hidden,
    failed,
    busy,
    model,
    setModel,
    save,
    post,
    reload: load,
  };
}
