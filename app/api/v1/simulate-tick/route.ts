import { NextResponse } from "next/server";
import { getSessionOrDemo } from "@/lib/auth/session";
import { requireEligibility } from "@/lib/compliance/consent";
import { simulateMarketTick } from "@/lib/data-source";
import { apiError } from "@/lib/api/error";
import { realtimeBus } from "@/lib/realtime/bus";
import { enforceRateLimit } from "@/lib/security/rate-limit";

export async function POST(request: Request) {
  const limited = enforceRateLimit(request, "write");
  if (limited) return limited;
  const session = await getSessionOrDemo();
  const ineligible = await requireEligibility(session);
  if (ineligible) return ineligible;
  try {
    const result = await simulateMarketTick();
    // Alert evaluation reacts to this publish server-wide, via
    // lib/alerts/tick-listener.ts's subscription (wired up once at server
    // startup by instrumentation.ts) - it is deliberately NOT called
    // directly here. Calling it both here and from that listener would
    // double-evaluate every local tick, since publishing loops straight
    // back through the same listener.
    await realtimeBus.publish({ type: "odds_tick", ...result, at: new Date().toISOString() });
    return NextResponse.json(result);
  } catch (error) {
    return apiError("MOCK_ONLY_FEATURE", error instanceof Error ? error.message : String(error), 400);
  }
}
