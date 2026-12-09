/**
 * CLV capture against the real database: for tracked bets whose game has
 * started, record the closing price from odds_snapshots, or why there is
 * none (rules: lib/clv/capture.ts). Runs on each Tracker visit for that
 * user (via /api/v1/tracker/auto-settle) and from `npm run clv`.
 *
 * Each bet is checked once (closingCheckedAt) - the snapshots before a
 * game's start don't change afterwards. A closing price the user entered
 * (closingSource "user") is never touched; the update is conditional, so a
 * user entering one at the same moment still wins.
 */
import { prisma } from "./prisma";
import { chooseClosingPrice, CHECK_AFTER_START_MINUTES, type ClosingCandidate, type ClvBet } from "../clv/capture";
import type { MarketType, SportsbookKey } from "../types";

export interface ClvCaptureResult {
  checked: number;
  captured: number;
  unavailable: number;
}

/** `recheck` re-examines bets marked unavailable; captured and user-entered prices are never revisited. */
export async function captureClosingLines(opts: { userId?: string; now?: Date; recheck?: boolean } = {}): Promise<ClvCaptureResult> {
  const now = opts.now ?? new Date();
  const bets = await prisma.betEntry.findMany({
    where: {
      ...(opts.userId ? { userId: opts.userId } : {}),
      closingSource: null,
      ...(opts.recheck ? {} : { closingCheckedAt: null })
    },
    include: { sportsbook: { select: { key: true } } }
  });
  if (bets.length === 0) return { checked: 0, captured: 0, unavailable: 0 };

  const events = await prisma.event.findMany({ where: { id: { in: [...new Set(bets.map((b) => b.eventId))] } }, select: { id: true, canonicalStartAt: true } });
  const startOf = new Map(events.map((e) => [e.id, e.canonicalStartAt]));
  const result: ClvCaptureResult = { checked: 0, captured: 0, unavailable: 0 };

  for (const bet of bets) {
    const start = startOf.get(bet.eventId) ?? null;
    // not due yet: skip without a query
    if (start && now.getTime() < start.getTime() + CHECK_AFTER_START_MINUTES * 60_000) continue;
    const candidates: ClosingCandidate[] = start
      ? (
          await prisma.oddsSnapshot.findMany({
            where: { sportsbookId: bet.sportsbookId, observedAt: { lte: start }, outcome: { market: { eventId: bet.eventId, marketType: bet.marketType } } },
            orderBy: { observedAt: "desc" },
            take: 40, // the latest pre-start quotes are all that's needed: both sides, every line posted at that moment
            include: { outcome: { select: { side: true, label: true } } }
          })
        ).map((s) => ({
          id: s.id,
          side: s.outcome.side,
          outcomeLabel: s.outcome.label,
          point: s.point === null ? null : Number(s.point),
          decimalOdds: Number(s.decimalOdds),
          observedAt: s.observedAt.toISOString()
        }))
      : [];
    const clvBet: ClvBet = {
      marketType: bet.marketType as MarketType,
      sportsbookKey: bet.sportsbook.key as SportsbookKey,
      selectionLabel: bet.selectionLabel,
      side: (bet.selectionSide as ClvBet["side"]) ?? null,
      line: bet.line === null ? null : Number(bet.line),
      placedAt: bet.placedAt.toISOString()
    };
    const r = chooseClosingPrice(clvBet, start?.toISOString() ?? null, candidates, now);
    if (r.kind === "not_yet") continue;
    const data =
      r.kind === "captured"
        ? { closingDecimalOdds: r.decimalOdds, closingSource: "captured", closingSnapshotId: r.snapshotId, closingObservedAt: new Date(r.observedAt), closingUnavailableReason: null, closingCheckedAt: now }
        : { closingUnavailableReason: r.reason, closingCheckedAt: now };
    // conditional: if the user priced it meanwhile, leave it alone
    const written = await prisma.betEntry.updateMany({ where: { id: bet.id, closingSource: null }, data });
    if (written.count === 0) continue;
    result.checked++;
    if (r.kind === "captured") result.captured++;
    else result.unavailable++;
  }
  return result;
}
