"use client";

import { useRoadmap } from "@/lib/needt3/hooks/roadmap";
import type { RoadmapLane } from "@/lib/needt3/roadmap-stages";

/** The line under a lane's name: where the project stands. */
export function laneStageLine(lane: RoadmapLane): string {
  if (!lane.hasStages) return "No stages";
  if (lane.current) return lane.current.title;
  return lane.done === lane.total ? "All stages done" : "Waiting";
}

/** "2/5" for a project with stages, "7 open" for one without. */
export function laneProgress(lane: RoadmapLane): string {
  return lane.hasStages
    ? `${lane.done}/${lane.total}`
    : `${lane.openTasks} open`;
}

/**
 * "All projects": one row per active project, each on its own. No numbers
 * run across projects and nothing blocks between them. A row opens that
 * project's timeline.
 */
export function RoadmapLanes({
  onOpen,
}: {
  onOpen: (projectId: string) => void;
}) {
  const query = useRoadmap("projects");
  if (query.isLoading) return <div className="rt-state">Loading…</div>;
  if (query.isError) {
    return (
      <div className="rt-state" role="alert">
        Could not load the roadmap.
      </div>
    );
  }
  const lanes = query.data?.lanes ?? [];
  if (!lanes.length) {
    return (
      <div className="rt" data-rt="projects" data-rt-count={0}>
        <div className="rt-empty" data-rt-empty="">
          <h2 className="rt-empty-title">No projects yet</h2>
          <p className="rt-empty-line">
            Every active project gets a row here: where it is and what comes
            next.
          </p>
        </div>
      </div>
    );
  }
  return (
    <div className="rt" data-rt="projects" data-rt-count={lanes.length}>
      <ul className="rt-lanes">
        {lanes.map((lane) => (
          <li key={lane.projectId}>
            <button
              type="button"
              className="rt-lane"
              onClick={() => onOpen(lane.projectId)}
              data-rt-lane={lane.projectId}
              aria-label={`${lane.name}: ${laneStageLine(lane)}, ${laneProgress(lane)}. Open its timeline`}
            >
              <span className="rt-lane-name">{lane.name}</span>
              <span className="rt-lane-stage" data-rt-lane-stage="">
                {laneStageLine(lane)}
              </span>
              <span className="rt-lane-next">
                {lane.next ? `Next: ${lane.next.title}` : ""}
              </span>
              <span className="rt-lane-progress wk-num">
                {laneProgress(lane)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
