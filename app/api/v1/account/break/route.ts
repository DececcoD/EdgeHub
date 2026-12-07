/**
 * Breaks (responsible-gambling stage D, audit M15.04).
 *   GET -> { state, history }
 *   POST { action: "start", kind, duration, confirm: true } -> { state }
 *        A break can't be ended early or made shorter.
 *   POST { action: "return" } -> { state }
 *        Only after a self-exclusion has ended; access returns 24 hours later.
 * Not itself closed during a break: it is how a break is seen and extended.
 */
import { NextResponse } from "next/server";
import { getSessionOrDemo } from "@/lib/auth/session";
import { requireEligibility } from "@/lib/compliance/consent";
import { getBreakState, listBreakHistory, requestReturn, startBreak } from "@/lib/rg/break-service";
import { apiError, parseBody } from "@/lib/api/error";
import { breakActionSchema } from "@/lib/api/schemas";
import { enforceRateLimit } from "@/lib/security/rate-limit";

export async function GET() {
  const session = await getSessionOrDemo();
  const ineligible = await requireEligibility(session);
  if (ineligible) return ineligible;
  const [state, history] = await Promise.all([getBreakState(session), listBreakHistory(session)]);
  return NextResponse.json({ data: { state, history } });
}

export async function POST(request: Request) {
  const limited = enforceRateLimit(request, "write");
  if (limited) return limited;
  const session = await getSessionOrDemo();
  const ineligible = await requireEligibility(session);
  if (ineligible) return ineligible;
  const parsed = await parseBody(request, breakActionSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;
  const result = body.action === "return" ? await requestReturn(session) : await startBreak(session, body.kind, body.duration);
  if (!result.ok) return apiError(result.code, result.message, result.code === "DEMO_ACCOUNT" ? 403 : 409);
  return NextResponse.json({ data: { state: result.state } });
}
