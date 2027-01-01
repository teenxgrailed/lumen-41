-- Additive: counts of the log rows the daily cleanup removes.
CREATE TABLE "LogSummary" (
    "day" DATE NOT NULL,
    "level" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "count" INTEGER NOT NULL,

    CONSTRAINT "LogSummary_pkey" PRIMARY KEY ("day","level","source","kind")
);
