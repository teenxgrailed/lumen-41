"use client";

import { useMemo } from "react";

import { LuCheck } from "react-icons/lu";

import { useMakeStages } from "@/lib/needt3/hooks/roadmap";
import { useTimeZone } from "@/lib/needt3/hooks/settings";
import { useTasks } from "@/lib/needt3/hooks/tasks";
import { isoToDay } from "@/lib/needt3/map";
import {
  type RoadmapSuggestion,
  type SuggestTask,
  suggestRoadmap,
} from "@/lib/needt3/roadmap-suggest";

import { StageAdder } from "./StageAdder";

/** What the suggestion line says it will do, by where it came from. */
export function suggestionLine(s: RoadmapSuggestion): string {
  if (s.from === "board")
    return "From the plan board: its chained tasks, in order.";
  if (s.from === "dates")
    return "From your open tasks, by the week they are due. The last task of each group becomes its stage.";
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
  const make = useMakeStages(projectId);
  const suggestion = useMemo(() => {
    const own: SuggestTask[] = (tasksQ.data ?? [])
      .filter((t) => t.projectId === projectId)
      .map((t) => ({
        id: t.id,
        title: t.title,
        done: t.done,
        dueDate: t.dueDate,
        blockedBy: t.blockedBy,
        createdAt: t.createdAt,
        parts: t.parts,
      }));
    return suggestRoadmap(own, {
      hasBoard: !!planPageId,
      today: isoToDay(new Date().toISOString(), tz) ?? "1970-01-01",
    });
  }, [tasksQ.data, projectId, planPageId, tz]);

  if (tasksQ.isLoading) return null;

  if (suggestion.from === "none") {
    return (
      <div className="rt-empty" data-rt-empty="" data-rt-suggest="none">
        <h2 className="rt-empty-title">Nothing to plan yet</h2>
        <p className="rt-empty-line">
          Add the first stage below, or add tasks to this project and they show
          up here.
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
        <button
          type="button"
          className="nx-btn nx-btn-secondary nx-btn-sm rt-setup-go"
          disabled={make.isPending}
          onClick={() => make.mutate(suggestion.taskIds ?? undefined)}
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
          >
            <span className="rt-suggest-num wk-num">
              {String(i + 1).padStart(2, "0")}
            </span>
            <div className="rt-suggest-body">
              <span className="rt-suggest-title">
                {stage.done ? <LuCheck size={12} aria-hidden /> : null}
                {stage.title}
                <span className="rt-suggest-count wk-meta">
                  {stage.count}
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
                  {stage.pills.map((p) => (
                    <li
                      key={p.id}
                      className="rt-pill"
                      data-rt-done={p.done ? "" : undefined}
                    >
                      <span className="rt-pill-text">{p.title}</span>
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
          {suggestion.rest === 1 ? "task" : "tasks"} not in these stages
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
