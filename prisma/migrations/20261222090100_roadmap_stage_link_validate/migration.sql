-- Roadmap stage link, step 2 of 3 (22.12.2026): check the foreign key against the existing rows. Every row has a NULL
-- link, so this is a scan with no violations; it takes SHARE UPDATE EXCLUSIVE, which does not block reads or writes.
-- One statement on purpose.
ALTER TABLE "Task" VALIDATE CONSTRAINT "Task_roadmapStageId_fkey";
