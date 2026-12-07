import { NextResponse } from "next/server";
import { getSessionOrDemo } from "@/lib/auth/session";
import { requireEligibility } from "@/lib/compliance/consent";
import { requireNoBreak } from "@/lib/rg/break-guards";
import { activityUserId, addToWatchlist, removeFromWatchlist } from "@/lib/user-activity";
import { parseBody } from "@/lib/api/error";
import { watchlistSchema } from "@/lib/api/schemas";
import { enforceRateLimit } from "@/lib/security/rate-limit";

export async function POST(request: Request) {
  const limited = enforceRateLimit(request, "write");
  if (limited) return limited;
  const session = await getSessionOrDemo();
  const ineligible = await requireEligibility(session);
  if (ineligible) return ineligible;
  const onBreak = await requireNoBreak(session); // RG stage D: closed during a break
  if (onBreak) return onBreak;
  const userId = await activityUserId(session);
  const parsed = await parseBody(request, watchlistSchema);
  if (!parsed.ok) return parsed.response;
  await addToWatchlist(userId, parsed.body.outcomeId);
  return NextResponse.json({ data: { ok: true } }, { status: 201 });
}

export async function DELETE(request: Request) {
  const limited = enforceRateLimit(request, "write");
  if (limited) return limited;
  const session = await getSessionOrDemo();
  const ineligible = await requireEligibility(session);
  if (ineligible) return ineligible;
  const userId = await activityUserId(session);
  const parsed = await parseBody(request, watchlistSchema);
  if (!parsed.ok) return parsed.response;
  await removeFromWatchlist(userId, parsed.body.outcomeId);
  return NextResponse.json({ data: { ok: true } });
}
