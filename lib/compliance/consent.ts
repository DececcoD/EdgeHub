/**
 * The one seam for age/jurisdiction and policy consent (responsible-gambling
 * stage A, audit M15.01, §7 #7). Before this, the age confirmation was a
 * checkbox the server never saw; now the agreement is recorded on the server
 * and every signed-in page and account API checks it.
 *
 * Where records live:
 *   USE_MOCK_DATA="false" or AUTH_PROVIDER="clerk" -> Postgres consent_events
 *     (a real person's agreement must survive restarts);
 *   otherwise (the mock prototype)                -> memory (lib/mock/consent.ts).
 * There is no fallback between the two: a database error is an error.
 *
 * Checked per request, against the CURRENT rules (lib/compliance/eligibility.ts),
 * so a new policy version or a tightened rule applies at the next request.
 */
import { activityUserId } from "../user-activity";
import { apiError } from "../api/error";
import * as mem from "../mock/consent";
import * as db from "../db/consent";
import {
  ELIGIBILITY_VERSION,
  PRIVACY_VERSION,
  TERMS_VERSION,
  evaluateConsent,
  jurisdictionAllowed,
  jurisdictionName,
  readEligibilityRules,
  type EligibilityVerdict
} from "./eligibility";
import type { ConsentRecord, ConsentSource } from "./consent-types";
import type { MockSession } from "../types";

export const consentStore = (): "postgres" | "memory" =>
  process.env.USE_MOCK_DATA === "false" || process.env.AUTH_PROVIDER === "clerk" ? "postgres" : "memory";

export async function getEligibility(session: MockSession): Promise<EligibilityVerdict> {
  const rules = readEligibilityRules();
  const userId = await activityUserId(session);
  const state = consentStore() === "postgres" ? await db.getConsentState(userId) : mem.getConsentState(userId);
  return evaluateConsent(rules, state);
}

export async function listConsents(session: MockSession): Promise<ConsentRecord[]> {
  const userId = await activityUserId(session);
  return consentStore() === "postgres" ? db.listConsents(userId) : mem.listConsents(userId);
}

export type RecordConsentResult = { ok: true; records: ConsentRecord[] } | { ok: false; code: "JURISDICTION_NOT_ELIGIBLE"; message: string };

/**
 * Records agreement to the current terms, privacy policy and eligibility
 * wording. Refuses a jurisdiction outside the configured list and records
 * nothing in that case (no data kept about someone who can't use the service).
 */
export async function recordConsent(session: MockSession, input: { jurisdiction: string; source: ConsentSource }): Promise<RecordConsentResult> {
  const rules = readEligibilityRules();
  if (!jurisdictionAllowed(rules, input.jurisdiction)) {
    return { ok: false, code: "JURISDICTION_NOT_ELIGIBLE", message: `EdgeHub isn't available in ${jurisdictionName(input.jurisdiction)} yet.` };
  }
  const userId = await activityUserId(session);
  const consent = {
    source: input.source,
    jurisdiction: input.jurisdiction,
    minAgeAttested: rules.minAge,
    kinds: [
      { kind: "age_jurisdiction" as const, policyVersion: ELIGIBILITY_VERSION },
      { kind: "terms" as const, policyVersion: TERMS_VERSION },
      { kind: "privacy" as const, policyVersion: PRIVACY_VERSION }
    ]
  };
  const records = consentStore() === "postgres" ? await db.recordConsent(userId, consent) : mem.recordConsent(userId, consent);
  return { ok: true, records };
}

/**
 * API guard. Every handler under app/api/v1 calls this right after resolving
 * the session (lib/compliance/eligibility-coverage.test.ts enforces it), so
 * nothing account-scoped or signal-bearing is served before the user has
 * confirmed eligibility. Returns a 403 response, or null to continue.
 */
export async function requireEligibility(session: MockSession) {
  const verdict = await getEligibility(session);
  if (verdict.ok) return null;
  const message =
    verdict.reason === "jurisdiction_not_allowed"
      ? `EdgeHub isn't available in ${jurisdictionName(verdict.jurisdiction)}.`
      : "Confirm your age and location, and agree to the current terms, before using EdgeHub.";
  return apiError("ELIGIBILITY_REQUIRED", message, 403, { details: { reason: verdict.reason } });
}
