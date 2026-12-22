"use client";

import { useRoadmap } from "@/lib/needt3/hooks/roadmap";

/**
 * The task dialog's "In stage" row: which stage of its project's roadmap this
 * task is a step of. One pill per stage plus "None"; pressing the one that is on
 * takes the task out. Nothing at all while the project has no stages (or while
 * they load), and never for a stage itself (a stage cannot sit under a stage).
 */
export function TaskStageRow({
  projectId,
  stageId,
  onPick,
}: {
  projectId: string;
  stageId: string | null | undefined;
  onPick: (stageId: string | null) => void;
}) {
  const roadmap = useRoadmap("project", projectId);
  const stages = roadmap.data?.stages ?? [];
  if (!stages.length) return null;
  const linked = stages.some((s) => s.id === stageId) ? stageId : null;
  return (
    <div className="tdc-srow" data-tdc-in-stage="">
      <span className="tdc-srow-label">In stage</span>
      <span className="tdc-pills fd-desk" role="group" aria-label="In stage">
        <button
          type="button"
          aria-pressed={!linked}
          onClick={() => onPick(null)}
        >
          None
        </button>
        {stages.map((s) => (
          <button
            key={s.id}
            type="button"
            aria-pressed={linked === s.id}
            onClick={() => onPick(linked === s.id ? null : s.id)}
            title={s.title}
          >
            {s.number} {s.title}
          </button>
        ))}
      </span>
    </div>
  );
}
