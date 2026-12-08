import { NextResponse } from "next/server";
import { getSessionOrDemo } from "@/lib/auth/session";
import { requireEligibility } from "@/lib/compliance/consent";
import { getEntitlements, hasQuotaRemaining } from "@/lib/billing/entitlements";
import { activityUserId, countBets, createBet } from "@/lib/user-activity";
import { checkLimitsAfter } from "@/lib/rg/service";
import { validateCsv } from "@/lib/tracker/csv";
import { parseBody } from "@/lib/api/error";
import { importCsvSchema } from "@/lib/api/schemas";
import { enforceRateLimit } from "@/lib/security/rate-limit";

export async function POST(request: Request) {
  const limited = enforceRateLimit(request, "write");
  if (limited) return limited;
  const session = await getSessionOrDemo();
  const ineligible = await requireEligibility(session);
  if (ineligible) return ineligible;
  const userId = await activityUserId(session);
  const entitlements = getEntitlements(session.plan);
  const parsed = await parseBody(request, importCsvSchema);
  if (!parsed.ok) return parsed.response;
  const { csv } = parsed.body;

  const { valid, rejected } = validateCsv(csv);
  const existingCount = await countBets(userId);
  const createdBets = [];
  const skippedForLimit: number[] = [];

  for (const row of valid) {
    if (!hasQuotaRemaining(entitlements.betTrackerLimit, existingCount + createdBets.length)) {
      skippedForLimit.push(row.rowNumber);
      continue;
    }
    createdBets.push(
      await createBet({
        userId,
        eventId: `import_${row.rowNumber}_${Date.now()}`,
        eventLabel: row.eventLabel,
        leagueKey: row.leagueKey,
        marketType: row.marketType,
        selectionLabel: row.selectionLabel,
        sportsbookKey: row.sportsbookKey,
        placedAt: row.placedAt,
        oddsAmerican: row.oddsAmerican,
        stakeAmount: row.stakeAmount,
        notes: row.notes,
        side: row.side,
        line: row.line,
        source: "csv_import"
      })
    );
  }

  const limitWarnings = createdBets.length ? await checkLimitsAfter(userId, "bets_imported", null) : []; // RG stage C: warn, never block
  return NextResponse.json({
    limitWarnings,
    created: createdBets.length,
    rejected,
    skippedForPlanLimit: skippedForLimit
  });
}
