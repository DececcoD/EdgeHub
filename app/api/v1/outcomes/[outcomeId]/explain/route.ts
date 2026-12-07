import { NextResponse } from "next/server";
import { getSessionOrDemo } from "@/lib/auth/session";
import { requireEligibility } from "@/lib/compliance/consent";
import { requireNoBreak } from "@/lib/rg/break-guards";
import { getEntitlements, hasQuotaRemaining } from "@/lib/billing/entitlements";
import { activityUserId, getAiUsageToday, incrementAiUsage } from "@/lib/user-activity";
import { explainOutcome } from "@/lib/ai/explain";
import { apiError } from "@/lib/api/error";
import { enforceRateLimit } from "@/lib/security/rate-limit";

export async function POST(request: Request, { params }: { params: Promise<{ outcomeId: string }> }) {
  const limited = enforceRateLimit(request, "explain");
  if (limited) return limited;
  const { outcomeId } = await params; // a Promise from Next 15 on
  const session = await getSessionOrDemo();
  const ineligible = await requireEligibility(session);
  if (ineligible) return ineligible;
  const onBreak = await requireNoBreak(session); // RG stage D: closed during a break
  if (onBreak) return onBreak;
  const userId = await activityUserId(session);
  const entitlements = getEntitlements(session.plan);
  const used = await getAiUsageToday(userId);

  if (!hasQuotaRemaining(entitlements.aiExplanationsPerDay, used)) {
    return apiError(
      "AI_QUOTA_EXCEEDED",
      `Daily AI explanation limit reached for the ${entitlements.label} plan (${entitlements.aiExplanationsPerDay}/day).`,
      429,
      { retryable: false }
    );
  }

  const result = await explainOutcome(outcomeId);
  if (!result) return apiError("MARKET_STALE", "This outcome could not be resolved.", 404);

  if (!result.cached) await incrementAiUsage(userId);

  return NextResponse.json({ ...result, quota: { used: await getAiUsageToday(userId), limit: entitlements.aiExplanationsPerDay } });
}
