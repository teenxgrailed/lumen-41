-- Creem checkouts opened and not granted yet (24.12.2026). Additive only.
-- Checkout asks Creem about them before selling another, so a payment whose
-- webhook has not landed is not charged twice. No backfill; rollback leaves it.
CREATE TABLE "CreemCheckoutAttempt" (
    "creemCheckoutId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "checkoutUrl" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "alertedAt" TIMESTAMP(3),

    CONSTRAINT "CreemCheckoutAttempt_pkey" PRIMARY KEY ("creemCheckoutId")
);

CREATE INDEX "CreemCheckoutAttempt_userId_createdAt_idx" ON "CreemCheckoutAttempt"("userId", "createdAt");

ALTER TABLE "CreemCheckoutAttempt" ADD CONSTRAINT "CreemCheckoutAttempt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
