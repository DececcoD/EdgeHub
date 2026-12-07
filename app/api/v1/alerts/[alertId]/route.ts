import { NextResponse } from "next/server";
import { getSessionOrDemo } from "@/lib/auth/session";
import { requireEligibility } from "@/lib/compliance/consent";
import { activityUserId, deleteAlert, setAlertStatus } from "@/lib/user-activity";
import { apiError, parseBody } from "@/lib/api/error";
import { updateAlertStatusSchema } from "@/lib/api/schemas";
import { enforceRateLimit } from "@/lib/security/rate-limit";

export async function PATCH(request: Request, { params }: { params: Promise<{ alertId: string }> }) {
  const limited = enforceRateLimit(request, "write");
  if (limited) return limited;
  const { alertId } = await params; // a Promise from Next 15 on
  const session = await getSessionOrDemo();
  const ineligible = await requireEligibility(session);
  if (ineligible) return ineligible;
  const userId = await activityUserId(session);
  const parsed = await parseBody(request, updateAlertStatusSchema);
  if (!parsed.ok) return parsed.response;
  const updated = await setAlertStatus(userId, alertId, parsed.body.status);
  if (!updated) return apiError("NOT_FOUND", "Alert not found.", 404);
  return NextResponse.json({ data: updated });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ alertId: string }> }) {
  const limited = enforceRateLimit(request, "write");
  if (limited) return limited;
  const { alertId } = await params; // a Promise from Next 15 on
  const session = await getSessionOrDemo();
  const ineligible = await requireEligibility(session);
  if (ineligible) return ineligible;
  const userId = await activityUserId(session);
  const ok = await deleteAlert(userId, alertId);
  if (!ok) return apiError("NOT_FOUND", "Alert not found.", 404);
  return NextResponse.json({ data: { deleted: true } });
}
