import type { V3Task } from "@/lib/needt3/map";

import { stageTaskCandidates } from "../StageTaskAdder";

const t = (id: string, over: Partial<V3Task> = {}) =>
  ({
    id,
    title: id,
    projectId: "p1",
    done: false,
    isMilestone: false,
    roadmapStageId: null,
    trashedAt: null,
    ...over,
  }) as unknown as V3Task;

describe("stageTaskCandidates", () => {
  it("a task in a live stage is not offered; one linked to a trashed or missing stage is", () => {
    const list = [
      t("live", { isMilestone: true }),
      t("dead", { isMilestone: true, trashedAt: "2026-12-20T00:00:00Z" }),
      t("free"),
      t("in-live", { roadmapStageId: "live" }),
      t("in-dead", { roadmapStageId: "dead" }),
      t("in-gone", { roadmapStageId: "gone" }),
      t("other-project", { projectId: "p2" }),
      t("done", { done: true }),
    ];
    expect(stageTaskCandidates(list, "p1").map((c) => c.id)).toEqual([
      "free",
      "in-dead",
      "in-gone",
    ]);
  });
});
