-- Daily agent (openspec add-schedule-agent, 19.12.2026). Additive only.
--   HubRecurrence.purpose         null for ordinary standing jobs, "daily_agent" for the person's own AI visiting daily.
--   HubRecurrence.healthAlertKey  the last health alert sent, so a missed run alerts once.
--   HubRecurrence.healthSince     health is judged from here (setup, resume, time change).
-- NULLs are distinct in a unique index, so ordinary recurrences (purpose null) are unaffected.
ALTER TABLE "HubRecurrence" ADD COLUMN "purpose" TEXT;
ALTER TABLE "HubRecurrence" ADD COLUMN "healthAlertKey" TEXT;
ALTER TABLE "HubRecurrence" ADD COLUMN "healthSince" TIMESTAMP(3);
CREATE UNIQUE INDEX "HubRecurrence_userId_workspaceId_purpose_key" ON "HubRecurrence"("userId", "workspaceId", "purpose");

-- Kill switch, on for everybody (owner brief: ship to all, no rollout flag).
INSERT INTO "FeatureFlag" (
  "key", "enabled", "rolloutPercentage", "description", "createdAt", "updatedAt"
)
VALUES (
  'daily_agent', true, 100,
  'Daily agent: the person''s own AI visits Needt daily (kill switch)',
  CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
)
ON CONFLICT ("key") DO NOTHING;
