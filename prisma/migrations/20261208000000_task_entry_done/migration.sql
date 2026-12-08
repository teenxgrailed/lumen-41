-- Task.entryDoneAt (08.12.2026): the first step (Task.entry) can be ticked like any other step. Additive only.
--   Task.entryDoneAt   when Step 1 was ticked; null = not ticked. A closed task counts as ticked without it.
ALTER TABLE "Task" ADD COLUMN "entryDoneAt" TIMESTAMP(3);
