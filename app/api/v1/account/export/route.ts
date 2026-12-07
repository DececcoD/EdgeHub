/**
 * GET /api/v1/account/export - everything EdgeHub stores about the account,
 * as a JSON download (responsible-gambling stage B, audit M15.03, §7 #8).
 * Free on every plan and NOT behind the eligibility gate: a locked-out user
 * can still take their data.
 */
import { getSessionOrDemo } from "@/lib/auth/session";
import { exportAccount } from "@/lib/account/account";
import { enforceRateLimit } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const limited = enforceRateLimit(request, "write"); // a full export is a heavy read; same budget as writes
  if (limited) return limited;
  const session = await getSessionOrDemo();
  const data = await exportAccount(session);
  const day = new Date().toISOString().slice(0, 10);
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="edgehub-account-export-${day}.json"`,
      "Cache-Control": "no-store"
    }
  });
}
