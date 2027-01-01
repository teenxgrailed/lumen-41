-- Where a run nobody asked for took the task from and put it, so that Undo of
-- an earlier run can tell such a move from a time the person chose.
ALTER TABLE "Task" ADD COLUMN "replanTrail" TEXT;
