-- CLV capture: provenance of a bet's closing price. Additive columns only.
-- AlterTable
ALTER TABLE "bet_entries" ADD COLUMN     "closingCheckedAt" TIMESTAMP(3),
ADD COLUMN     "closingObservedAt" TIMESTAMP(3),
ADD COLUMN     "closingSnapshotId" TEXT,
ADD COLUMN     "closingSource" TEXT,
ADD COLUMN     "closingUnavailableReason" TEXT;


-- Closing prices that already exist could only have been entered by the user.
UPDATE "bet_entries" SET "closingSource" = 'user' WHERE "closingDecimalOdds" IS NOT NULL;
