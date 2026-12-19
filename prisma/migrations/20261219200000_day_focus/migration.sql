-- Day focus (openspec add-day-focus-project, 19.12.2026). Additive only.
--   Project.coverUrl      same-origin path of the project's cover image, or null.
--   ProjectCover          the cover bytes (one per project, at most 1 MB, checked in code).
--   UserDayFocus          ordered focus projects per person and local date; kind is
--                         planned | worked | proposed | dismissed (text, no enum).
--   UserDayFocusRule      the weekly rotation (weekday 1 = Monday ... 7 = Sunday).
-- No backfill. Rollback is the `day_focus` flag; the tables stay.
ALTER TABLE "Project" ADD COLUMN "coverUrl" TEXT;

CREATE TABLE "ProjectCover" (
    "projectId" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "bytes" BYTEA NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectCover_pkey" PRIMARY KEY ("projectId")
);

CREATE TABLE "UserDayFocus" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'planned',
    "projectId" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    "proposedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserDayFocus_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "UserDayFocusRule" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "projectId" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "UserDayFocusRule_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "UserDayFocus_userId_date_kind_projectId_key" ON "UserDayFocus"("userId", "date", "kind", "projectId");
CREATE INDEX "UserDayFocus_userId_date_idx" ON "UserDayFocus"("userId", "date");
CREATE INDEX "UserDayFocus_projectId_idx" ON "UserDayFocus"("projectId");
CREATE UNIQUE INDEX "UserDayFocusRule_userId_weekday_projectId_key" ON "UserDayFocusRule"("userId", "weekday", "projectId");
CREATE INDEX "UserDayFocusRule_projectId_idx" ON "UserDayFocusRule"("projectId");

ALTER TABLE "ProjectCover" ADD CONSTRAINT "ProjectCover_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserDayFocus" ADD CONSTRAINT "UserDayFocus_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserDayFocus" ADD CONSTRAINT "UserDayFocus_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserDayFocusRule" ADD CONSTRAINT "UserDayFocusRule_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserDayFocusRule" ADD CONSTRAINT "UserDayFocusRule_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Feature flag, disabled: nothing shows or runs until the owner turns it on.
INSERT INTO "FeatureFlag" (
  "key", "enabled", "rolloutPercentage", "description", "createdAt", "updatedAt"
)
VALUES (
  'day_focus', false, 0,
  'Day focus: planned and worked projects per day, the Week by project widget, scheduler lean, agent proposals',
  CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
)
ON CONFLICT ("key") DO NOTHING;
