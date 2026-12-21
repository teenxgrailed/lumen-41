"use client";

import { useMemo, useState } from "react";

import { useQueryClient } from "@tanstack/react-query";
import { LuCheck, LuPlus } from "react-icons/lu";

import { sendJson } from "@/lib/needt3/hooks/core";
import { useMakeStages } from "@/lib/needt3/hooks/roadmap";
import { useTasks } from "@/lib/needt3/hooks/tasks";
import { notify } from "@/lib/notifications";

export interface Candidate {
  id: string;
  title: string;
}

/** The open tasks of a project that are not stages yet, matching `query`. */
export function matchCandidates(
  candidates: readonly Candidate[],
  query: string,
  limit = 6
): Candidate[] {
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
    return (tasksQ.data ?? [])
      .filter((t) => t.projectId === projectId && !t.done && !taken.has(t.id))
      .map((t) => ({ id: t.id, title: t.title }));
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
}: {
  projectId: string;
  planPageId: string | null;
  stageIds: readonly string[];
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
          placeholder="Stage: type a title, or search a task"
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
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {planPageId ? (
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

/**
 * The empty state of a project with no stages: "Make all stages" when it has
 * a plan board, else (or when the board has no chain to read) a checklist of
 * the project's open tasks to pick the stages from.
 */
export function StageSetup({
  projectId,
  planPageId,
}: {
  projectId: string;
  planPageId: string | null;
}) {
  const make = useMakeStages(projectId);
  const candidates = useStageCandidates(projectId, []);
  const [picked, setPicked] = useState<string[]>([]);
  const [boardFailed, setBoardFailed] = useState(false);
  const showBoard = !!planPageId && !boardFailed;

  const fromBoard = async () => {
    try {
      await make.mutateAsync(undefined);
    } catch {
      // No chain on the board: fall back to picking tasks.
      setBoardFailed(true);
    }
  };
  const toggle = (id: string) =>
    setPicked((cur) =>
      cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]
    );
  const ordered = candidates
    .filter((c) => picked.includes(c.id))
    .map((c) => c.id);

  return (
    <div className="rt-empty" data-rt-empty="">
      <h2 className="rt-empty-title">No stages yet</h2>
      <p className="rt-empty-line">
        {showBoard
          ? "This project has a plan board. Its milestone tasks can become the stages."
          : "A stage is a milestone task. Tick the tasks that are stages, or add one below."}
      </p>
      {showBoard ? (
        <button
          type="button"
          className="nx-btn nx-btn-text nx-btn-sm rt-setup-go"
          disabled={make.isPending}
          onClick={() => void fromBoard()}
          data-rt-make-all=""
        >
          Make all stages
        </button>
      ) : candidates.length ? (
        <div className="rt-checklist" data-rt-checklist="">
          <ul
            className="rt-pills rt-checklist-list"
            aria-label="Open tasks of this project"
          >
            {candidates.slice(0, 40).map((t) => {
              const on = picked.includes(t.id);
              return (
                <li key={t.id}>
                  <button
                    type="button"
                    className="rt-pill is-button"
                    aria-pressed={on}
                    onClick={() => toggle(t.id)}
                    data-rt-pick={t.id}
                  >
                    {on ? <LuCheck size={11} aria-hidden /> : null}
                    <span className="rt-pill-text">{t.title}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <button
            type="button"
            className="nx-btn nx-btn-text nx-btn-sm rt-setup-go"
            disabled={!ordered.length || make.isPending}
            onClick={() => make.mutate(ordered)}
            data-rt-make-picked=""
          >
            {ordered.length
              ? `Make ${ordered.length} ${ordered.length === 1 ? "stage" : "stages"}`
              : "Make stages"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
