-- "Where did you find Needt?". Existing accounts get sourceAsk = false and are
-- never asked; accounts made from now on get true.
ALTER TABLE "User"
  ADD COLUMN "sourceAsk" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "sourceShownAt" TIMESTAMP(3),
  ADD COLUMN "sourceChoice" TEXT,
  ADD COLUMN "sourceText" TEXT,
  ADD COLUMN "sourceAnsweredAt" TIMESTAMP(3);

ALTER TABLE "User" ALTER COLUMN "sourceAsk" SET DEFAULT true;
