import { NextResponse } from "next/server";
import { getSessionOrDemo } from "@/lib/auth/session";
import { requireEligibility } from "@/lib/compliance/consent";
import { activityUserId, captureClosingLines } from "@/lib/user-activity";
import { captureException } from "@/lib/observability";
import { checkLimitsAfter } from "@/lib/rg/service";
import { runAutoSettlement } from "@/lib/tracker/auto-settle";
import { enforceRateLimit } from "@/lib/security/rate-limit";

/**
 * Runs lib/tracker/settlement.ts's confidence-gated matching against the
 * caller's own open bets - auto-confirms anything at or above
 * AUTO_SETTLE_CONFIDENCE_THRESHOLD, returns the rest as suggestions for
 * the Tracker page's pending-review panel to show. Triggered from the
 * Tracker page itself (see components/tracker/auto-settle-panel.tsx) -
 * not yet wired to the same realtime-tick path lib/alerts/evaluate.ts
 * uses, a disclosed scope choice, see DECISIONS.md item 7.
 */
export async function POST(request: Request) {
  const limited = enforceRateLimit(request, "write");
  if (limited) return limited;
  const session = await getSessionOrDemo();
  const ineligible = await requireEligibility(session);
  if (ineligible) return ineligible;
  const userId = await activityUserId(session);
  // CLV capture for bets whose game has started; it must never stop settlement from running
  await captureClosingLines(userId).catch((e) => captureException(e, { route: "tracker/auto-settle", step: "clv_capture" }));
  const result = await runAutoSettlement(userId);
  // RG stage C: warn, never block. Only when something actually settled - the tracker page calls this on
  // every visit, and checking each time would record the same reached limit again on each page view.
  const limitWarnings = result.autoConfirmed.length ? await checkLimitsAfter(userId, "auto_settled", null) : [];
  return NextResponse.json({ data: result, limitWarnings });
}
