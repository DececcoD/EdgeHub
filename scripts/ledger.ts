/**
 * Ledger maintenance (backlog #11): bets and prediction positions.
 *   npm run ledger -- check              list bets and positions whose ledger doesn't reconcile (exit 1 if any)
 *   npm run ledger -- backfill           dry run: how many have no ledger yet, and what would be written
 *   npm run ledger -- backfill --apply   write it (only for those with no entries; safe to run twice)
 * Uses DATABASE_URL (real data). Writes nothing without --apply.
 */
import "dotenv/config";
import { backfillLedger, findLedgerMismatches, findPositionLedgerMismatches } from "../lib/db/ledger";
import { prisma } from "../lib/db/prisma";

async function main() {
  const [command, ...flags] = process.argv.slice(2);
  if (command === "check") {
    const mismatches = await findLedgerMismatches();
    const positions = await findPositionLedgerMismatches();
    console.log(mismatches.length ? `${mismatches.length} bet(s) don't reconcile:` : "Ledger reconciles for every bet.");
    for (const m of mismatches) console.log(`  ${m.betId}: expected ${m.expected.toFixed(2)}, ledger ${m.actual.toFixed(2)}`);
    console.log(positions.length ? `${positions.length} prediction position(s) don't reconcile:` : "Ledger reconciles for every prediction position.");
    for (const m of positions) console.log(`  ${m.positionId}: expected ${m.expected.toFixed(2)}, ledger ${m.actual.toFixed(2)}`);
    process.exitCode = mismatches.length || positions.length ? 1 : 0;
  } else if (command === "backfill") {
    const apply = flags.includes("--apply");
    const r = await backfillLedger({ apply });
    console.log(`${apply ? "Backfilled" : "Dry run:"} ${r.betsWithoutLedger} bet(s) and ${r.positionsWithoutLedger} prediction position(s) without a ledger; ${r.entriesWritten} entr${r.entriesWritten === 1 ? "y" : "ies"} ${apply ? "written" : "would be written"}.`);
  } else {
    console.log("Usage: npm run ledger -- check | backfill [--apply]");
    process.exitCode = 2;
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
