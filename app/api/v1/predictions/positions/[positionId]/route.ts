import { NextResponse } from "next/server";
import { getSessionOrDemo } from "@/lib/auth/session";
import { requireEligibility } from "@/lib/compliance/consent";
import { activityUserId, settleTrackedPredictionPosition } from "@/lib/user-activity";
import { checkLimitsAfter } from "@/lib/rg/service";
import { apiError, parseBody } from "@/lib/api/error";
import { settlePredictionPositionSchema } from "@/lib/api/schemas";
import { enforceRateLimit } from "@/lib/security/rate-limit";

export async function PATCH(request: Request, { params }: { params: Promise<{ positionId: string }> }) {
  const limited = enforceRateLimit(request, "write");
  if (limited) return limited;
  const { positionId } = await params; // a Promise from Next 15 on
  const session = await getSessionOrDemo();
  const ineligible = await requireEligibility(session);
  if (ineligible) return ineligible;
  const userId = await activityUserId(session);
  const parsed = await parseBody(request, settlePredictionPositionSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  const updated = await settleTrackedPredictionPosition(userId, positionId, body.status, {
    closingPrice: body.closingPrice
  });

  if (!updated) return apiError("NOT_FOUND", "Position not found.", 404);
  const limitWarnings = await checkLimitsAfter(userId, "position_settled", positionId); // RG stage C: warn, never block
  return NextResponse.json({ data: updated, limitWarnings });
}
