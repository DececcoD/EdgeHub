-- Deposits, withdrawals and fees (audit M12.04): the bet link becomes optional (still RESTRICT on delete); optional sportsbook and reversal link. Existing rows unchanged.
-- AlterTable
ALTER TABLE "ledger_entries" ADD COLUMN     "reversesId" TEXT,
ADD COLUMN     "sportsbookId" TEXT,
ALTER COLUMN "betEntryId" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "ledger_entries_reversesId_key" ON "ledger_entries"("reversesId");

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_sportsbookId_fkey" FOREIGN KEY ("sportsbookId") REFERENCES "sportsbooks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_reversesId_fkey" FOREIGN KEY ("reversesId") REFERENCES "ledger_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

