import { NextResponse } from "next/server";
import { getSessionOrDemo } from "@/lib/auth/session";
import { requireEligibility } from "@/lib/compliance/consent";
import { getEntitlements, hasQuotaRemaining } from "@/lib/billing/entitlements";
import { activityUserId, countBets, createBet, listBets } from "@/lib/user-activity";
import { checkLimitsAfter } from "@/lib/rg/service";
import { apiError, parseBody } from "@/lib/api/error";
import { createBetSchema } from "@/lib/api/schemas";
import { checkBetLine } from "@/lib/tracker/bet-line";
import { enforceRateLimit } from "@/lib/security/rate-limit";

export async function GET() {
  const session = await getSessionOrDemo();
  const ineligible = await requireEligibility(session);
  if (ineligible) return ineligible;
  const userId = await activityUserId(session);
  return NextResponse.json({ data: await listBets(userId) });
}

export async function POST(request: Request) {
  const limited = enforceRateLimit(request, "write");
  if (limited) return limited;
  const session = await getSessionOrDemo();
  const ineligible = await requireEligibility(session);
  if (ineligible) return ineligible;
  const userId = await activityUserId(session);
  const entitlements = getEntitlements(session.plan);
  const existingCount = await countBets(userId);

  if (!hasQuotaRemaining(entitlements.betTrackerLimit, existingCount)) {
    return apiError(
      "TRACKER_LIMIT_REACHED",
      `The ${entitlements.label} plan supports up to ${entitlements.betTrackerLimit} tracked bets.`,
      429
    );
  }

  const parsed = await parseBody(request, createBetSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;
  const betLine = checkBetLine(body.marketType, body.side, body.line); // spread/total auto-settlement needs a consistent side and line
  if (!betLine.ok) return apiError("VALIDATION_ERROR", betLine.reason, 400);

  const bet = await createBet({
    userId,
    eventId: body.eventId,
    eventLabel: body.eventLabel,
    leagueKey: body.leagueKey,
    marketType: body.marketType,
    selectionLabel: body.selectionLabel,
    sportsbookKey: body.sportsbookKey,
    placedAt: body.placedAt ?? new Date().toISOString(),
    oddsAmerican: body.oddsAmerican,
    stakeAmount: body.stakeAmount,
    notes: body.notes,
    side: betLine.value.side,
    line: betLine.value.line
  });

  // Responsible-gambling stage C: warn and record when a self-set limit is reached; never block.
  const limitWarnings = await checkLimitsAfter(userId, "bet_logged", bet.id);
  return NextResponse.json({ data: bet, limitWarnings }, { status: 201 });
}
