-- What's new pop-ups v2 (owner, 19.12.26). Additive: five settings columns with
-- defaults, one new table. Nothing is changed or removed; the feature is behind
-- the `whats_new_v2` flag (off), so no one sees a difference until it is on.
ALTER TABLE "UserSettings"
  ADD COLUMN "whatsNewFeatures" TEXT NOT NULL DEFAULT 'popup',
  ADD COLUMN "whatsNewTips" TEXT NOT NULL DEFAULT 'notification',
  ADD COLUMN "whatsNewIntegrations" TEXT NOT NULL DEFAULT 'notification',
  ADD COLUMN "whatsNewFrequency" TEXT NOT NULL DEFAULT 'every',
  ADD COLUMN "whatsNewRemindSkipped" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "FeatureNudge" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "snoozedUntil" TIMESTAMP(3),
    "muted" BOOLEAN NOT NULL DEFAULT false,
    "skippedAt" TIMESTAMP(3),
    "remindedAt" TIMESTAMP(3),
    "actedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeatureNudge_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "FeatureNudge_userId_idx" ON "FeatureNudge"("userId");
CREATE UNIQUE INDEX "FeatureNudge_userId_slug_key" ON "FeatureNudge"("userId", "slug");

ALTER TABLE "FeatureNudge" ADD CONSTRAINT "FeatureNudge_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
