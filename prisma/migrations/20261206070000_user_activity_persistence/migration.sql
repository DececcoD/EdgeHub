-- CreateEnum
CREATE TYPE "PredictionPositionStatus" AS ENUM ('open', 'won', 'lost', 'void');

-- DropForeignKey
ALTER TABLE "alert_events" DROP CONSTRAINT "alert_events_alertId_fkey";

-- AlterTable
ALTER TABLE "alert_events" ADD COLUMN     "userId" TEXT NOT NULL,
ALTER COLUMN "alertId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "alerts" ADD COLUMN     "lastTriggeredAt" TIMESTAMP(3),
ADD COLUMN     "subjectLabel" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "bet_entries" ADD COLUMN     "eventLabel" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "leagueKey" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "oddsAmerican" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "selectionLabel" TEXT NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "prediction_positions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerMarketId" TEXT NOT NULL,
    "marketTitle" TEXT NOT NULL,
    "outcomeLabel" TEXT NOT NULL,
    "entryPrice" DECIMAL(8,6) NOT NULL,
    "stakeAmount" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "placedAt" TIMESTAMP(3) NOT NULL,
    "status" "PredictionPositionStatus" NOT NULL DEFAULT 'open',
    "closingPrice" DECIMAL(8,6),
    "notesEncrypted" TEXT,
    "netProfit" DECIMAL(12,2) NOT NULL,
    "returnedAmount" DECIMAL(12,2) NOT NULL,
    "history" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "prediction_positions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_usage_days" (
    "userId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ai_usage_days_pkey" PRIMARY KEY ("userId","day")
);

-- CreateIndex
CREATE INDEX "prediction_positions_userId_placedAt_idx" ON "prediction_positions"("userId", "placedAt");

-- CreateIndex
CREATE INDEX "alert_events_userId_triggeredAt_idx" ON "alert_events"("userId", "triggeredAt");

-- CreateIndex
CREATE INDEX "alerts_userId_createdAt_idx" ON "alerts"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "alerts_status_idx" ON "alerts"("status");

-- CreateIndex
CREATE INDEX "bet_settlements_betEntryId_settledAt_idx" ON "bet_settlements"("betEntryId", "settledAt");

-- CreateIndex
CREATE UNIQUE INDEX "watchlist_items_watchlistId_outcomeId_key" ON "watchlist_items"("watchlistId", "outcomeId");

-- CreateIndex
CREATE UNIQUE INDEX "watchlists_userId_name_key" ON "watchlists"("userId", "name");

-- AddForeignKey
ALTER TABLE "alert_events" ADD CONSTRAINT "alert_events_alertId_fkey" FOREIGN KEY ("alertId") REFERENCES "alerts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert_events" ADD CONSTRAINT "alert_events_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prediction_positions" ADD CONSTRAINT "prediction_positions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_usage_days" ADD CONSTRAINT "ai_usage_days_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

