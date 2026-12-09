/**
 * Ledger backfill and reconciliation in Postgres (backlog #11). Run with
 * `npm run ledger -- check` or `npm run ledger -- backfill [--apply]`.
 */
import { prisma } from "./prisma";
import { americanToDecimal } from "../calc/odds";
import type { BetStatus } from "../calc/settlement";
import { entriesForExistingBet, entriesForExistingPosition, reconcile, reconcilePositions, type LedgerMismatch, type PositionForReconcile, type PositionLedgerMismatch } from "../ledger/entries";

const money = (n: number) => Math.round(n * 100) / 100;

async function betsWithState(where: object) {
  const rows = await prisma.betEntry.findMany({ where, include: { settlements: { orderBy: { settledAt: "asc" } } } });
  return rows.map((r) => {
    const latest = r.settlements.at(-1);
    const oddsDecimal = r.oddsAmerican !== 0 ? americanToDecimal(r.oddsAmerican) : Number(r.oddsDecimal);
    const stake = Number(r.stakeAmount);
    return {
      id: r.id,
      userId: r.userId,
      stakeAmount: stake,
      oddsDecimal,
      placedAt: r.placedAt.toISOString(),
      status: r.status as BetStatus,
      // same rule as lib/db/user-activity.ts toTrackedBet: the latest settlement row, or "open"
      netProfit: latest ? Number(latest.netProfit) : 0,
      returnedAmount: latest ? Number(latest.returnedAmount) : 0,
      settledAt: latest?.settledAt.toISOString() ?? null
    };
  });
}

/** Prediction positions with their state; settledAt is the last status change in the position's history. */
async function positionsWithState(where: object) {
  const rows = await prisma.predictionPosition.findMany({ where });
  return rows.map((r) => {
    const changes = ((r.history ?? []) as { changedAt: string; field: string }[]).filter((h) => h.field === "status");
    return {
      id: r.id,
      userId: r.userId,
      stakeAmount: Number(r.stakeAmount),
      placedAt: r.placedAt.toISOString(),
      status: r.status as PositionForReconcile["status"],
      netProfit: Number(r.netProfit),
      returnedAmount: Number(r.returnedAmount),
      settledAt: changes.at(-1)?.changedAt ?? null
    };
  });
}

/** Bets and prediction positions with no ledger entries at all - created before the ledger covered them. */
export async function backfillLedger(opts: { apply: boolean }): Promise<{ betsWithoutLedger: number; positionsWithoutLedger: number; entriesWritten: number }> {
  const bets = await betsWithState({ ledgerEntries: { none: {} } });
  let written = 0;
  for (const b of bets) {
    const drafts = entriesForExistingBet(b);
    if (opts.apply) {
      await prisma.$transaction(async (tx) => {
        // re-check inside the transaction, so a second run (or a bet settled meanwhile) never doubles up
        if ((await tx.ledgerEntry.count({ where: { betEntryId: b.id } })) > 0) return;
        await tx.ledgerEntry.createMany({ data: drafts.map((d) => ({ userId: b.userId, betEntryId: b.id, type: d.type, amount: money(d.amount), effectiveAt: new Date(d.effectiveAt) })) });
        written += drafts.length;
      });
    } else {
      written += drafts.length;
    }
  }
  const positions = await positionsWithState({ ledgerEntries: { none: {} } });
  for (const p of positions) {
    const drafts = entriesForExistingPosition(p);
    if (opts.apply) {
      await prisma.$transaction(async (tx) => {
        if ((await tx.ledgerEntry.count({ where: { predictionPositionId: p.id } })) > 0) return; // same re-check as bets
        await tx.ledgerEntry.createMany({ data: drafts.map((d) => ({ userId: p.userId, predictionPositionId: p.id, type: d.type, amount: money(d.amount), effectiveAt: new Date(d.effectiveAt) })) });
        written += drafts.length;
      });
    } else {
      written += drafts.length;
    }
  }
  return { betsWithoutLedger: bets.length, positionsWithoutLedger: positions.length, entriesWritten: written };
}

/** Every bet (optionally one user's) whose ledger doesn't add up to what the bet shows. */
export async function findLedgerMismatches(userId?: string): Promise<LedgerMismatch[]> {
  const where = userId ? { userId } : {};
  const [bets, entries] = await Promise.all([
    betsWithState(where),
    prisma.ledgerEntry.findMany({ where, select: { betEntryId: true, amount: true } })
  ]);
  return reconcile(bets, entries.map((e) => ({ betEntryId: e.betEntryId, amount: Number(e.amount) })));
}

/** Every prediction position (optionally one user's) whose ledger doesn't add up to what it shows. */
export async function findPositionLedgerMismatches(userId?: string): Promise<PositionLedgerMismatch[]> {
  const where = userId ? { userId } : {};
  const [positions, entries] = await Promise.all([
    positionsWithState(where),
    prisma.ledgerEntry.findMany({ where: { ...where, predictionPositionId: { not: null } }, select: { predictionPositionId: true, amount: true } })
  ]);
  return reconcilePositions(positions, entries.map((e) => ({ predictionPositionId: e.predictionPositionId, amount: Number(e.amount) })));
}
