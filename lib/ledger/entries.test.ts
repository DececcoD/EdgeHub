import { describe, expect, it } from "vitest";
import { creditedSoFar, entriesForExistingBet, expectedBalance, reconcile, settlementEntries, stakeEntry, type LedgerEntryDraft } from "./entries";
import { settleBet, type BetStatus } from "../calc/settlement";
import { createUser } from "../auth/user-store";
import * as mem from "../mock/user-data";

const AT = "2026-12-07T12:00:00.000Z";

describe("ledger entries (pure)", () => {
  it("a stake is a negative entry at the time the bet was placed", () => {
    expect(stakeEntry(25, "2026-12-01T00:00:00.000Z")).toEqual({ type: "stake", amount: -25, effectiveAt: "2026-12-01T00:00:00.000Z" });
  });

  it("books each result as one credit; a loss credits 0; cash-outs are their own type", () => {
    const stake = [stakeEntry(10, AT)];
    expect(settlementEntries(stake, "won", 19.09, AT)).toEqual([{ type: "settlement", amount: 19.09, effectiveAt: AT }]);
    expect(settlementEntries(stake, "lost", 0, AT)).toEqual([{ type: "settlement", amount: 0, effectiveAt: AT }]);
    expect(settlementEntries(stake, "full_cash_out", 8, AT)[0]!.type).toBe("cash_out");
    expect(settlementEntries(stake, "partial_cash_out", 4, AT)[0]!.type).toBe("cash_out");
  });

  it("a changed result reverses the earlier credit first; re-opening only reverses", () => {
    const sofar: LedgerEntryDraft[] = [stakeEntry(10, AT), { type: "settlement", amount: 19.09, effectiveAt: AT }];
    expect(settlementEntries(sofar, "lost", 0, AT)).toEqual([
      { type: "correction", amount: -19.09, effectiveAt: AT },
      { type: "settlement", amount: 0, effectiveAt: AT }
    ]);
    expect(settlementEntries(sofar, "open", 0, AT)).toEqual([{ type: "correction", amount: -19.09, effectiveAt: AT }]);
    // after a loss there is nothing to reverse
    expect(settlementEntries([stakeEntry(10, AT), { type: "settlement", amount: 0, effectiveAt: AT }], "won", 19.09, AT)).toHaveLength(1);
    expect(creditedSoFar(sofar)).toBe(19.09);
  });

  it("expected balance = net profit minus the stake still at risk, for every status", () => {
    const stake = 40;
    const odds = 1.925925;
    const cases: [BetStatus, number, number?][] = [["open", -40], ["won", 37.04], ["lost", -40], ["push", 0], ["void", 0], ["full_cash_out", -10, 30], ["partial_cash_out", -25, 15]];
    for (const [status, balance, cash] of cases) {
      const r = settleBet({ stakeAmount: stake, decimalOdds: odds, status, cashOutAmount: cash, cashOutStakePortion: status === "partial_cash_out" ? 20 : undefined });
      expect(expectedBalance({ id: "b", stakeAmount: stake, oddsDecimal: odds, status, netProfit: r.netProfit, returnedAmount: r.returnedAmount }), status).toBe(balance);
    }
  });

  it("reconcile lists only bets whose entries don't add up, including bets with no entries at all", () => {
    const bets = [
      { id: "a", stakeAmount: 10, oddsDecimal: 2, status: "won" as const, netProfit: 10, returnedAmount: 20 },
      { id: "b", stakeAmount: 10, oddsDecimal: 2, status: "open" as const, netProfit: 0, returnedAmount: 0 },
      { id: "c", stakeAmount: 10, oddsDecimal: 2, status: "lost" as const, netProfit: -10, returnedAmount: 0 }
    ];
    const entries = [
      { betEntryId: "a", amount: -10 },
      { betEntryId: "a", amount: 20 },
      { betEntryId: "b", amount: -10 },
      { betEntryId: "b", amount: 5 } // wrong
    ];
    expect(reconcile(bets, entries)).toEqual([
      { betId: "b", expected: -10, actual: -5 },
      { betId: "c", expected: -10, actual: 0 }
    ]);
  });

  it("backfill rebuilds an existing bet's ledger so it reconciles", () => {
    const won = entriesForExistingBet({ stakeAmount: 25, oddsDecimal: 2.45, placedAt: "2026-11-01T00:00:00.000Z", status: "won", returnedAmount: 61.25, settledAt: AT });
    expect(won).toEqual([
      { type: "stake", amount: -25, effectiveAt: "2026-11-01T00:00:00.000Z" },
      { type: "settlement", amount: 61.25, effectiveAt: AT }
    ]);
    expect(entriesForExistingBet({ stakeAmount: 25, oddsDecimal: 2.45, placedAt: AT, status: "open", returnedAmount: 0, settledAt: null })).toHaveLength(1);
  });
});

describe("ledger in the memory store", () => {
  // A small deterministic generator, so a failure is reproducible.
  function rng(seed: number) {
    let x = seed;
    return () => ((x = (x * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  }
  const STATUSES: BetStatus[] = ["won", "lost", "push", "void", "open", "full_cash_out", "partial_cash_out"];

  it("reconciles after every step of random settle, correct, re-open and cash-out sequences", () => {
    const r = rng(42);
    const u = createUser(`ledger-${Date.now()}@example.com`);
    for (let n = 0; n < 40; n++) {
      const stake = Math.round((1 + r() * 200) * 100) / 100;
      const odds = [-250, -110, 100, 145, 320][Math.floor(r() * 5)]!;
      const bet = mem.createBet({ userId: u.userId, eventId: `e${n}`, eventLabel: "A @ B", leagueKey: "nba", marketType: "moneyline", selectionLabel: "A", sportsbookKey: "fanduel", placedAt: AT, oddsAmerican: odds, stakeAmount: stake });
      for (let step = 0; step < 5; step++) {
        const status = STATUSES[Math.floor(r() * STATUSES.length)]!;
        const cash = Math.round(r() * stake * 150) / 100;
        mem.settleTrackedBet(u.userId, bet.id, status, { cashOutAmount: cash, cashOutStakePortion: status === "partial_cash_out" ? Math.round(stake * 50) / 100 : undefined });
        const bets = mem.listBets(u.userId);
        expect(reconcile(bets, mem.listLedgerEntries(u.userId)), `bet ${n} step ${step} -> ${status}`).toEqual([]);
      }
    }
    expect(mem.listLedgerEntries(u.userId).length).toBeGreaterThan(40 * 2);
  });

  it("is per user, exported, and deleted with the account data", () => {
    const a = createUser(`ledger-a-${Date.now()}@example.com`);
    const b = createUser(`ledger-b-${Date.now()}@example.com`);
    mem.createBet({ userId: a.userId, eventId: "e", eventLabel: "A @ B", leagueKey: "nba", marketType: "moneyline", selectionLabel: "A", sportsbookKey: "fanduel", placedAt: AT, oddsAmerican: 100, stakeAmount: 10 });
    expect(mem.listLedgerEntries(b.userId)).toEqual([]);
    expect(mem.exportUserData(a.userId).ledgerEntries).toHaveLength(1);
    expect(mem.deleteUserData(a.userId).ledgerEntries).toBe(1);
    expect(mem.listLedgerEntries(a.userId)).toEqual([]);
  });
});
