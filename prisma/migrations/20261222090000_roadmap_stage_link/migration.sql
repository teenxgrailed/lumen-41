-- Roadmap stage link (22.12.2026). Additive only (expand), in three migrations so the big "Task" table is never held
-- under a strong lock for long:
--   1. this one: the column and the foreign key as NOT VALID (no scan of existing rows); lock_timeout makes it fail fast
--      instead of queueing behind a long transaction and blocking every Task write behind it. Re-run the deploy if it times out.
--   2. 20261222090100: VALIDATE CONSTRAINT (SHARE UPDATE EXCLUSIVE: reads and writes go on).
--   3. 20261222090200: the index, built CONCURRENTLY (one statement in its own file: it cannot run inside a transaction).
--   Task.roadmapStageId  a task that is a step of a stage: the milestone task of the same project. Presentation only;
--                        scheduling and dependsOnId ignore it. ON DELETE SET NULL: deleting the stage frees its steps.
-- No backfill (the column starts NULL on every row). Rollback is the `project_roadmap` flag; the column stays.
SET LOCAL lock_timeout = '5s';

ALTER TABLE "Task" ADD COLUMN "roadmapStageId" TEXT;

ALTER TABLE "Task" ADD CONSTRAINT "Task_roadmapStageId_fkey" FOREIGN KEY ("roadmapStageId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
