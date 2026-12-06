/**
 * M03.01 historical migration CLI - see lib/markets/line-migration.ts.
 *
 *   npm run db:migrate-lines                       # dry run: prints the plan, changes nothing
 *   npm run db:migrate-lines -- --apply --audit <file.json>
 *   npm run db:migrate-lines -- --rollback [--delete-derived]
 *
 * --apply requires --audit: the full list of moved snapshots (old and new
 * market/outcome IDs) is written there BEFORE the command reports success.
 * Take a database backup first (REVERT_LOG.md).
 */
import "dotenv/config";
import { writeFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { applyLineMigration, rollbackLineMarkets } from "../lib/markets/line-migration";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const prisma = new PrismaClient();
  try {
    if (process.argv.includes("--rollback")) {
      const summary = await rollbackLineMarkets(prisma, { deleteDerived: process.argv.includes("--delete-derived") });
      console.log(JSON.stringify({ action: "rollback", summary }, null, 2));
      return;
    }

    const apply = process.argv.includes("--apply");
    const auditPath = arg("--audit");
    if (apply && !auditPath) throw new Error("--apply needs --audit <file.json> (where the record of every moved snapshot is written).");

    const { plan, summary, moved } = await applyLineMigration(prisma, { dryRun: !apply });
    const report = {
      action: apply ? "apply" : "dry-run",
      at: new Date().toISOString(),
      summary,
      linesPlanned: new Set(plan.moves.map((m) => `${m.eventId}|${m.marketType}|${m.lineKey}`)).size,
      legacyMarketIds: plan.legacyMarketIds,
      unplaceable: plan.unplaceable
    };
    if (apply && auditPath) writeFileSync(auditPath, JSON.stringify({ ...report, moved }, null, 2));
    console.log(JSON.stringify({ ...report, legacyMarketIds: plan.legacyMarketIds.length, auditFile: auditPath ?? null }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
