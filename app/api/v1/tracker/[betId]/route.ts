import { NextResponse } from "next/server";
import { getSessionOrDemo } from "@/lib/auth/session";
import { requireEligibility } from "@/lib/compliance/consent";
import { activityUserId, settleTrackedBet } from "@/lib/user-activity";
import { checkLimitsAfter } from "@/lib/rg/service";
import { apiError, parseBody } from "@/lib/api/error";
import { settleBetSchema } from "@/lib/api/schemas";
import { enforceRateLimit } from "@/lib/security/rate-limit";

export async function PATCH(request: Request, { params }: { params: Promise<{ betId: string }> }) {
  const limited = enforceRateLimit(request, "write");
  if (limited) return limited;
  const { betId } = await params; // a Promise from Next 15 on
  const session = await getSessionOrDemo();
  const ineligible = await requireEligibility(session);
  if (ineligible) return ineligible;
  const userId = await activityUserId(session);
  const parsed = await parseBody(request, settleBetSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  const updated = await settleTrackedBet(userId, betId, body.status, {
    cashOutAmount: body.cashOutAmount,
    cashOutStakePortion: body.cashOutStakePortion,
    closingDecimalOdds: body.closingDecimalOdds
  });

  if (!updated) return apiError("NOT_FOUND", "Bet not found.", 404);
  const limitWarnings = await checkLimitsAfter(userId, "bet_settled", betId); // RG stage C: warn, never block
  return NextResponse.json({ data: updated, limitWarnings });
}
