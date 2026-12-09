-- Prediction positions in the ledger (audit M12.04 follow-up). Additive: existing rows unchanged.
-- AlterTable
ALTER TABLE "ledger_entries" ADD COLUMN     "predictionPositionId" TEXT;

-- CreateIndex
CREATE INDEX "ledger_entries_predictionPositionId_idx" ON "ledger_entries"("predictionPositionId");

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_predictionPositionId_fkey" FOREIGN KEY ("predictionPositionId") REFERENCES "prediction_positions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A ledger row belongs to at most one bet or one prediction position (neither = a cash movement).
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_one_owner" CHECK (num_nonnulls("betEntryId", "predictionPositionId") <= 1);
