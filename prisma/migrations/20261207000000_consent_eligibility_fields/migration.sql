-- Responsible-gambling stage A (audit M15.01, §7 #7): server-side consent record.
-- Additive only: three nullable columns and an index. No existing row is changed.
ALTER TABLE "consent_events" ADD COLUMN "policyVersion" TEXT,
ADD COLUMN "jurisdiction" TEXT,
ADD COLUMN "minAgeAttested" INTEGER;

-- CreateIndex
CREATE INDEX "consent_events_userId_kind_idx" ON "consent_events"("userId", "kind");
