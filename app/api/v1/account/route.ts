/**
 * DELETE /api/v1/account { confirmEmail } - deletes the account and every row
 * stored about it (responsible-gambling stage B, audit M15.03, §7 #8). NOT
 * behind the eligibility gate: a locked-out user can still leave.
 *   200 { deleted: {table: count}, signInRemoved, warning? }; signs the browser out (mock auth)
 *   400 DEMO_ACCOUNT | CONFIRMATION_MISMATCH | VALIDATION_ERROR
 *   409 SUBSCRIPTION_ACTIVE - a live Stripe subscription must be cancelled first
 */
import { NextResponse } from "next/server";
import { getSessionOrDemo, SESSION_COOKIE } from "@/lib/auth/session";
import { deleteAccount } from "@/lib/account/account";
import { apiError, parseBody } from "@/lib/api/error";
import { deleteAccountSchema } from "@/lib/api/schemas";
import { enforceRateLimit } from "@/lib/security/rate-limit";

export async function DELETE(request: Request) {
  const limited = enforceRateLimit(request, "write");
  if (limited) return limited;
  const session = await getSessionOrDemo();
  const parsed = await parseBody(request, deleteAccountSchema);
  if (!parsed.ok) return parsed.response;

  const result = await deleteAccount(session, parsed.body.confirmEmail);
  if (!result.ok) return apiError(result.code, result.message, result.status);

  const response = NextResponse.json({ data: { deleted: result.deleted, signInRemoved: result.signInRemoved, warning: result.warning ?? null } });
  response.cookies.delete(SESSION_COOKIE); // signs the browser out (mock auth; Clerk clears its own session client-side)
  return response;
}
