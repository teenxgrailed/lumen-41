"use client";

import { useMemo, useState } from "react";

import { useQueryClient } from "@tanstack/react-query";
import { LuPlus } from "react-icons/lu";

import { sendJson } from "@/lib/needt3/hooks/core";
import { useMakeStages } from "@/lib/needt3/hooks/roadmap";
import { useTasks } from "@/lib/needt3/hooks/tasks";
import { notify } from "@/lib/notifications";

export interface Candidate {
  id: string;
  title: string;
  /** The stage it is a step of now: making it a stage takes it out of there. */
  leaves?: string;
}

/** The open tasks of a project that are not stages yet, matching `query`. */
export function matchCandidates<T extends { title: string }>(
  candidates: readonly T[],
  query: string,
  limit = 6
): T[] {
  const q = query.trim().toLowerCase();
  const list = q
    ? candidates.filter((c) => c.title.toLowerCase().includes(q))
    : candidates;
  return list.slice(0, limit);
}

/** Open tasks of the project that could become stages (not stages already). */
export function useStageCandidates(
  projectId: string | null | undefined,
  stageIds: readonly string[]
): Candidate[] {
  const tasksQ = useTasks();
  return useMemo(() => {
    if (!projectId) return [];
    const taken = new Set(stageIds);
    const all = tasksQ.data ?? [];
    // Only a link to a live stage of this project counts; one to a trashed or
    // archived stage is no link and says nothing.
    const stageTitle = new Map(
      all
        .filter(
          (t) => t.projectId === projectId && t.isMilestone && !t.trashedAt
        )
        .map((t) => [t.id, t.title])
    );
    return all
      .filter((t) => t.projectId === projectId && !t.done && !taken.has(t.id))
      .map((t) => {
        const leaves = t.roadmapStageId
          ? stageTitle.get(t.roadmapStageId)
          : undefined;
        return { id: t.id, title: t.title, ...(leaves ? { leaves } : {}) };
      });
  }, [projectId, stageIds, tasksQ.data]);
}

/**
 * "+ stage": type a title and press Enter to make a new milestone task in the
 * project; the open tasks of the project that match what you typed are listed
 * under it, and one click makes that task a stage. "Make all stages" turns the
 * plan board's chained tasks into stages in one request.
 */
export function StageAdder({
  projectId,
  planPageId,
  stageIds,
  boardButton = true,
}: {
  projectId: string;
  planPageId: string | null;
  stageIds: readonly string[];
  /** Offer "Make all stages" from the plan board (off where the suggestion already does). */
  boardButton?: boolean;
}) {
  const client = useQueryClient();
  const make = useMakeStages(projectId);
  const candidates = useStageCandidates(projectId, stageIds);
  const [draft, setDraft] = useState("");
  const [focused, setFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const matches = matchCandidates(candidates, draft);

  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["v3", "roadmap"] }),
      client.invalidateQueries({ queryKey: ["v3", "tasks"] }),
    ]);
  };

  const create = async () => {
    const title = draft.trim();
    if (!title || busy) return;
    setBusy(true);
    try {
      // A stage is not a calendar block, so the scheduler stays off it.
      await sendJson("/api/tasks", "POST", {
        title,
        projectId,
        isMilestone: true,
        isAutoScheduled: false,
        priority: "none",
        defaultReminders: false,
      });
      setDraft("");
      await refresh();
    } catch {
      notify.error("Could not add the stage");
    } finally {
      setBusy(false);
    }
  };

  const pick = async (id: string) => {
    try {
      await make.mutateAsync([id]);
      setDraft("");
    } catch {
      // useMakeStages already told the person.
    }
  };

  return (
    <section className="rt-add" aria-label="Add a stage" data-rt-add="">
      <label
        className="wk-padd"
        data-wk-padd
        data-filled={draft.trim() ? "" : undefined}
      >
        <span aria-hidden="true" className="wk-padd-plus">
          <LuPlus size={15} />
        </span>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder="Add a stage, or find a task"
          aria-label="Add a stage"
          autoComplete="off"
          enterKeyHint="done"
          disabled={busy}
          className="wk-padd-input"
          data-rt-add-input=""
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") {
              e.preventDefault();
              void create();
            }
            if (e.key === "Escape") {
              setDraft("");
              e.currentTarget.blur();
            }
          }}
        />
        <span aria-hidden="true" className="wk-meta wk-padd-hint">
          Enter to add
        </span>
      </label>
      {(focused || draft.trim()) && matches.length ? (
        <ul className="rt-pills rt-add-list" aria-label="Tasks of this project">
          {matches.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                className="rt-pill is-button"
                // The input would lose focus first and unmount this list.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void pick(t.id)}
                data-rt-make={t.id}
              >
                <span className="rt-pill-text">{t.title}</span>
                {t.leaves ? (
                  <span className="rt-pill-note">leaves “{t.leaves}”</span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {planPageId && boardButton ? (
        <button
          type="button"
          className="nx-btn nx-btn-text nx-btn-sm rt-add-all"
          disabled={make.isPending}
          onClick={() => make.mutate(undefined)}
          data-rt-make-all=""
        >
          Make all stages
        </button>
      ) : null}
    </section>
  );
}
