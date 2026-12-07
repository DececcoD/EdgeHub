/**
 * Self-set spending and loss limits (responsible-gambling stage C, audit
 * M15.02). They warn and are recorded; they never block logging a bet,
 * because EdgeHub can't stop a bet at a sportsbook.
 *   GET -> { settings, usage, breaches, events, scopeNote }
 *   PUT { kind, period, amount | null } -> { setting, applied: "now" | "after_delay" | "unchanged" }
 *       Tightening applies at once; raising or removing waits 24 hours.
 */
import { NextResponse } from "next/server";
import { getSessionOrDemo } from "@/lib/auth/session";
import { requireEligibility } from "@/lib/compliance/consent";
import { activityUserId } from "@/lib/user-activity";
import { getLimitStatus, listLimitEvents, setLimit } from "@/lib/rg/service";
import { LIMIT_SCOPE_NOTE } from "@/lib/rg/limits";
import { parseBody } from "@/lib/api/error";
import { setLimitSchema } from "@/lib/api/schemas";
import { enforceRateLimit } from "@/lib/security/rate-limit";

export async function GET() {
  const session = await getSessionOrDemo();
  const ineligible = await requireEligibility(session);
  if (ineligible) return ineligible;
  const userId = await activityUserId(session);
  const [status, events] = await Promise.all([getLimitStatus(userId), listLimitEvents(userId)]);
  return NextResponse.json({ data: { ...status, events, scopeNote: LIMIT_SCOPE_NOTE } });
}

export async function PUT(request: Request) {
  const limited = enforceRateLimit(request, "write");
  if (limited) return limited;
  const session = await getSessionOrDemo();
  const ineligible = await requireEligibility(session);
  if (ineligible) return ineligible;
  const userId = await activityUserId(session);
  const parsed = await parseBody(request, setLimitSchema);
  if (!parsed.ok) return parsed.response;
  const change = await setLimit(userId, parsed.body.kind, parsed.body.period, parsed.body.amount);
  return NextResponse.json({ data: change });
}
