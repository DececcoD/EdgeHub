/**
 * The bet ledger (backlog #11, audit M12.04 groundwork; M12 acceptance:
 * "settlement and financial calculations reconcile"). Pure: no I/O.
 *
 * Money moving between the user's bankroll and a bet, as immutable entries:
 *  - "stake":      -stake, when the bet is logged (effective at placedAt);
 *  - "settlement": +amount returned for won/lost/push/void (0 for a loss);
 *  - "cash_out":   +cash received for a partial or full cash-out;
 *  - "correction": reverses the previous result's credit when a bet's result
 *                  changes (a user correcting a mistake, or re-opening it).
 * Entries are never edited or deleted (except with the whole account).
 *
 * Invariant, for every bet in every state:
 *   sum(entries) = netProfit - remainingStake
 * (open: -stake; won: stake x (odds - 1); partial cash-out: what came back
 * minus the full stake, since part of it is still at risk.)
 */
import type { BetStatus } from "../calc/settlement";

export type LedgerEntryType = "stake" | "settlement" | "cash_out" | "correction";

export interface LedgerEntryDraft {
  type: LedgerEntryType;
  amount: number;
  effectiveAt: string;
}

export interface LedgerEntry extends LedgerEntryDraft {
  id: string;
  userId: string;
  betEntryId: string;
}

export const cents = (n: number) => Math.round(n * 100) / 100;

export function stakeEntry(stakeAmount: number, placedAt: string): LedgerEntryDraft {
  return { type: "stake", amount: cents(-stakeAmount), effectiveAt: placedAt };
}

/** What has been credited back to the user for this bet so far (every entry except the stake). */
export const creditedSoFar = (entries: Pick<LedgerEntryDraft, "type" | "amount">[]) => cents(entries.filter((e) => e.type !== "stake").reduce((s, e) => s + e.amount, 0));

/**
 * Entries for a bet's result changing to `status` (returnedAmount from
 * lib/calc/settlement.ts). A non-zero earlier credit is reversed first, then
 * the new result is booked; re-opening a bet only reverses.
 */
export function settlementEntries(existing: Pick<LedgerEntryDraft, "type" | "amount">[], status: BetStatus, returnedAmount: number, at: string): LedgerEntryDraft[] {
  const out: LedgerEntryDraft[] = [];
  const credited = creditedSoFar(existing);
  if (credited !== 0) out.push({ type: "correction", amount: cents(-credited), effectiveAt: at });
  if (status === "open") return out;
  out.push({ type: status === "partial_cash_out" || status === "full_cash_out" ? "cash_out" : "settlement", amount: cents(returnedAmount), effectiveAt: at });
  return out;
}

export interface BetForReconcile {
  id: string;
  stakeAmount: number;
  oddsDecimal: number;
  status: BetStatus;
  netProfit: number;
  returnedAmount: number;
}

/** The ledger balance a bet should have right now. */
export function expectedBalance(bet: BetForReconcile): number {
  // remainingStake isn't stored, so derive it the same way the bet's own figures were derived
  const remaining = bet.status === "open" ? bet.stakeAmount : bet.status === "partial_cash_out" ? bet.stakeAmount - (bet.returnedAmount - bet.netProfit) : 0;
  return cents(bet.netProfit - remaining);
}

export interface LedgerMismatch {
  betId: string;
  expected: number;
  actual: number;
}

/** Bets whose ledger doesn't add up to what the bet itself shows. Empty = reconciled. */
export function reconcile(bets: BetForReconcile[], entries: Pick<LedgerEntry, "betEntryId" | "amount">[]): LedgerMismatch[] {
  const sums = new Map<string, number>();
  for (const e of entries) sums.set(e.betEntryId, (sums.get(e.betEntryId) ?? 0) + e.amount);
  const out: LedgerMismatch[] = [];
  for (const b of bets) {
    const actual = cents(sums.get(b.id) ?? 0);
    const expected = expectedBalance(b);
    if (Math.abs(actual - expected) > 0.005) out.push({ betId: b.id, expected, actual });
  }
  return out;
}

/** Entries that rebuild an existing bet's ledger from its current state (backfill). */
export function entriesForExistingBet(bet: { stakeAmount: number; oddsDecimal: number; placedAt: string; status: BetStatus; returnedAmount: number; settledAt: string | null }): LedgerEntryDraft[] {
  const out = [stakeEntry(bet.stakeAmount, bet.placedAt)];
  if (bet.status !== "open") out.push(...settlementEntries(out, bet.status, bet.returnedAmount, bet.settledAt ?? bet.placedAt));
  return out;
}

