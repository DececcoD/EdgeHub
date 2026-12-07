/**
 * Postgres consent records (responsible-gambling stage A, audit M15.01):
 * `consent_events`, append-only - a new agreement is a new row and earlier
 * rows are kept as the history. Takes the `users.id` that
 * lib/user-activity.ts's activityUserId() resolves.
 */
import { prisma } from "./prisma";
import { stateFromRecords, type ConsentState } from "../compliance/eligibility";
import type { ConsentInput, ConsentRecord } from "../compliance/consent-types";

const KINDS = ["age_jurisdiction", "terms", "privacy"];

function toRecord(r: { id: string; userId: string | null; kind: string; source: string; policyVersion: string | null; jurisdiction: string | null; minAgeAttested: number | null; consentedAt: Date }): ConsentRecord {
  return { ...r, userId: r.userId ?? "", consentedAt: r.consentedAt.toISOString() };
}

export async function recordConsent(userId: string, input: ConsentInput): Promise<ConsentRecord[]> {
  const at = new Date();
  const rows = await prisma.$transaction(
    input.kinds.map((k) =>
      prisma.consentEvent.create({
        data: {
          userId,
          kind: k.kind,
          source: input.source,
          policyVersion: k.policyVersion,
          jurisdiction: k.kind === "age_jurisdiction" ? input.jurisdiction : null,
          minAgeAttested: k.kind === "age_jurisdiction" ? input.minAgeAttested : null,
          consentedAt: at
        }
      })
    )
  );
  return rows.map(toRecord);
}

export async function listConsents(userId: string): Promise<ConsentRecord[]> {
  const rows = await prisma.consentEvent.findMany({
    where: { userId, kind: { in: KINDS } },
    orderBy: [{ consentedAt: "desc" }, { id: "desc" }]
  });
  return rows.map(toRecord);
}

export async function getConsentState(userId: string): Promise<ConsentState> {
  // One small indexed query per request: the newest row of each kind.
  const rows = await prisma.consentEvent.findMany({
    where: { userId, kind: { in: KINDS } },
    orderBy: [{ consentedAt: "desc" }, { id: "desc" }],
    distinct: ["kind"],
    select: { kind: true, policyVersion: true, jurisdiction: true, minAgeAttested: true }
  });
  return stateFromRecords(rows);
}
