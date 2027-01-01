-- The person's own estimate a scheduled place was given for. A change of it
-- moves the task; a change of the learned duration ratio does not.
ALTER TABLE "Task" ADD COLUMN "placedEstimate" INTEGER;

-- Places that exist today were given for today's estimate.
UPDATE "Task"
SET "placedEstimate" = COALESCE("estLikely", "estimatedMinutes", "duration", 30)
WHERE "scheduledStart" IS NOT NULL;
