"use client";

import { useMemo, useState } from "react";

import { useQueryClient } from "@tanstack/react-query";
import { LuPlus } from "react-icons/lu";

import {
  useCreateTask,
  useTasks,
  useUpdateTask,
} from "@/lib/needt3/hooks/tasks";
import type { V3Task } from "@/lib/needt3/map";

import { matchCandidates } from "./StageAdder";

/**
 * Tasks of a project that can join a stage: open, not a stage themselves and
 * not in a stage already (a task is a step of one stage; take it out first to
 * move it).
 */
export function stageTaskCandidates(
  tasks: readonly V3Task[],
  projectId: string
): { id: string; title: string }[] {
  // A link counts only while its stage is a live milestone of this project: a
  // task linked to a trashed or archived stage is in no stage and can join one.
  const live = new Set(
    tasks
      .filter((t) => t.projectId === projectId && t.isMilestone && !t.trashedAt)
      .map((t) => t.id)
  );
  return tasks
    .filter(
      (t) =>
        t.projectId === projectId &&
        !t.done &&
        !t.isMilestone &&
        !(t.roadmapStageId && live.has(t.roadmapStageId)) &&
        !t.trashedAt
    )
    .map((t) => ({ id: t.id, title: t.title }));
}

/**
 * "Add a task" on one stage: type to find an open task of the project and a
 * click makes it a step of the stage, or press Enter to make a new task in the
 * project and put it straight into the stage. Escape closes the field.
 */
export function StageTaskAdder({
  projectId,
  stageId,
  stageTitle,
  onDone,
}: {
  projectId: string;
  stageId: string;
  stageTitle: string;
  onDone: () => void;
}) {
  const client = useQueryClient();
  const tasksQ = useTasks();
  const update = useUpdateTask();
  const create = useCreateTask();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const candidates = useMemo(
    () => stageTaskCandidates(tasksQ.data ?? [], projectId),
    [tasksQ.data, projectId]
  );
  const matches = matchCandidates(candidates, draft);

  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ["v3", "roadmap"] }),
      client.invalidateQueries({ queryKey: ["v3", "tasks"] }),
    ]);

  const link = async (id: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await update.mutateAsync({ id, patch: { roadmapStageId: stageId } });
      await refresh();
      setDraft("");
    } catch {
      // useUpdateTask already told the person.
    } finally {
      setBusy(false);
    }
  };

  const add = async () => {
    const title = draft.trim();
    if (!title || busy) return;
    setBusy(true);
    try {
      await create.mutateAsync({
        draft: { title, projectId, roadmapStageId: stageId },
      });
      await refresh();
      setDraft("");
    } catch {
      // useCreateTask already told the person.
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="rt-adder"
      aria-label={`Add a task to ${stageTitle}`}
      data-rt-adder=""
    >
      <label
        className="wk-padd"
        data-wk-padd
        data-filled={draft.trim() ? "" : undefined}
      >
        <span aria-hidden="true" className="wk-padd-plus">
          <LuPlus size={15} />
        </span>
        <input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Find a task, or type a new one"
          aria-label={`Add a task to ${stageTitle}`}
          autoComplete="off"
          enterKeyHint="done"
          disabled={busy}
          className="wk-padd-input"
          data-rt-adder-input=""
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") {
              e.preventDefault();
              void add();
            }
            if (e.key === "Escape") {
              setDraft("");
              onDone();
            }
          }}
        />
        <span aria-hidden="true" className="wk-meta wk-padd-hint">
          Enter to add
        </span>
      </label>
      {matches.length ? (
        <ul className="rt-pills rt-add-list" aria-label="Tasks of this project">
          {matches.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                className="rt-pill is-button"
                onClick={() => void link(t.id)}
                data-rt-link={t.id}
              >
                <span className="rt-pill-text">{t.title}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
