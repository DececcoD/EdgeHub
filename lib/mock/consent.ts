/**
 * In-memory consent records (mock data mode). Like the rest of mock mode,
 * this resets on restart. The shared demo account counts as having agreed
 * to the current versions with no jurisdiction declared: it is a fixture,
 * so the prototype stays browsable without a sign-up. Real data mode never
 * uses this file (see lib/compliance/consent.ts).
 */
import { DEMO_USER_EMAIL, getUserById } from "../auth/user-store";
import { ELIGIBILITY_VERSION, PRIVACY_VERSION, TERMS_VERSION, stateFromRecords, type ConsentState } from "../compliance/eligibility";
import type { ConsentInput, ConsentRecord } from "../compliance/consent-types";

const recordsByUser = new Map<string, ConsentRecord[]>();
let seq = 1;

export function recordConsent(userId: string, input: ConsentInput): ConsentRecord[] {
  const at = new Date().toISOString();
  const rows: ConsentRecord[] = input.kinds.map((k) => ({
    id: `consent_${(seq++).toString(36)}`,
    userId,
    kind: k.kind,
    source: input.source,
    policyVersion: k.policyVersion,
    jurisdiction: k.kind === "age_jurisdiction" ? input.jurisdiction : null,
    minAgeAttested: k.kind === "age_jurisdiction" ? input.minAgeAttested : null,
    consentedAt: at
  }));
  recordsByUser.set(userId, [...(recordsByUser.get(userId) ?? []), ...rows]);
  return rows;
}

export function listConsents(userId: string): ConsentRecord[] {
  return [...(recordsByUser.get(userId) ?? [])].reverse();
}

export function getConsentState(userId: string): ConsentState {
  if (getUserById(userId)?.email === DEMO_USER_EMAIL && !recordsByUser.has(userId)) {
    return {
      eligibility: { policyVersion: ELIGIBILITY_VERSION, jurisdiction: null, minAgeAttested: null },
      termsVersion: TERMS_VERSION,
      privacyVersion: PRIVACY_VERSION
    };
  }
  return stateFromRecords(listConsents(userId));
}

export function deleteConsents(userId: string): number {
  const n = recordsByUser.get(userId)?.length ?? 0;
  recordsByUser.delete(userId);
  return n;
}
