"use client";

import { useMemo, useState } from "react";

import { useRoadmap } from "@/lib/needt3/hooks/roadmap";
import { splitLanes } from "@/lib/needt3/roadmap-lanes";
import type { RoadmapLane } from "@/lib/needt3/roadmap-stages";

import { RoadmapError, RoadmapSkeleton } from "./RoadmapStates";

/** The line under a lane's name: where the project stands. */
export function laneStageLine(lane: RoadmapLane): string {
  if (!lane.hasStages) return lane.empty ? "Nothing here yet" : "No stages";
  if (lane.current) return lane.current.title;
  return lane.done === lane.total ? "All stages done" : "Waiting";
}

/** The next thing: a stage, or for a project without stages its next open tasks. */
export function laneNextLine(lane: RoadmapLane): string {
  if (lane.hasStages) return lane.next ? `Next: ${lane.next.title}` : "";
  if (!lane.nextTasks.length) return "";
  return `Next: ${lane.nextTasks.map((t) => t.title).join(" · ")}`;
}

/** "2/5" for a project with stages, "7 open" for one without. */
export function laneProgress(lane: RoadmapLane): string {
  return lane.hasStages
    ? `${lane.done}/${lane.total}`
    : `${lane.openTasks} open`;
}

/**
 * "All projects": one row per project, each on its own. No numbers run
 * across projects and nothing blocks between them. Rows with a current stage
 * come first, then the most recently changed; archived and empty projects wait
 * behind "Show all". A row opens that project's timeline; a project without
 * stages also offers "Make roadmap", which opens the same place on the
 * roadmap it can build from its tasks.
 */
export function RoadmapLanes({
  onOpen,
}: {
  onOpen: (projectId: string) => void;
}) {
  const query = useRoadmap("projects");
  const [all, setAll] = useState(false);
  const lanes = useMemo(() => query.data?.lanes ?? [], [query.data]);
  const { shown, hidden } = useMemo(() => splitLanes(lanes), [lanes]);

  if (query.isLoading) return <RoadmapSkeleton lanes />;
  if (query.isError && !query.data) {
    return <RoadmapError onRetry={() => query.refetch()} />;
  }
  if (!lanes.length) {
    return (
      <div className="rt" data-rt="projects" data-rt-count={0}>
        <div className="rt-empty" data-rt-empty="">
          <h2 className="rt-empty-title">No projects yet</h2>
          <p className="rt-empty-line">
            Every project gets a row here: where it is and what comes next.
          </p>
        </div>
      </div>
    );
  }
  const rows = all ? [...shown, ...hidden] : shown;
  return (
    <div className="rt" data-rt="projects" data-rt-count={rows.length}>
      {!rows.length ? (
        <div className="rt-empty" data-rt-empty="">
          <h2 className="rt-empty-title">Nothing active</h2>
          <p className="rt-empty-line">
            Every project is archived or has no tasks yet.
          </p>
        </div>
      ) : (
        <ul className="rt-lanes">
          {rows.map((lane) => (
            <li
              key={lane.projectId}
              className="rt-lane-item"
              data-rt-quiet={lane.archived || lane.empty ? "" : undefined}
            >
              <button
                type="button"
                className="rt-lane"
                onClick={() => onOpen(lane.projectId)}
                data-rt-lane={lane.projectId}
                aria-label={`${lane.name}: ${laneStageLine(lane)}, ${laneProgress(lane)}. Open its timeline`}
              >
                <span className="rt-lane-name">
                  {lane.name}
                  {lane.archived ? (
                    <span className="rt-lane-tag wk-meta">Archived</span>
                  ) : null}
                </span>
                <span className="rt-lane-stage" data-rt-lane-stage="">
                  {laneStageLine(lane)}
                </span>
                <span className="rt-lane-next" data-rt-lane-next="">
                  {laneNextLine(lane)}
                </span>
                <span className="rt-lane-progress wk-num">
                  {laneProgress(lane)}
                </span>
              </button>
              {!lane.hasStages && !lane.empty ? (
                <button
                  type="button"
                  className="nx-btn nx-btn-text nx-btn-sm rt-lane-make"
                  onClick={() => onOpen(lane.projectId)}
                  data-rt-lane-make={lane.projectId}
                  aria-label={`Make a roadmap for ${lane.name}`}
                >
                  Make roadmap
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {hidden.length ? (
        <button
          type="button"
          className="nx-btn nx-btn-text nx-btn-sm rt-show-all"
          aria-pressed={all}
          onClick={() => setAll((v) => !v)}
          data-rt-show-all=""
        >
          {all ? "Hide archived and empty" : `Show all (${hidden.length} more)`}
        </button>
      ) : null}
    </div>
  );
}
