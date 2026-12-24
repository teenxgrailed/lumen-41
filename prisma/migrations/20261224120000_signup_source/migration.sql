-- Where a sign-up came from (flag `signup_source`, off by default). Additive:
-- one new table, nothing else changes. Campaign labels and a referring host
-- name only; the row goes with its account.
CREATE TABLE "SignupSource" (
    "userId" TEXT NOT NULL,
    "source" TEXT,
    "medium" TEXT,
    "campaign" TEXT,
    "content" TEXT,
    "referrerHost" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SignupSource_pkey" PRIMARY KEY ("userId")
);

ALTER TABLE "SignupSource" ADD CONSTRAINT "SignupSource_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
