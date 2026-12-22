-- Roadmap stage link, step 3 of 3 (22.12.2026): the index behind ON DELETE SET NULL and "the steps of a stage".
-- CONCURRENTLY does not block Task writes, and is refused inside a transaction, so this file holds this one statement
-- and nothing else. If a deploy is killed half way an INVALID index named like this one is left behind:
-- DROP INDEX "Task_roadmapStageId_idx"; and deploy again.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Task_roadmapStageId_idx" ON "Task"("roadmapStageId");
