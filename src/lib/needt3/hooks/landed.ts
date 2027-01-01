"use client";

import { useCallback, useEffect, useRef } from "react";

import { useQueryClient } from "@tanstack/react-query";

import { type Landed, landedAway, onLanded, tellLanded } from "../landed";
import type { V3Task } from "../map";
import { qk } from "../query-keys";
import { findListItem } from "./core";

/** The scheduler answers within a second; after this it is not news. */
const WAIT_MS = 5_000;

/**
 * Waits for the time Needt gives a task that was just typed. When it stands on
 * another day than the one it was typed for, says so and moves the calendar on
 * screen to that day. Hears nothing, says nothing.
 */
export function useTellWhereItLanded() {
  const qc = useQueryClient();
  return useCallback(
    (
      task: Pick<V3Task, "id" | "auto" | "dueDate" | "scheduledStart">,
      today: string,
      say: (label: string) => void
    ) => {
      const from = task.dueDate;
      if (!task.auto || task.scheduledStart || !from) return;
      const cache = qc.getQueryCache();
      const stop = () => {
        unsubscribe();
        window.clearTimeout(timer);
      };
      const unsubscribe = cache.subscribe(() => {
        const now = findListItem<V3Task>(qc, qk.tasks(), task.id);
        if (!now?.scheduledStart) return;
        stop();
        const landed = landedAway(now, from, today);
        if (!landed) return;
        say(landed.label);
        tellLanded(landed);
      });
      const timer = window.setTimeout(stop, WAIT_MS);
    },
    [qc]
  );
}

/** A calendar on screen, told where a task just typed has landed. */
export function useLanded(listener: (landed: Landed) => void) {
  const latest = useRef(listener);
  useEffect(() => {
    latest.current = listener;
  });
  useEffect(() => onLanded((landed) => latest.current(landed)), []);
}
