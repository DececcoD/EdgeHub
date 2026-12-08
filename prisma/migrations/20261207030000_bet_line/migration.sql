-- Spread/total auto-settlement: the bettor's side and line on tracked bets. Two nullable columns; existing rows unchanged.
-- AlterTable
ALTER TABLE "bet_entries" ADD COLUMN     "line" DECIMAL(6,2),
ADD COLUMN     "selectionSide" TEXT;

