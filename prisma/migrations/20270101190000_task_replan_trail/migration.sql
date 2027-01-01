-- The places runs nobody asked for took the task from and gave it, in a row,
-- so that Undo of an earlier run can tell such moves from a time the person
-- chose.
ALTER TABLE "Task" ADD COLUMN "replanTrail" TEXT;
