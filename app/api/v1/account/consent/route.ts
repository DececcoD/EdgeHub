/**
 * Age/jurisdiction and policy consent (responsible-gambling stage A, audit
 * M15.01, §7 #7). The one /api/v1 route that does not require eligibility:
 * it is how a user becomes eligible.
 *
 *   GET  -> { eligible, reason, rules, history }
 *   POST { jurisdiction, ageConfirmed: true, termsAccepted: true, source? } -> 201
 *        403 JURISDICTION_NOT_ELIGIBLE (nothing recorded) when the state is not allowed.
 */
import { NextResponse } from "next/server";
import { getSessionOrDemo } from "@/lib/auth/session";
import { getEligibility, listConsents, recordConsent } from "@/lib/compliance/consent";
import { readEligibilityRules } from "@/lib/compliance/eligibility";
import { apiError, parseBody } from "@/lib/api/error";
import { recordConsentSchema } from "@/lib/api/schemas";
import { enforceRateLimit } from "@/lib/security/rate-limit";

export async function GET() {
  const session = await getSessionOrDemo();
  const verdict = await getEligibility(session);
  return NextResponse.json({
    data: {
      eligible: verdict.ok,
      reason: verdict.ok ? null : verdict.reason,
      rules: readEligibilityRules(),
      history: await listConsents(session)
    }
  });
}

export async function POST(request: Request) {
  const limited = enforceRateLimit(request, "write");
  if (limited) return limited;
  const session = await getSessionOrDemo();
  const parsed = await parseBody(request, recordConsentSchema);
  if (!parsed.ok) return parsed.response;

  const result = await recordConsent(session, { jurisdiction: parsed.body.jurisdiction, source: parsed.body.source });
  if (!result.ok) return apiError(result.code, result.message, 403);
  return NextResponse.json({ data: result.records }, { status: 201 });
}
