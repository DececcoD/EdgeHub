/**
 * Postgres implementation of per-user activity (sprint stage 6, audit §7 #2):
 * tracked bets, prediction positions, alerts and their fired events, the
 * watchlist and the AI-explanation daily counter. Same functions and return
 * shapes as the in-memory lib/mock/user-data.ts, but async; lib/user-activity.ts
 * picks between the two. Every function takes the Postgres `users.id`, never
 * a mock-auth session ID - lib/user-activity.ts's activityUserId() resolves that.
 *
 * Nothing is seeded here: in real mode a user's journal starts empty. The
 * demo history in lib/mock/user-data.ts is mock-mode only, so invented bets
 * are never written into the real database.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { americanToDecimal } from "../calc/odds";
import { settleBet, type BetStatus } from "../calc/settlement";
import { settlePredictionPosition } from "../calc/prediction-settlement";
import { decryptNote, encryptNote } from "../security/notes-crypto";
import { log } from "../observability";
import type {
  AlertDef,
  AlertFiredEvent,
  LeagueKey,
  MarketType,
  PredictionPosition,
  PredictionPositionStatus,
  SportsbookKey,
  TrackedBet
} from "../types";
import type { CreateBetInput, CreatePredictionPositionInput, HistoryNote } from "../mock/user-data";
import { reversalOf, settlementEntries, stakeEntry, type LedgerEntry, type LedgerEntryDraft, type LedgerEntryType } from "../ledger/entries";

const DEFAULT_WATCHLIST = "My watchlist";
const ALERT_EVENTS_SHOWN = 50; // the list shows recent history; the table keeps everything

const money = (n: number) => Math.round(n * 100) / 100;
const noteWarning = (where: string) => (reason: string) => log.warn("note_unreadable", { where, reason });

// ---------------------------------------------------------------------------
// Tracked bets: bet_entries + bet_settlements (one row per status change, the TRK-04 audit trail)
// ---------------------------------------------------------------------------

const betInclude = { sportsbook: { select: { key: true } }, settlements: { orderBy: { settledAt: "asc" as const } } };
type BetRow = Prisma.BetEntryGetPayload<{ include: typeof betInclude }>;

function toTrackedBet(row: BetRow): TrackedBet {
  // Recomputed from the American price as entered, so a bet reads back with
  // exactly the precision it had in memory (the column keeps 4 decimals).
  const oddsDecimal = row.oddsAmerican !== 0 ? americanToDecimal(row.oddsAmerican) : Number(row.oddsDecimal);
  const latest = row.settlements[row.settlements.length - 1];
  const open = settleBet({ stakeAmount: Number(row.stakeAmount), decimalOdds: oddsDecimal, status: "open" });
  const history: TrackedBet["history"] = [];
  for (const s of row.settlements) {
    const prev = (s.previousValues ?? {}) as { status?: string; note?: HistoryNote };
    history.push({ changedAt: s.settledAt.toISOString(), field: "status", from: prev.status ?? "open", to: s.status });
    if (prev.note) history.push({ changedAt: s.settledAt.toISOString(), ...prev.note });
  }
  return {
    id: row.id,
    userId: row.userId,
    eventId: row.eventId,
    eventLabel: row.eventLabel,
    leagueKey: row.leagueKey as LeagueKey,
    marketType: row.marketType as MarketType,
    selectionLabel: row.selectionLabel,
    sportsbookKey: row.sportsbook.key as SportsbookKey,
    placedAt: row.placedAt.toISOString(),
    oddsDecimal,
    oddsAmerican: row.oddsAmerican,
    stakeAmount: Number(row.stakeAmount),
    currency: "USD",
    status: row.status as BetStatus,
    closingDecimalOdds: row.closingDecimalOdds === null ? null : Number(row.closingDecimalOdds),
    closingSource: (row.closingSource as TrackedBet["closingSource"]) ?? null,
    closingObservedAt: row.closingObservedAt?.toISOString() ?? null,
    closingUnavailableReason: row.closingUnavailableReason,
    side: (row.selectionSide as TrackedBet["side"]) ?? null,
    line: row.line === null ? null : Number(row.line),
    notes: decryptNote(row.notesEncrypted, noteWarning(`bet ${row.id}`)),
    netProfit: latest ? Number(latest.netProfit) : open.netProfit,
    returnedAmount: latest ? Number(latest.returnedAmount) : open.returnedAmount,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    history
  };
}

const sportsbookIds = new Map<string, string>();
async function sportsbookId(key: SportsbookKey): Promise<string> {
  const cached = sportsbookIds.get(key);
  if (cached) return cached;
  const row = await prisma.sportsbook.findUnique({ where: { key }, select: { id: true } });
  if (!row) throw new Error(`Sportsbook "${key}" is not seeded. Run "npm run db:seed".`);
  sportsbookIds.set(key, row.id);
  return row.id;
}

export async function createBet(input: CreateBetInput): Promise<TrackedBet> {
  const row = await prisma.betEntry.create({
    data: {
      userId: input.userId,
      eventId: input.eventId,
      eventLabel: input.eventLabel,
      leagueKey: input.leagueKey,
      marketType: input.marketType,
      selectionLabel: input.selectionLabel,
      sportsbookId: await sportsbookId(input.sportsbookKey),
      placedAt: new Date(input.placedAt),
      oddsAmerican: input.oddsAmerican,
      oddsDecimal: americanToDecimal(input.oddsAmerican),
      stakeAmount: input.stakeAmount,
      selectionSide: input.side ?? null,
      line: input.line ?? null,
      notesEncrypted: encryptNote(input.notes),
      source: input.source ?? "manual",
      // backlog #11: the stake leaves the bankroll when the bet is logged
      ledgerEntries: { create: [{ userId: input.userId, ...ledgerData(stakeEntry(input.stakeAmount, input.placedAt)) }] }
    },
    include: betInclude
  });
  return toTrackedBet(row);
}

const ledgerData = (d: LedgerEntryDraft) => ({ type: d.type, amount: money(d.amount), effectiveAt: new Date(d.effectiveAt) });

type LedgerRow = Prisma.LedgerEntryGetPayload<{ include: { sportsbook: { select: { key: true } } } }>;
const toLedgerEntry = (r: LedgerRow): LedgerEntry => ({
  id: r.id,
  userId: r.userId,
  betEntryId: r.betEntryId,
  predictionPositionId: r.predictionPositionId,
  type: r.type as LedgerEntryType,
  amount: Number(r.amount),
  effectiveAt: r.effectiveAt.toISOString(),
  sportsbookKey: r.sportsbook?.key ?? null,
  reversesId: r.reversesId
});

/** The user's ledger (bets and cash movements), in written order (backlog #11, M12.04). */
export async function listLedgerEntries(userId: string): Promise<LedgerEntry[]> {
  const rows = await prisma.ledgerEntry.findMany({ where: { userId }, include: { sportsbook: { select: { key: true } } }, orderBy: { seq: "asc" } }); // written order: a correction always reads before the result that replaced it
  return rows.map(toLedgerEntry);
}

/** A deposit, withdrawal or fee (M12.04); the draft comes from lib/ledger/entries.ts cashMovementEntry. */
export async function addCashMovement(userId: string, draft: LedgerEntryDraft, sportsbookKey: SportsbookKey | null): Promise<LedgerEntry> {
  const row = await prisma.ledgerEntry.create({
    data: { userId, ...ledgerData(draft), sportsbookId: sportsbookKey ? await sportsbookId(sportsbookKey) : null },
    include: { sportsbook: { select: { key: true } } }
  });
  return toLedgerEntry(row);
}

/**
 * Reverses one of the user's cash movements. The rule (lib/ledger/entries.ts reversalOf) is
 * checked inside the transaction, and reversesId is unique, so two clicks can't reverse twice.
 */
export async function reverseCashMovement(userId: string, entryId: string): Promise<{ ok: true; entry: LedgerEntry } | { ok: false; reason: string }> {
  try {
    return await prisma.$transaction(async (tx) => {
      const target = await tx.ledgerEntry.findFirst({ where: { id: entryId, userId }, include: { sportsbook: { select: { key: true } } } });
      if (!target) return { ok: false as const, reason: "No such entry." };
      const already = await tx.ledgerEntry.findMany({ where: { reversesId: entryId }, select: { reversesId: true } });
      const check = reversalOf(toLedgerEntry(target), already);
      if (!check.ok) return check;
      const row = await tx.ledgerEntry.create({
        data: { userId, ...ledgerData(check.draft), reversesId: target.id, sportsbookId: target.sportsbookId },
        include: { sportsbook: { select: { key: true } } }
      });
      return { ok: true as const, entry: toLedgerEntry(row) };
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { ok: false, reason: "This entry has already been reversed." };
    throw e;
  }
}

export async function listBets(userId: string): Promise<TrackedBet[]> {
  const rows = await prisma.betEntry.findMany({ where: { userId }, include: betInclude, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
  return rows.map(toTrackedBet);
}

export async function countBets(userId: string): Promise<number> {
  return prisma.betEntry.count({ where: { userId } });
}

export async function settleTrackedBet(
  userId: string,
  betId: string,
  status: BetStatus,
  opts?: {
    cashOutAmount?: number;
    cashOutStakePortion?: number;
    closingDecimalOdds?: number;
    historyNote?: HistoryNote;
    settledBy?: "system" | "user_confirmed";
    /** Settle only if the bet is still in this status (automatic settlement passes "open"); otherwise returns null. */
    onlyIfStatus?: BetStatus;
  }
): Promise<TrackedBet | null> {
  return prisma.$transaction(async (tx) => {
    // Lock the bet row first: the scheduler and a Tracker visit can both settle the same bet,
    // and without the lock both would read it open (and its ledger) and settle it twice.
    await tx.$queryRaw`SELECT id FROM bet_entries WHERE id = ${betId} AND "userId" = ${userId} FOR UPDATE`;
    const bet = await tx.betEntry.findFirst({ where: { id: betId, userId } });
    if (!bet) return null;
    if (opts?.onlyIfStatus && bet.status !== opts.onlyIfStatus) return null; // settled by someone else first
    const decimalOdds = bet.oddsAmerican !== 0 ? americanToDecimal(bet.oddsAmerican) : Number(bet.oddsDecimal);
    const settled = settleBet({
      stakeAmount: Number(bet.stakeAmount),
      decimalOdds,
      status,
      cashOutAmount: opts?.cashOutAmount,
      cashOutStakePortion: opts?.cashOutStakePortion
    });
    await tx.betSettlement.create({
      data: {
        betEntryId: bet.id,
        status,
        netProfit: money(settled.netProfit),
        returnedAmount: money(settled.returnedAmount),
        settledBy: opts?.settledBy ?? "user_confirmed",
        previousValues: { status: bet.status, ...(opts?.historyNote ? { note: { ...opts.historyNote } } : {}) } as Prisma.InputJsonObject
      }
    });
    // backlog #11: reverse any earlier credit, then book this result
    const existing = await tx.ledgerEntry.findMany({ where: { betEntryId: bet.id }, select: { type: true, amount: true } });
    const drafts = settlementEntries(existing.map((e) => ({ type: e.type as LedgerEntryType, amount: Number(e.amount) })), status, settled.returnedAmount, new Date().toISOString());
    if (drafts.length) await tx.ledgerEntry.createMany({ data: drafts.map((d) => ({ userId: bet.userId, betEntryId: bet.id, ...ledgerData(d) })) });
    const row = await tx.betEntry.update({
      where: { id: bet.id },
      // a closing price entered by the user always wins over a captured one (lib/clv/capture.ts)
      data: { status, ...(opts?.closingDecimalOdds ? { closingDecimalOdds: opts.closingDecimalOdds, closingSource: "user", closingSnapshotId: null, closingObservedAt: null, closingUnavailableReason: null } : {}) },
      include: betInclude
    });
    return toTrackedBet(row);
  });
}

// ---------------------------------------------------------------------------
// Prediction positions
// ---------------------------------------------------------------------------

type PositionRow = Prisma.PredictionPositionGetPayload<object>;

function toPosition(row: PositionRow): PredictionPosition {
  return {
    id: row.id,
    userId: row.userId,
    provider: row.provider as PredictionPosition["provider"],
    providerMarketId: row.providerMarketId,
    marketTitle: row.marketTitle,
    outcomeLabel: row.outcomeLabel,
    entryPrice: Number(row.entryPrice),
    stakeAmount: Number(row.stakeAmount),
    currency: "USD",
    placedAt: row.placedAt.toISOString(),
    status: row.status as PredictionPositionStatus,
    closingPrice: row.closingPrice === null ? null : Number(row.closingPrice),
    notes: decryptNote(row.notesEncrypted, noteWarning(`prediction position ${row.id}`)),
    netProfit: Number(row.netProfit),
    returnedAmount: Number(row.returnedAmount),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    history: (row.history ?? []) as PredictionPosition["history"]
  };
}

export async function createPredictionPosition(input: CreatePredictionPositionInput): Promise<PredictionPosition> {
  const settled = settlePredictionPosition({ stakeAmount: input.stakeAmount, entryPrice: input.entryPrice, status: "open" });
  const row = await prisma.predictionPosition.create({
    data: {
      userId: input.userId,
      provider: input.provider,
      providerMarketId: input.providerMarketId,
      marketTitle: input.marketTitle,
      outcomeLabel: input.outcomeLabel,
      entryPrice: input.entryPrice,
      stakeAmount: input.stakeAmount,
      placedAt: new Date(input.placedAt),
      notesEncrypted: encryptNote(input.notes),
      netProfit: money(settled.netProfit),
      returnedAmount: money(settled.returnedAmount),
      // the ledger, in the same write (as for bets)
      ledgerEntries: { create: [{ userId: input.userId, ...ledgerData(stakeEntry(input.stakeAmount, input.placedAt)) }] }
    }
  });
  return toPosition(row);
}

export async function listPredictionPositions(userId: string): Promise<PredictionPosition[]> {
  const rows = await prisma.predictionPosition.findMany({ where: { userId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
  return rows.map(toPosition);
}

export async function settleTrackedPredictionPosition(
  userId: string,
  positionId: string,
  status: PredictionPositionStatus,
  opts?: { closingPrice?: number }
): Promise<PredictionPosition | null> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM prediction_positions WHERE id = ${positionId} AND "userId" = ${userId} FOR UPDATE`; // same reason as bets: its ledger must not be written twice
    const row = await tx.predictionPosition.findFirst({ where: { id: positionId, userId } });
    if (!row) return null;
    const settled = settlePredictionPosition({ stakeAmount: Number(row.stakeAmount), entryPrice: Number(row.entryPrice), status });
    const changedAt = new Date().toISOString();
    const history = [...((row.history ?? []) as PredictionPosition["history"]), { changedAt, field: "status", from: row.status, to: status }];
    // ledger: reverse any earlier credit, then book the new result (lib/ledger/entries.ts)
    const sofar = (await tx.ledgerEntry.findMany({ where: { predictionPositionId: row.id }, orderBy: { seq: "asc" } })).map((e) => ({ type: e.type as LedgerEntryType, amount: Number(e.amount), effectiveAt: e.effectiveAt.toISOString() }));
    const drafts = settlementEntries(sofar, status, money(settled.returnedAmount), changedAt);
    if (drafts.length) await tx.ledgerEntry.createMany({ data: drafts.map((d) => ({ userId, predictionPositionId: row.id, ...ledgerData(d) })) });
    const updated = await tx.predictionPosition.update({
      where: { id: row.id },
      data: {
        status,
        netProfit: money(settled.netProfit),
        returnedAmount: money(settled.returnedAmount),
        history,
        ...(opts?.closingPrice !== undefined ? { closingPrice: opts.closingPrice } : {})
      }
    });
    return toPosition(updated);
  });
}

// ---------------------------------------------------------------------------
// Alerts and fired-alert history
// ---------------------------------------------------------------------------

type AlertRow = Prisma.AlertGetPayload<object>;

function toAlert(row: AlertRow): AlertDef {
  return {
    id: row.id,
    userId: row.userId,
    subjectLabel: row.subjectLabel,
    subjectType: row.subjectType as AlertDef["subjectType"],
    subjectId: row.subjectId,
    conditionType: row.conditionType as AlertDef["conditionType"],
    threshold: row.threshold === null ? 0 : Number(row.threshold),
    channel: row.channel as AlertDef["channel"],
    quietHoursStart: row.quietHoursStart,
    quietHoursEnd: row.quietHoursEnd,
    status: row.status,
    cooldownSeconds: row.cooldownSeconds,
    createdAt: row.createdAt.toISOString(),
    lastTriggeredAt: row.lastTriggeredAt ? row.lastTriggeredAt.toISOString() : null
  };
}

export async function createAlert(input: Omit<AlertDef, "id" | "createdAt" | "lastTriggeredAt" | "status">): Promise<AlertDef> {
  const row = await prisma.alert.create({
    data: {
      userId: input.userId,
      subjectLabel: input.subjectLabel,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      conditionType: input.conditionType,
      threshold: input.threshold,
      channel: input.channel,
      quietHoursStart: input.quietHoursStart,
      quietHoursEnd: input.quietHoursEnd,
      cooldownSeconds: input.cooldownSeconds
    }
  });
  return toAlert(row);
}

export async function listAlerts(userId: string): Promise<AlertDef[]> {
  const rows = await prisma.alert.findMany({ where: { userId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
  return rows.map(toAlert);
}

export async function setAlertStatus(userId: string, alertId: string, status: AlertDef["status"]): Promise<AlertDef | null> {
  const { count } = await prisma.alert.updateMany({ where: { id: alertId, userId }, data: { status } });
  if (count === 0) return null;
  return toAlert(await prisma.alert.findUniqueOrThrow({ where: { id: alertId } }));
}

/** Deletes the alert; its fired-event history is kept (alert_events.alertId is set to null). */
export async function deleteAlert(userId: string, alertId: string): Promise<boolean> {
  const { count } = await prisma.alert.deleteMany({ where: { id: alertId, userId } });
  return count > 0;
}

export async function listAllActiveAlerts(): Promise<AlertDef[]> {
  const rows = await prisma.alert.findMany({ where: { status: "active" } });
  return rows.map(toAlert);
}

export async function markAlertTriggered(userId: string, alertId: string, at: string): Promise<void> {
  await prisma.alert.updateMany({ where: { id: alertId, userId }, data: { lastTriggeredAt: new Date(at) } });
}

export async function recordAlertEvent(userId: string, input: Omit<AlertFiredEvent, "id">): Promise<AlertFiredEvent> {
  const evidence = { subjectLabel: input.subjectLabel, conditionType: input.conditionType, message: input.message };
  try {
    const row = await prisma.alertEvent.create({
      data: {
        alertId: input.alertId,
        userId,
        triggeredAt: new Date(input.triggeredAt),
        transitionKey: `fired:${input.triggeredAt}`,
        evidence
      }
    });
    return { id: row.id, alertId: input.alertId, ...evidence, triggeredAt: row.triggeredAt.toISOString() };
  } catch (error) {
    // Same alert, same instant: already recorded (the unique key exists for exactly this idempotency).
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const existing = await prisma.alertEvent.findFirstOrThrow({ where: { alertId: input.alertId, transitionKey: `fired:${input.triggeredAt}` } });
      return { id: existing.id, alertId: input.alertId, ...evidence, triggeredAt: existing.triggeredAt.toISOString() };
    }
    throw error;
  }
}

export async function listAlertEvents(userId: string): Promise<AlertFiredEvent[]> {
  const rows = await prisma.alertEvent.findMany({ where: { userId }, orderBy: [{ triggeredAt: "desc" }, { id: "desc" }], take: ALERT_EVENTS_SHOWN });
  return rows.map((row) => {
    const e = row.evidence as { subjectLabel?: string; conditionType?: AlertDef["conditionType"]; message?: string };
    return {
      id: row.id,
      alertId: row.alertId ?? "",
      subjectLabel: e.subjectLabel ?? "",
      conditionType: e.conditionType ?? "edge_threshold",
      message: e.message ?? "",
      triggeredAt: row.triggeredAt.toISOString()
    };
  });
}

// ---------------------------------------------------------------------------
// Watchlist: one default list per user
// ---------------------------------------------------------------------------

async function defaultWatchlistId(userId: string): Promise<string> {
  const row = await prisma.watchlist.upsert({
    where: { userId_name: { userId, name: DEFAULT_WATCHLIST } },
    update: {},
    create: { userId, name: DEFAULT_WATCHLIST },
    select: { id: true }
  });
  return row.id;
}

export async function addToWatchlist(userId: string, outcomeId: string): Promise<void> {
  const watchlistId = await defaultWatchlistId(userId);
  await prisma.watchlistItem.createMany({ data: [{ watchlistId, outcomeId }], skipDuplicates: true });
}

export async function removeFromWatchlist(userId: string, outcomeId: string): Promise<void> {
  await prisma.watchlistItem.deleteMany({ where: { outcomeId, watchlist: { userId, name: DEFAULT_WATCHLIST } } });
}

export async function listWatchlist(userId: string): Promise<string[]> {
  const rows = await prisma.watchlistItem.findMany({
    where: { watchlist: { userId, name: DEFAULT_WATCHLIST } },
    orderBy: [{ addedAt: "desc" }, { id: "desc" }],
    select: { outcomeId: true }
  });
  return rows.map((r) => r.outcomeId);
}

// ---------------------------------------------------------------------------
// AI explanation daily counter (UTC day, same as the in-memory version)
// ---------------------------------------------------------------------------

const todayKey = () => new Date().toISOString().slice(0, 10);

export async function getAiUsageToday(userId: string): Promise<number> {
  const row = await prisma.aiUsageDay.findUnique({ where: { userId_day: { userId, day: todayKey() } } });
  return row?.count ?? 0;
}

/** Atomic: concurrent explanations can't both read N and write N+1. */
export async function incrementAiUsage(userId: string): Promise<number> {
  const day = todayKey();
  const row = await prisma.aiUsageDay.upsert({
    where: { userId_day: { userId, day } },
    update: { count: { increment: 1 } },
    create: { userId, day, count: 1 }
  });
  return row.count;
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

/** Email + timezone for alert delivery and quiet hours. */
export async function getUserContact(userId: string): Promise<{ email: string; timezone: string } | null> {
  const row = await prisma.user.findUnique({ where: { id: userId }, include: { profile: { select: { timezone: true } } } });
  return row ? { email: row.email, timezone: row.profile?.timezone ?? "UTC" } : null;
}

/**
 * Mock auth + real data (local development): the session user exists only in
 * the in-memory auth store, so give it a Postgres `users` row keyed by email
 * - the one stable identifier mock auth has. Role is always "user" in the
 * table (mock-auth admin comes from the session, not from here). Timezone is
 * mirrored into user_profiles so alert quiet hours work.
 */
export async function ensureUserForEmail(email: string, timezone: string): Promise<string> {
  const normalized = email.toLowerCase();
  const user = await prisma.user.upsert({ where: { email: normalized }, update: {}, create: { email: normalized }, select: { id: true } });
  await prisma.userProfile.upsert({ where: { userId: user.id }, update: { timezone }, create: { userId: user.id, timezone } });
  return user.id;
}
