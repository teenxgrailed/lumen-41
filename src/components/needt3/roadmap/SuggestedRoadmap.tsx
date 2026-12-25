"use client";

import { useMemo, useState } from "react";

import { LuCheck, LuX } from "react-icons/lu";

import { ApiError } from "@/lib/needt3/hooks/core";
import { useMakeStages } from "@/lib/needt3/hooks/roadmap";
import { useTimeZone } from "@/lib/needt3/hooks/settings";
import { useTasks } from "@/lib/needt3/hooks/tasks";
import { isoToDay } from "@/lib/needt3/map";
import type { V3Task } from "@/lib/needt3/map";
import { stagePaletteStyle } from "@/lib/needt3/roadmap-palette";
import {
  type RoadmapSuggestion,
  type SuggestTask,
  changeLine,
  groupsToKeep,
  suggestRoadmap,
  suggestionChanges,
} from "@/lib/needt3/roadmap-suggest";

import { StageAdder } from "./StageAdder";

/** What the suggestion line says it will do, by where it came from. */
export function suggestionLine(s: RoadmapSuggestion): string {
  if (s.from === "board")
    return "From the plan board: its chained tasks, in order.";
  if (s.from === "dates")
    return "Your open tasks, grouped by the week they are due. Take out any that do not belong, then keep it: each group becomes a stage with these tasks.";
  return "";
}

/**
 * A project with no stages: the roadmap it would have, from what exists (the
 * plan board's chain, else the open tasks by week), with one button to keep
 * it. A project with no tasks gets one line and the "+ stage" field.
 */
export function SuggestedRoadmap({
  projectId,
  planPageId,
}: {
  projectId: string;
  planPageId: string | null;
}) {
  const tasksQ = useTasks();
  const tz = useTimeZone();
  const make = useMakeStages(projectId, { saysChanged: true });
  // Tasks the person took out of a group before keeping the roadmap.
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const build = (data: readonly V3Task[] | undefined) =>
    suggestRoadmap(
      (data ?? [])
        .filter((t) => t.projectId === projectId)
        .map(
          (t): SuggestTask => ({
            id: t.id,
            title: t.title,
            done: t.done,
            dueDate: t.dueDate,
            blockedBy: t.blockedBy,
            createdAt: t.createdAt,
            parts: t.parts,
          })
        ),
      {
        hasBoard: !!planPageId,
        today: isoToDay(new Date().toISOString(), tz) ?? "1970-01-01",
      }
    );
  const suggestion = useMemo(
    () => build(tasksQ.data),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tasksQ.data, projectId, planPageId, tz]
  );
  // Why the last save was refused, shown above the corrected suggestion.
  const [notice, setNotice] = useState<string | null>(null);

  /**
   * Save exactly what is on screen: the groups minus what was taken out, or
   * the board stages as shown (not whatever the board holds now). If the save
   * is refused, read the tasks again and show the person what changed; nothing
   * is retried, so only a list they have seen is ever saved.
   */
  const keep = () => {
    const shown = suggestion;
    const sent =
      shown.from === "dates" ? groupsToKeep(shown.stages, removed) : null;
    const titles = new Map(
      shown.stages.flatMap((s) => s.pills.map((p) => [p.id, p.title] as const))
    );
    setNotice(null);
    make.mutate(
      sent
        ? { groups: sent }
        : shown.stages.flatMap((s) => (s.leadId ? [s.leadId] : [])),
      {
        onError: async (error) => {
          // Only a 409 means "the list changed": say what. Any other failure
          // is the one plain error the hook already showed.
          if (!(error instanceof ApiError && error.status === 409)) return;
          const fresh = await tasksQ.refetch();
          const next = build(fresh.data);
          setNotice(
            changeLine(
              sent
                ? suggestionChanges(sent, titles, next)
                : { left: [], moved: [] }
            )
          );
        },
      }
    );
  };

  if (tasksQ.isLoading) return null;
  const kept = groupsToKeep(suggestion.stages, removed).length;
  // the first stage still open is where the roadmap would start: it wears the colour
  const firstOpen = suggestion.stages.findIndex((s) => !s.done);

  if (suggestion.from === "none") {
    return (
      <div className="rt-empty" data-rt-empty="" data-rt-suggest="none">
        <h2 className="rt-empty-title">Nothing to plan yet</h2>
        <p className="rt-empty-line">
          {suggestion.open > 0
            ? "Your open tasks have no due dates, so there is nothing to group. Add the first stage below, then add tasks to it."
            : "Add the first stage below, or add tasks with a due date to this project and they show up here."}
        </p>
        <StageAdder
          projectId={projectId}
          planPageId={planPageId}
          stageIds={[]}
          boardButton={false}
        />
      </div>
    );
  }

  return (
    <div className="rt-suggest" data-rt-suggest={suggestion.from}>
      <div className="rt-suggest-head">
        <h2 className="rt-empty-title">Suggested roadmap</h2>
        <p className="rt-empty-line">{suggestionLine(suggestion)}</p>
        {notice ? (
          <p className="rt-empty-line" role="status" data-rt-suggest-notice="">
            {notice}
          </p>
        ) : null}
        <button
          type="button"
          className="nx-btn nx-btn-secondary nx-btn-sm rt-setup-go"
          disabled={
            make.isPending || (suggestion.from === "dates" && kept === 0)
          }
          onClick={keep}
          data-rt-keep=""
        >
          Keep as roadmap
        </button>
      </div>
      <ol className="rt-suggest-list">
        {suggestion.stages.map((stage, i) => (
          <li
            key={stage.key}
            className="rt-suggest-stage"
            data-rt-suggest-stage={stage.key}
            data-rt-done={stage.done ? "" : undefined}
            data-rt-status={i === firstOpen ? "current" : undefined}
            style={stagePaletteStyle(i)}
          >
            <span className="rt-suggest-num wk-num">
              {String(i + 1).padStart(2, "0")}
            </span>
            <div className="rt-suggest-body">
              <span className="rt-suggest-title">
                {stage.done ? <LuCheck size={12} aria-hidden /> : null}
                {stage.title}
                <span className="rt-suggest-count wk-meta">
                  {suggestion.from === "dates"
                    ? stage.pills.filter((p) => !removed.has(p.id)).length
                    : stage.count}
                  {suggestion.from === "board"
                    ? stage.count === 1
                      ? " step"
                      : " steps"
                    : stage.count === 1
                      ? " task"
                      : " tasks"}
                </span>
              </span>
              {stage.pills.length ? (
                <ul className="rt-pills" aria-label={`Tasks of ${stage.title}`}>
                  {stage.pills
                    .filter((p) => !removed.has(p.id))
                    .map((p) => (
                      <li
                        key={p.id}
                        className="rt-pill"
                        data-rt-pill={p.id}
                        data-rt-done={p.done ? "" : undefined}
                      >
                        <span className="rt-pill-text" title={p.title}>
                          {p.title}
                        </span>
                        {suggestion.from === "dates" ? (
                          <button
                            type="button"
                            className="rt-pill-x"
                            aria-label={`Take “${p.title}” out of ${stage.title}`}
                            onClick={() =>
                              setRemoved((cur) => new Set(cur).add(p.id))
                            }
                            data-rt-take-out={p.id}
                          >
                            <LuX size={11} aria-hidden />
                          </button>
                        ) : null}
                      </li>
                    ))}
                </ul>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      {suggestion.rest > 0 ? (
        <p className="rt-suggest-rest wk-meta">
          + {suggestion.rest} more open{" "}
          {suggestion.rest === 1 ? "task" : "tasks"}{" "}
          {suggestion.from === "dates"
            ? "with no date or due later, left out"
            : "not in these stages"}
        </p>
      ) : null}
      <StageAdder
        projectId={projectId}
        planPageId={planPageId}
        stageIds={[]}
        boardButton={false}
      />
    </div>
  );
}
