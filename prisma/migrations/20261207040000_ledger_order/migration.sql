-- Bet ledger (backlog #11): insertion order and lookup indexes. Additive; ledger_entries was never written to before this change.
-- AlterTable
ALTER TABLE "ledger_entries" ADD COLUMN     "seq" SERIAL NOT NULL;

-- CreateIndex
CREATE INDEX "ledger_entries_userId_seq_idx" ON "ledger_entries"("userId", "seq");

-- CreateIndex
CREATE INDEX "ledger_entries_betEntryId_idx" ON "ledger_entries"("betEntryId");

