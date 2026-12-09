-- Scheduled ingestion: what each run fetched and what it cost. Additive columns and an index; existing runs unchanged.
-- AlterTable
ALTER TABLE "ingestion_runs" ADD COLUMN     "creditsUsed" INTEGER,
ADD COLUMN     "kind" TEXT,
ADD COLUMN     "league" TEXT;

-- CreateIndex
CREATE INDEX "ingestion_runs_providerId_kind_league_startedAt_idx" ON "ingestion_runs"("providerId", "kind", "league", "startedAt");

