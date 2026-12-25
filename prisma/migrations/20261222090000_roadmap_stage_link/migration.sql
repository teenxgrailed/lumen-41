-- Roadmap stage link (22.12.2026). Additive only (expand); one plain migration, like the repo's others.
--   Task.roadmapStageId  a task that is a step of a stage: the milestone task of the same project. Presentation only;
--                        scheduling and dependsOnId ignore it. ON DELETE SET NULL: deleting the stage frees its steps.
-- No backfill (the column starts NULL on every row). Rollback is the `project_roadmap` flag; the column stays.
ALTER TABLE "Task" ADD COLUMN "roadmapStageId" TEXT;

CREATE INDEX "Task_roadmapStageId_idx" ON "Task"("roadmapStageId");

ALTER TABLE "Task" ADD CONSTRAINT "Task_roadmapStageId_fkey" FOREIGN KEY ("roadmapStageId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;
