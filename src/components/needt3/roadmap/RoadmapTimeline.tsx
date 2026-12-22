"use client";

import { useMemo, useState } from "react";

import { useQueryClient } from "@tanstack/react-query";

import { useProjects } from "@/lib/needt3/hooks/projects";
import { useRoadmap, useSetRoadmap } from "@/lib/needt3/hooks/roadmap";
import { useUpdateTask } from "@/lib/needt3/hooks/tasks";
import { projectColor } from "@/lib/needt3/project-color";
import { roadmapPaletteStyle } from "@/lib/needt3/roadmap-palette";
import type {
  RoadmapSource,
  RoadmapStage,
  StagePill,
} from "@/lib/needt3/roadmap-stages";

import { StageBlock } from "./RoadmapStageBlock";
import { RoadmapError, RoadmapSkeleton } from "./RoadmapStates";
import { StageAdder } from "./StageAdder";
import { StageTaskAdder } from "./StageTaskAdder";
import { SuggestedRoadmap } from "./SuggestedRoadmap";
import { WhereWeAre } from "./WhereWeAre";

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

/**
 * The Roadmap: a vertical timeline on the full screen. A dashed line runs down
 * the middle with a node per stage; the stages alternate left and right, each
 * one block: the big number in the stage's colour, its title, its tasks as
 * touching pills and its folder (in the look it wears). The current stage is
 * the brightest, with a glow; done ones are quiet; a stage that waits says on
 * which task. Under 720 px it is one column with the line on the left.
 */
export function RoadmapTimeline({
  source,
  projectId,
}: {
  source: RoadmapSource;
  projectId?: string | null;
}) {
  const query = useRoadmap(source, projectId);
  const projects = useProjects();
  const set = useSetRoadmap(source, projectId);
  const stages = useMemo(() => query.data?.stages ?? [], [query.data]);
  const client = useQueryClient();
  const update = useUpdateTask();
  const [adding, setAdding] = useState<string | null>(null);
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

  /** Take a linked task out of its stage (the task itself stays where it is). */
  const unlink = async (pill: StagePill) => {
    try {
      await update.mutateAsync({
        id: pill.id,
        patch: { roadmapStageId: null },
      });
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

  // one roadmap, one colour: the project's own; goals, which belong to no project, take the accent
  const project =
    source === "project" && projectId
      ? (projects.data ?? []).find((p) => p.id === projectId)
      : undefined;
  const colour =
    source === "project" && projectId
      ? projectColor(projectId, project?.color)
      : "var(--accent)";

  return (
    <div
      className="rt"
      data-rt={source}
      data-rt-count={stages.length}
      style={roadmapPaletteStyle(colour)}
    >
      {source === "project" ? (
        <WhereWeAre
          text={query.data?.whereWeAre ?? null}
          planPageId={query.data?.planPageId ?? null}
        />
      ) : null}
      {stages.length ? (
        <ol className="rt-line">
          {stages.map((stage: RoadmapStage, i) => (
            <StageBlock
              key={stage.id}
              stage={stage}
              source={source}
              side={i % 2 === 0 ? "left" : "right"}
              first={i === 0}
              last={i === stages.length - 1}
              busy={set.isPending || update.isPending}
              canAdd={source === "project" && !!projectId}
              adding={adding === stage.id}
              adder={
                projectId ? (
                  <StageTaskAdder
                    projectId={projectId}
                    stageId={stage.id}
                    stageTitle={stage.title}
                    onDone={() => setAdding(null)}
                  />
                ) : undefined
              }
              closing={update.isPending}
              onPin={() => set.mutate({ pin: stage.pinned ? null : stage.id })}
              onStyle={(style) => set.mutate({ styles: { [stage.id]: style } })}
              onMove={(step) => move(i, step)}
              onClose={() => void closeStage(stage.id)}
              onToggleAdd={() =>
                setAdding((cur) => (cur === stage.id ? null : stage.id))
              }
              onUnlink={(pill) => void unlink(pill)}
            />
          ))}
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
