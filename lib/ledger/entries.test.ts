import { describe, expect, it } from "vitest";
import { cashMovementEntry, cashSummary, creditedSoFar, entriesForExistingPosition, expectedPositionBalance, reconcilePositions, entriesForExistingBet, expectedBalance, reconcile, reversalOf, settlementEntries, stakeEntry, type LedgerEntry, type LedgerEntryDraft } from "./entries";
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

describe("cash movements (pure, audit M12.04)", () => {
  const NOW = new Date(AT);
  const entry = (over: Partial<LedgerEntry>): LedgerEntry => ({ id: "c1", userId: "u", betEntryId: null, predictionPositionId: null, type: "deposit", amount: 100, effectiveAt: AT, sportsbookKey: null, reversesId: null, ...over });

  it("signs from the account's side: deposit in, withdrawal and fee out", () => {
    expect(cashMovementEntry("deposit", 100, AT, NOW)).toEqual({ ok: true, draft: { type: "deposit", amount: 100, effectiveAt: AT } });
    expect(cashMovementEntry("withdrawal", 40.5, AT, NOW)).toMatchObject({ ok: true, draft: { amount: -40.5 } });
    expect(cashMovementEntry("fee", 2.99, AT, NOW)).toMatchObject({ ok: true, draft: { amount: -2.99 } });
  });

  it("refuses zero, negative, fractional-cent, huge, invalid and future-dated amounts", () => {
    for (const [amount, at] of [[0, AT], [-5, AT], [1.005, AT], [2_000_000, AT], [10, "not a date"], [10, "2026-12-09T00:00:00.000Z"]] as const) {
      expect(cashMovementEntry("deposit", amount, at, NOW).ok, `${amount} ${at}`).toBe(false);
    }
  });

  it("a reversal undoes once, with the opposite amount, and can't itself be reversed", () => {
    const fee = entry({ id: "f1", type: "fee", amount: -3, sportsbookKey: "fanduel" });
    const r = reversalOf(fee, [], NOW);
    expect(r).toEqual({ ok: true, draft: { type: "fee", amount: 3, effectiveAt: AT, reversesId: "f1", sportsbookKey: "fanduel" } });
    expect(reversalOf(fee, [{ reversesId: "f1" }], NOW)).toMatchObject({ ok: false });
    expect(reversalOf(entry({ id: "r1", reversesId: "f1" }), [], NOW)).toMatchObject({ ok: false });
    expect(reversalOf(entry({ type: "stake", amount: -10, betEntryId: "b" }), [], NOW)).toMatchObject({ ok: false });
  });

  it("summary: reversals cancel; bet entries are not cash movements", () => {
    const entries = [
      { type: "deposit", amount: 500 },
      { type: "deposit", amount: 100 },
      { type: "deposit", amount: -100 }, // reversal
      { type: "withdrawal", amount: -200 },
      { type: "fee", amount: -2.5 },
      { type: "stake", amount: -50 },
      { type: "settlement", amount: 95 }
    ] as const;
    expect(cashSummary([...entries])).toEqual({ deposited: 500, withdrawn: 200, fees: 2.5, netDeposited: 300 });
  });

  it("cash movements never affect bet reconciliation", () => {
    const bets = [{ id: "a", stakeAmount: 10, oddsDecimal: 2, status: "open" as const, netProfit: 0, returnedAmount: 0 }];
    expect(reconcile(bets, [{ betEntryId: "a", amount: -10 }, { betEntryId: null, amount: 500 }])).toEqual([]);
  });
});

describe("cash movements in the memory store", () => {
  it("record, reverse once, export and delete; other users unaffected; bet ledger still reconciles", () => {
    const u = createUser(`cash-${Date.now()}@example.com`);
    const other = createUser(`cash-other-${Date.now()}@example.com`);
    const bet = mem.createBet({ userId: u.userId, eventId: "e", eventLabel: "A @ B", leagueKey: "nba", marketType: "moneyline", selectionLabel: "A", sportsbookKey: "fanduel", placedAt: AT, oddsAmerican: 100, stakeAmount: 10 });
    const dep = mem.addCashMovement(u.userId, cashMovementEntry("deposit", 250, AT).ok ? (cashMovementEntry("deposit", 250, AT) as { draft: LedgerEntryDraft }).draft : (null as never), "draftkings");
    expect(dep).toMatchObject({ type: "deposit", amount: 250, betEntryId: null, sportsbookKey: "draftkings", reversesId: null });
    const rev = mem.reverseCashMovement(u.userId, dep.id);
    expect(rev).toMatchObject({ ok: true, entry: { type: "deposit", amount: -250, reversesId: dep.id, sportsbookKey: "draftkings" } });
    expect(mem.reverseCashMovement(u.userId, dep.id)).toMatchObject({ ok: false });
    expect(mem.reverseCashMovement(other.userId, dep.id)).toMatchObject({ ok: false, reason: "No such entry." });
    expect(cashSummary(mem.listLedgerEntries(u.userId)).deposited).toBe(0);
    expect(reconcile(mem.listBets(u.userId), mem.listLedgerEntries(u.userId))).toEqual([]);
    expect(bet.id).toBeTruthy();
    expect(mem.exportUserData(u.userId).ledgerEntries).toHaveLength(3);
    expect(mem.listLedgerEntries(other.userId)).toEqual([]);
    expect(mem.deleteUserData(u.userId).ledgerEntries).toBe(3);
  });
});

describe("prediction positions in the ledger", () => {
  it("expected balance: -stake while open, else the net profit", () => {
    expect(expectedPositionBalance({ id: "p", stakeAmount: 10, status: "open", netProfit: 0 })).toBe(-10);
    expect(expectedPositionBalance({ id: "p", stakeAmount: 10, status: "won", netProfit: 23.333 })).toBe(23.33);
    expect(expectedPositionBalance({ id: "p", stakeAmount: 10, status: "void", netProfit: 0 })).toBe(0);
  });

  it("reconcile lists positions that don't add up, ignores bet and cash rows, and backfill rebuilds them", () => {
    const positions = [
      { id: "p1", stakeAmount: 10, status: "lost" as const, netProfit: -10 },
      { id: "p2", stakeAmount: 5, status: "open" as const, netProfit: 0 }
    ];
    const entries = [
      { predictionPositionId: "p1", amount: -10 },
      { predictionPositionId: "p1", amount: 0 },
      { predictionPositionId: null, amount: 500 }, // cash
      { predictionPositionId: null, amount: -5 } // a bet's stake
    ];
    expect(reconcilePositions(positions, entries)).toEqual([{ positionId: "p2", expected: -5, actual: 0 }]);
    const rebuilt = entriesForExistingPosition({ stakeAmount: 10, placedAt: AT, status: "won", returnedAmount: 33.33, settledAt: AT });
    expect(rebuilt).toEqual([{ type: "stake", amount: -10, effectiveAt: AT }, { type: "settlement", amount: 33.33, effectiveAt: AT }]);
  });

  it("memory store: reconciles after every random status change; bets' reconciliation unaffected; exported and deleted", () => {
    let x = 7;
    const r = () => ((x = (x * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const u = createUser(`pos-ledger-${Date.now()}@example.com`);
    const STATUSES = ["won", "lost", "void", "open"] as const;
    for (let n = 0; n < 30; n++) {
      const stake = Math.round((1 + r() * 100) * 100) / 100;
      const price = [0.07, 0.3, 0.5, 0.62, 0.97][Math.floor(r() * 5)]!;
      const p = mem.createPredictionPosition({ userId: u.userId, provider: "kalshi", providerMarketId: `m${n}`, marketTitle: "Will it?", outcomeLabel: "Yes", entryPrice: price, stakeAmount: stake, placedAt: AT });
      for (let step = 0; step < 5; step++) {
        const status = STATUSES[Math.floor(r() * STATUSES.length)]!;
        mem.settleTrackedPredictionPosition(u.userId, p.id, status);
        expect(reconcilePositions(mem.listPredictionPositions(u.userId), mem.listLedgerEntries(u.userId)), `position ${n} step ${step} -> ${status}`).toEqual([]);
      }
    }
    const entries = mem.listLedgerEntries(u.userId);
    expect(entries.every((e) => e.betEntryId === null && e.predictionPositionId)).toBe(true);
    expect(reconcile(mem.listBets(u.userId), entries)).toEqual([]);
    expect(mem.exportUserData(u.userId).ledgerEntries).toHaveLength(entries.length);
    expect(mem.deleteUserData(u.userId).ledgerEntries).toBe(entries.length);
  });
});
