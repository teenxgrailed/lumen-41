"use client";

import { useMemo } from "react";

import Link from "next/link";

import { useQueryClient } from "@tanstack/react-query";
import { LuArrowDown, LuArrowUp, LuCheck, LuPin } from "react-icons/lu";

import {
  FOLDER_STYLES,
  FOLDER_STYLE_NAMES,
  type FolderStyleId,
} from "@/lib/needt3/folder-style";
import { useRoadmap, useSetRoadmap } from "@/lib/needt3/hooks/roadmap";
import { useUpdateTask } from "@/lib/needt3/hooks/tasks";
import {
  type RoadmapSource,
  type RoadmapStage,
  type StageStatus,
  blockedLabel,
} from "@/lib/needt3/roadmap-stages";

import { Folder } from "../ui/Folder";
import { PickList } from "./PickList";
import { RoadmapError, RoadmapSkeleton } from "./RoadmapStates";
import { StageAdder } from "./StageAdder";
import { SuggestedRoadmap } from "./SuggestedRoadmap";
import { WhereWeAre } from "./WhereWeAre";

const STATUS_WORD: Record<StageStatus, string> = {
  done: "Done",
  current: "Now",
  next: "Next",
  blocked: "Blocked",
};

/** The empty state for each source. */
const EMPTY: Record<RoadmapSource, { title: string; line: string }> = {
  project: {
    title: "No stages yet",
    line: "A stage is a task marked as a milestone.",
  },
  projects: {
    title: "No projects yet",
    line: "Every active project becomes a stage here.",
  },
  goals: {
    title: "No goals yet",
    line: "Every goal becomes a stage, with its linked tasks under it.",
  },
};

function Empty({ title, line }: { title: string; line: string }) {
  return (
    <div className="rt-empty" data-rt-empty="">
      <h2 className="rt-empty-title">{title}</h2>
      <p className="rt-empty-line">{line}</p>
    </div>
  );
}

function StageControls({
  stage,
  first,
  last,
  busy,
  onPin,
  onStyle,
  onMove,
}: {
  stage: RoadmapStage;
  first: boolean;
  last: boolean;
  busy: boolean;
  onPin: () => void;
  onStyle: (style: FolderStyleId | null) => void;
  onMove: (step: -1 | 1) => void;
}) {
  return (
    <div className="rt-controls" data-rt-controls="">
      {stage.status !== "done" ? (
        <button
          type="button"
          className="nx-btn nx-btn-text nx-btn-sm"
          disabled={busy}
          aria-pressed={stage.pinned}
          onClick={onPin}
          data-rt-pin=""
        >
          <LuPin size={13} aria-hidden />
          {stage.pinned ? "Unpin" : "Pin as current"}
        </button>
      ) : null}
      <PickList
        label={`Look of ${stage.title}`}
        value={stage.styleSet ? String(stage.style) : "turn"}
        disabled={busy}
        options={[
          {
            id: "turn",
            label: `Look: in turn (${FOLDER_STYLE_NAMES[stage.style]})`,
          },
          ...FOLDER_STYLES.map((id) => ({
            id: String(id),
            label: FOLDER_STYLE_NAMES[id],
          })),
        ]}
        onPick={(v) =>
          onStyle(v === "turn" ? null : (Number(v) as FolderStyleId))
        }
        attr={{ "data-rt-look": "" }}
      />
      <button
        type="button"
        className="btn-icon btn-ghost"
        aria-label="Move up"
        disabled={busy || first}
        onClick={() => onMove(-1)}
      >
        <LuArrowUp size={14} aria-hidden />
      </button>
      <button
        type="button"
        className="btn-icon btn-ghost"
        aria-label="Move down"
        disabled={busy || last}
        onClick={() => onMove(1)}
      >
        <LuArrowDown size={14} aria-hidden />
      </button>
    </div>
  );
}

/**
 * The Roadmap: a vertical timeline on the full screen. A dashed line runs down
 * the middle with a node per stage; the stages alternate left and right, each
 * with a big number, its folder (in the look it wears), and its tasks as pills.
 * The current stage glows; done ones are dimmed and ticked. A stage that
 * waits says on which task. Under 720 px it is one column, the line on the left.
 */
export function RoadmapTimeline({
  source,
  projectId,
}: {
  source: RoadmapSource;
  projectId?: string | null;
}) {
  const query = useRoadmap(source, projectId);
  const set = useSetRoadmap(source, projectId);
  const stages = useMemo(() => query.data?.stages ?? [], [query.data]);
  const client = useQueryClient();
  const update = useUpdateTask();
  const hue = "var(--accent)";
  const stageIds = useMemo(() => stages.map((s) => s.id), [stages]);

  const move = (index: number, step: -1 | 1) => {
    const ids = stages.map((s) => s.id);
    const to = index + step;
    if (to < 0 || to >= ids.length) return;
    [ids[index], ids[to]] = [ids[to], ids[index]];
    set.mutate({ order: ids });
  };

  /** Close a stage: only ever by this explicit tick (or by completing the task elsewhere). */
  const closeStage = async (id: string) => {
    try {
      await update.mutateAsync({ id, patch: { done: true } });
      await client.invalidateQueries({ queryKey: ["v3", "roadmap"] });
    } catch {
      // useUpdateTask already told the person.
    }
  };

  if (source === "project" && !projectId) {
    return (
      <Empty
        title="Pick a project"
        line="Its milestone tasks become the stages."
      />
    );
  }
  if (query.isLoading) return <RoadmapSkeleton />;
  if (query.isError && !query.data) {
    return <RoadmapError onRetry={() => query.refetch()} />;
  }

  return (
    <div className="rt" data-rt={source} data-rt-count={stages.length}>
      {source === "project" ? (
        <WhereWeAre
          text={query.data?.whereWeAre ?? null}
          planPageId={query.data?.planPageId ?? null}
        />
      ) : null}
      {stages.length ? (
        <ol className="rt-line">
          {stages.map((stage, i) => {
            const open = stage.totalCount - stage.doneCount;
            return (
              <li
                key={stage.id}
                className="rt-stage"
                data-rt-stage={stage.id}
                data-rt-status={stage.status}
                data-rt-side={i % 2 === 0 ? "left" : "right"}
              >
                <span className="rt-node" aria-hidden="true">
                  {stage.status === "done" ? <LuCheck size={12} /> : null}
                </span>
                <div className="rt-card">
                  <div className="rt-head">
                    <span className="rt-num wk-num" data-rt-num="">
                      {stage.number}
                    </span>
                    <span className="rt-status">
                      {STATUS_WORD[stage.status]}
                      {stage.pinned ? " · pinned" : ""}
                    </span>
                  </div>
                  {blockedLabel(stage) ? (
                    <p className="rt-blocked" data-rt-blocked="">
                      {blockedLabel(stage)}
                    </p>
                  ) : null}
                  <div className="rt-folder">
                    <Folder
                      label={stage.title}
                      count={open}
                      unit="open"
                      folderStyle={stage.style}
                      hue={hue}
                      peeks={
                        stage.pills.length
                          ? stage.pills.slice(0, 3).map((p) => ({
                              key: p.id,
                              title: p.title,
                            }))
                          : [
                              {
                                key: "none",
                                title: "Nothing here yet",
                                muted: true,
                              },
                            ]
                      }
                      ariaLabel={`${stage.title}, ${STATUS_WORD[stage.status]}`}
                      extra={{ "data-rt-folder": String(stage.style) }}
                    />
                  </div>
                  {stage.stepsDone ? (
                    <div className="rt-close" data-rt-close="">
                      <span className="rt-close-text">
                        Steps done — close stage?
                      </span>
                      <button
                        type="button"
                        className="nx-btn nx-btn-text nx-btn-sm"
                        disabled={update.isPending}
                        onClick={() => void closeStage(stage.id)}
                        data-rt-close-stage={stage.id}
                      >
                        <LuCheck size={13} aria-hidden />
                        Close stage
                      </button>
                    </div>
                  ) : null}
                  {source === "goals" && stage.totalCount === 0 ? (
                    <p className="rt-nolink" data-rt-no-tasks="">
                      <span>No tasks linked</span>
                      <Link
                        href={`/goals?goal=${encodeURIComponent(stage.id)}`}
                        className="nx-btn nx-btn-text nx-btn-sm"
                        data-rt-link-tasks=""
                      >
                        Link tasks
                      </Link>
                    </p>
                  ) : null}
                  {stage.pills.length ? (
                    <ul
                      className="rt-pills"
                      aria-label={`Tasks of ${stage.title}`}
                    >
                      {stage.pills.map((p) => (
                        <li
                          key={p.id}
                          className="rt-pill"
                          data-rt-done={p.done ? "" : undefined}
                        >
                          {p.done ? <LuCheck size={11} aria-hidden /> : null}
                          <span className="rt-pill-text">{p.title}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <StageControls
                    stage={stage}
                    first={i === 0}
                    last={i === stages.length - 1}
                    busy={set.isPending}
                    onPin={() =>
                      set.mutate({ pin: stage.pinned ? null : stage.id })
                    }
                    onStyle={(style) =>
                      set.mutate({ styles: { [stage.id]: style } })
                    }
                    onMove={(step) => move(i, step)}
                  />
                </div>
              </li>
            );
          })}
        </ol>
      ) : source === "project" && projectId ? (
        <SuggestedRoadmap
          projectId={projectId}
          planPageId={query.data?.planPageId ?? null}
        />
      ) : (
        <Empty title={EMPTY[source].title} line={EMPTY[source].line} />
      )}
      {source === "project" && projectId && stages.length ? (
        <StageAdder
          projectId={projectId}
          planPageId={query.data?.planPageId ?? null}
          stageIds={stageIds}
        />
      ) : null}
    </div>
  );
}
