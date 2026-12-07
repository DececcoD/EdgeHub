import { NextResponse } from "next/server";
import { getSessionOrDemo } from "@/lib/auth/session";
import { requireEligibility } from "@/lib/compliance/consent";
import { activityUserId, createPredictionPosition, listPredictionPositions } from "@/lib/user-activity";
import { parseBody } from "@/lib/api/error";
import { createPredictionPositionSchema } from "@/lib/api/schemas";
import { enforceRateLimit } from "@/lib/security/rate-limit";

export async function GET() {
  const session = await getSessionOrDemo();
  const ineligible = await requireEligibility(session);
  if (ineligible) return ineligible;
  const userId = await activityUserId(session);
  return NextResponse.json({ data: await listPredictionPositions(userId) });
}

export async function POST(request: Request) {
  const limited = enforceRateLimit(request, "write");
  if (limited) return limited;
  const session = await getSessionOrDemo();
  const ineligible = await requireEligibility(session);
  if (ineligible) return ineligible;
  const userId = await activityUserId(session);
  const parsed = await parseBody(request, createPredictionPositionSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  const position = await createPredictionPosition({
    userId,
    provider: body.provider,
    providerMarketId: body.providerMarketId,
    marketTitle: body.marketTitle,
    outcomeLabel: body.outcomeLabel,
    entryPrice: body.entryPrice,
    stakeAmount: body.stakeAmount,
    placedAt: body.placedAt ?? new Date().toISOString(),
    notes: body.notes
  });

  return NextResponse.json({ data: position }, { status: 201 });
}
