/**
 * Deposits, withdrawals and fees (audit M12.04), kept in the ledger apart
 * from betting results: they are never counted as profit or loss.
 *   GET  -> { entries (cash movements, written order), summary }
 *   POST { action: "add", type, amount, sportsbookKey?, effectiveAt? } -> { entry }
 *   POST { action: "reverse", entryId } -> { entry }   (undo a mistake; nothing is edited or deleted)
 */
import { NextResponse } from "next/server";
import { getSessionOrDemo } from "@/lib/auth/session";
import { requireEligibility } from "@/lib/compliance/consent";
import { activityUserId, addCashMovement, listLedgerEntries, reverseCashMovement } from "@/lib/user-activity";
import { cashMovementEntry, cashSummary, isCashMovement } from "@/lib/ledger/entries";
import { apiError, parseBody } from "@/lib/api/error";
import { cashMovementSchema } from "@/lib/api/schemas";
import { enforceRateLimit } from "@/lib/security/rate-limit";

export async function GET() {
  const session = await getSessionOrDemo();
  const ineligible = await requireEligibility(session);
  if (ineligible) return ineligible;
  const entries = (await listLedgerEntries(await activityUserId(session))).filter((e) => isCashMovement(e.type));
  return NextResponse.json({ data: { entries, summary: cashSummary(entries) } });
}

export async function POST(request: Request) {
  const limited = enforceRateLimit(request, "write");
  if (limited) return limited;
  const session = await getSessionOrDemo();
  const ineligible = await requireEligibility(session);
  if (ineligible) return ineligible;
  const userId = await activityUserId(session);
  const parsed = await parseBody(request, cashMovementSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  if (body.action === "reverse") {
    const result = await reverseCashMovement(userId, body.entryId);
    if (!result.ok) return apiError("REVERSAL_NOT_ALLOWED", result.reason, 409);
    return NextResponse.json({ data: { entry: result.entry } }, { status: 201 });
  }
  const check = cashMovementEntry(body.type, body.amount, body.effectiveAt ?? new Date().toISOString());
  if (!check.ok) return apiError("VALIDATION_ERROR", check.reason, 400);
  const entry = await addCashMovement(userId, check.draft, body.sportsbookKey ?? null);
  return NextResponse.json({ data: { entry } }, { status: 201 });
}
