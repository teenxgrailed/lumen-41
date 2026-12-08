-- Task.entryDoneAt (08.12.2026): the first step (Task.entry) can be ticked like any other step. Additive only.
--   Task.entryDoneAt   when Step 1 was ticked; null = not ticked. A closed task counts as ticked without it.
ALTER TABLE "Task" ADD COLUMN "entryDoneAt" TIMESTAMP(3);

-- Backfill, so existing tasks keep their look. Until now Step 1 read as done when any subtask ("TaskPart") was
-- ticked; from now on it reads "entryDoneAt" only. Tasks that have a first step and at least one done subtask get
-- it stamped. Idempotent (only rows still null) and non-destructive (writes the new column only, deletes nothing).
UPDATE "Task" t
SET "entryDoneAt" = NOW()
WHERE t."entry" IS NOT NULL
  AND btrim(t."entry") <> ''
  AND t."entryDoneAt" IS NULL
  AND EXISTS (SELECT 1 FROM "TaskPart" p WHERE p."taskId" = t."id" AND p."done" = true);
