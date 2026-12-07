import { NextResponse } from "next/server";
import { getSessionOrDemo } from "@/lib/auth/session";
import { requireEligibility } from "@/lib/compliance/consent";
import { activityUserId, clearBankroll, getBankroll, setBankroll } from "@/lib/user-activity";
import { parseBody } from "@/lib/api/error";
import { bankrollSchema } from "@/lib/api/schemas";
import { enforceRateLimit } from "@/lib/security/rate-limit";

// Goes through lib/data-source.ts's USE_MOCK_DATA seam - see that file's
// getBankroll/setBankroll/clearBankroll for the real-mode requirement
// (needs AUTH_PROVIDER=clerk, not just USE_MOCK_DATA=false).

export async function GET() {
  const session = await getSessionOrDemo();
  const ineligible = await requireEligibility(session);
  if (ineligible) return ineligible;
  const userId = await activityUserId(session);
  return NextResponse.json({ data: await getBankroll(userId) });
}

export async function PATCH(request: Request) {
  const limited = enforceRateLimit(request, "write");
  if (limited) return limited;
  const session = await getSessionOrDemo();
  const ineligible = await requireEligibility(session);
  if (ineligible) return ineligible;
  const userId = await activityUserId(session);
  const parsed = await parseBody(request, bankrollSchema);
  if (!parsed.ok) return parsed.response;
  const settings = await setBankroll(userId, parsed.body);
  return NextResponse.json({ data: settings });
}

export async function DELETE(request: Request) {
  const limited = enforceRateLimit(request, "write");
  if (limited) return limited;
  const session = await getSessionOrDemo();
  const ineligible = await requireEligibility(session);
  if (ineligible) return ineligible;
  const userId = await activityUserId(session);
  await clearBankroll(userId);
  return NextResponse.json({ data: { ok: true } });
}
