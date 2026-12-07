/**
 * Page and API guards for breaks (responsible-gambling stage D, audit
 * M15.04). Kept apart from lib/rg/break-service.ts so that module stays free
 * of Next.js imports. lib/rg/break-coverage.test.ts checks every
 * betting-signal page and route uses these.
 */
import { redirect } from "next/navigation";
import { apiError } from "../api/error";
import { getBreakState } from "./break-service";
import { isBlocked, type BreakState } from "./breaks";
import type { MockSession } from "../types";

const MESSAGE: Record<BreakState["status"], string> = {
  none: "",
  cool_off: "You're on a cool-off break. Betting signals and alerts are paused until it ends.",
  self_exclusion: "You've self-excluded. Betting signals and alerts are closed until it ends.",
  return_wait: "Welcome back - access returns 24 hours after you asked to come back.",
  return_required: "Your self-exclusion has ended. Access stays closed until you choose to come back."
};

/** API guard for betting-signal routes (lib/rg/break-coverage.test.ts lists them). */
export async function requireNoBreak(session: MockSession) {
  const state = await getBreakState(session);
  if (!isBlocked(state)) return null;
  return apiError("ON_BREAK", MESSAGE[state.status], 403, { details: state });
}

/** Page guard for betting-signal pages: sends the user to /break. */
export async function redirectIfOnBreak(session: MockSession): Promise<void> {
  if (isBlocked(await getBreakState(session))) redirect("/break");
}

export const breakMessage = (s: BreakState) => MESSAGE[s.status];
