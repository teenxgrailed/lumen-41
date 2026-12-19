"use client";

import { useCallback, useEffect, useState } from "react";

import type { DailyAgentHealth } from "@/services/daily-agent/health";
import type {
  DailyAgentModel,
  PlatformGuide,
} from "@/services/daily-agent/prompt";

import { notify } from "@/lib/notifications";

/** The card's view of GET /api/daily-agent. */
export interface DailyAgentState {
  enabled: boolean;
  setUp: boolean;
  active: boolean;
  runTime: { hour: number; minute: number } | null;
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
    changes: { taskId: string; title: string; action: string }[];
  } | null;
  agent: { id: string; name: string; lastSeenAt: string | null } | null;
  promptOutdated: boolean;
  prompt: string;
  setup: PlatformGuide[];
}

export function useDailyAgent() {
  const [state, setState] = useState<DailyAgentState | null>(null);
  const [model, setModel] = useState<DailyAgentModel>("sonnet");
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const r = await fetch(`/api/daily-agent?model=${model}`, { signal });
        if (r.status === 404) return setHidden(true);
        if (r.ok) setState((await r.json()) as DailyAgentState);
      } catch {
        // Aborted by a newer model choice, or offline: the card stays as it was.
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

  return { state, hidden, busy, model, setModel, save };
}
