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

export type BetLedgerType = "stake" | "settlement" | "cash_out" | "correction";
/** Money moving between the user and a sportsbook account, not tied to a bet (M12.04). */
export type CashMovementType = "deposit" | "withdrawal" | "fee";
export type LedgerEntryType = BetLedgerType | CashMovementType;
export const CASH_MOVEMENT_TYPES: CashMovementType[] = ["deposit", "withdrawal", "fee"];
export const isCashMovement = (type: string): type is CashMovementType => (CASH_MOVEMENT_TYPES as string[]).includes(type);

export interface LedgerEntryDraft {
  type: LedgerEntryType;
  amount: number;
  effectiveAt: string;
}

export interface LedgerEntry extends LedgerEntryDraft {
  id: string;
  userId: string;
  /** Null for cash movements and prediction positions. */
  betEntryId: string | null;
  /** Set for a prediction-market position's entries; at most one of the two owners is set. */
  predictionPositionId: string | null;
  /** Cash movements: the sportsbook account, if the user named one. */
  sportsbookKey: string | null;
  /** A reversal: the entry it undoes. */
  reversesId: string | null;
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

/** Bets whose ledger doesn't add up to what the bet itself shows. Empty = reconciled. Cash movements are ignored. */
export function reconcile(bets: BetForReconcile[], entries: Pick<LedgerEntry, "betEntryId" | "amount">[]): LedgerMismatch[] {
  const sums = new Map<string, number>();
  for (const e of entries) if (e.betEntryId) sums.set(e.betEntryId, (sums.get(e.betEntryId) ?? 0) + e.amount);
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


// ---------------------------------------------------------------------------
// Prediction-market positions (Kalshi/Polymarket). The same entries as a bet:
// a stake when logged, then settlement/correction from settlementEntries().
// Their statuses (open, won, lost, void) are a subset of a bet's and there is
// no cash-out, so nothing is ever partly at risk: open = -stake, else netProfit.
// ---------------------------------------------------------------------------

export interface PositionForReconcile {
  id: string;
  stakeAmount: number;
  status: "open" | "won" | "lost" | "void";
  netProfit: number;
}

export interface PositionLedgerMismatch {
  positionId: string;
  expected: number;
  actual: number;
}

export const expectedPositionBalance = (p: PositionForReconcile) => cents(p.status === "open" ? -p.stakeAmount : p.netProfit);

/** Positions whose ledger doesn't add up to what the position shows, including positions with no entries. */
export function reconcilePositions(positions: PositionForReconcile[], entries: Pick<LedgerEntry, "predictionPositionId" | "amount">[]): PositionLedgerMismatch[] {
  const sums = new Map<string, number>();
  for (const e of entries) if (e.predictionPositionId) sums.set(e.predictionPositionId, (sums.get(e.predictionPositionId) ?? 0) + e.amount);
  const out: PositionLedgerMismatch[] = [];
  for (const p of positions) {
    const actual = cents(sums.get(p.id) ?? 0);
    const expected = expectedPositionBalance(p);
    if (Math.abs(actual - expected) > 0.005) out.push({ positionId: p.id, expected, actual });
  }
  return out;
}

/** Entries that rebuild an existing position's ledger from its current state (backfill). */
export function entriesForExistingPosition(p: { stakeAmount: number; placedAt: string; status: PositionForReconcile["status"]; returnedAmount: number; settledAt: string | null }): LedgerEntryDraft[] {
  const out = [stakeEntry(p.stakeAmount, p.placedAt)];
  if (p.status !== "open") out.push(...settlementEntries(out, p.status, p.returnedAmount, p.settledAt ?? p.placedAt));
  return out;
}

// ---------------------------------------------------------------------------
// Cash movements (audit M12.04): deposits, withdrawals and fees.
// Stored from the sportsbook account's side, like the bet entries: a deposit
// is money in (+), a withdrawal or a fee money out (-). None of them is
// profit or loss on betting ("deposits are not profits", M12 acceptance).
// Immutable: a mistake is undone by a reversal, an entry of the same type
// and the opposite amount that points at the original. Each entry can be
// reversed once, and a reversal can't itself be reversed (re-enter instead).
// ---------------------------------------------------------------------------

export const MAX_CASH_MOVEMENT = 1_000_000;

export type CashMovementCheck = { ok: true; draft: LedgerEntryDraft } | { ok: false; reason: string };

/** A new deposit, withdrawal or fee; amount is what the user typed (positive). */
export function cashMovementEntry(type: CashMovementType, amount: number, effectiveAt: string, now = new Date()): CashMovementCheck {
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, reason: "Enter an amount above $0." };
  if (amount > MAX_CASH_MOVEMENT) return { ok: false, reason: "That amount is too large." };
  if (Math.round(amount * 100) !== amount * 100) return { ok: false, reason: "Use dollars and cents." };
  const at = new Date(effectiveAt);
  if (Number.isNaN(at.getTime())) return { ok: false, reason: "That date isn't valid." };
  if (at.getTime() > now.getTime() + 5 * 60_000) return { ok: false, reason: "The date can't be in the future." };
  return { ok: true, draft: { type, amount: type === "deposit" ? cents(amount) : cents(-amount), effectiveAt: at.toISOString() } };
}

export type ReversalCheck = { ok: true; draft: LedgerEntryDraft & { reversesId: string; sportsbookKey: string | null } } | { ok: false; reason: string };

/** The entry that undoes `target`, if it may be undone. */
export function reversalOf(target: LedgerEntry, all: Pick<LedgerEntry, "reversesId">[], now = new Date()): ReversalCheck {
  if (!isCashMovement(target.type)) return { ok: false, reason: "Only deposits, withdrawals and fees can be reversed here; bet entries follow the bet." };
  if (target.reversesId) return { ok: false, reason: "This entry is itself a reversal. Enter the movement again instead." };
  if (all.some((e) => e.reversesId === target.id)) return { ok: false, reason: "This entry has already been reversed." };
  return { ok: true, draft: { type: target.type, amount: cents(-target.amount), effectiveAt: now.toISOString(), reversesId: target.id, sportsbookKey: target.sportsbookKey } };
}

export interface CashSummary {
  deposited: number;
  withdrawn: number;
  fees: number;
  /** deposited - withdrawn: money still put in, not a profit figure. */
  netDeposited: number;
}

/** Totals over cash movements (reversals cancel their originals); bet entries are ignored. */
export function cashSummary(entries: Pick<LedgerEntry, "type" | "amount">[]): CashSummary {
  let deposited = 0;
  let withdrawn = 0;
  let fees = 0;
  for (const e of entries) {
    if (e.type === "deposit") deposited += e.amount;
    else if (e.type === "withdrawal") withdrawn -= e.amount;
    else if (e.type === "fee") fees -= e.amount;
  }
  return { deposited: cents(deposited), withdrawn: cents(withdrawn), fees: cents(fees), netDeposited: cents(deposited - withdrawn) };
}
