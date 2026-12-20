-- Roadmap v1 (20.12.2026). Additive only (expand).
--   Task.isMilestone   a milestone task is a stage of its project's roadmap.
--   Task.roadmapOrder  its place among the milestones (null = after the ordered ones).
--   UserRoadmapPref    per person and roadmap scope: folder look per stage, the pinned
--                      current stage and the stage order (scope = "project:<id>" | "projects" | "goals").
-- No backfill. Rollback is the `project_roadmap` flag; the columns and the table stay.
ALTER TABLE "Task" ADD COLUMN "isMilestone" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Task" ADD COLUMN "roadmapOrder" INTEGER;

CREATE TABLE "UserRoadmapPref" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "styles" JSONB NOT NULL DEFAULT '{}',
    "pinnedId" TEXT,
    "order" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserRoadmapPref_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "UserRoadmapPref_userId_scope_key" ON "UserRoadmapPref"("userId", "scope");

ALTER TABLE "UserRoadmapPref" ADD CONSTRAINT "UserRoadmapPref_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Feature flag, disabled: nothing shows or runs until the owner turns it on.
INSERT INTO "FeatureFlag" (
  "key", "enabled", "rolloutPercentage", "description", "createdAt", "updatedAt"
)
VALUES (
  'project_roadmap', false, 0,
  'Roadmap: stage timeline (project, projects, goals), sidebar item, project tab and needt_roadmap_* tools',
  CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
)
ON CONFLICT ("key") DO NOTHING;
