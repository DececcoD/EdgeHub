/** In-memory breaks and carried-over exclusions (mock data mode). Real data mode uses lib/db/rg-breaks.ts. */
import type { BreakRow } from "../rg/breaks";

const breaksByUser = new Map<string, (BreakRow & { id: string; createdAt: string })[]>();
const excludedEmails = new Map<string, string | null>(); // hash -> endsAt
let seq = 1;

export function listBreaks(userId: string): (BreakRow & { id: string; createdAt: string })[] {
  return [...(breaksByUser.get(userId) ?? [])];
}

export function addBreak(userId: string, row: BreakRow): void {
  breaksByUser.set(userId, [...(breaksByUser.get(userId) ?? []), { ...row, id: `break_${(seq++).toString(36)}`, createdAt: new Date().toISOString() }]);
}

export function deleteBreaks(userId: string): number {
  const n = breaksByUser.get(userId)?.length ?? 0;
  breaksByUser.delete(userId);
  return n;
}

export function getExcludedEmail(hash: string): { endsAt: string | null } | null {
  return excludedEmails.has(hash) ? { endsAt: excludedEmails.get(hash)! } : null;
}

export function saveExcludedEmail(hash: string, endsAt: string | null): void {
  const existing = excludedEmails.get(hash);
  // keep whichever lasts longer
  if (existing === null && excludedEmails.has(hash)) return;
  if (existing && endsAt && existing > endsAt) return;
  excludedEmails.set(hash, endsAt);
}
