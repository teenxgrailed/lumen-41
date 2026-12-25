"use client";

import { useRoadmap } from "@/lib/needt3/hooks/roadmap";
import { useTasks } from "@/lib/needt3/hooks/tasks";

/**
 * The task dialog's "In stage" row: which stage of its project's roadmap this
 * task is a step of. One pill per stage plus "None"; pressing the one that is on
 * takes the task out. Nothing at all while the project has no stages (or while
 * they load), and never for a stage itself (a stage cannot sit under a stage).
 *
 * The roadmap (the stage numbers and their order are its own) is read only when
 * the tasks list, which the app already holds, shows a live stage in this project:
 * a project without stages costs no roadmap read when its task opens.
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
  const tasks = useTasks();
  const hasStages = (tasks.data ?? []).some(
    (t) => t.isMilestone && t.projectId === projectId && !t.trashedAt
  );
  const roadmap = useRoadmap("project", hasStages ? projectId : null);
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
