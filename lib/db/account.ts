/**
 * Postgres: everything stored about one user, for export and for deletion
 * (responsible-gambling stage B, audit M15.03, §7 #8).
 *
 * USER_DATA_TABLES lists every table that holds a user's rows, directly or
 * through a parent row; lib/account/account-coverage.test.ts fails if the
 * schema gains a user-linked model that isn't listed here, so a new table
 * can't silently escape export or deletion.
 */
import { prisma } from "./prisma";
import { listBets, listPredictionPositions, listAlerts } from "./user-activity";

/** Prisma model names, in the order deleteUserData removes them (children first). */
export const USER_DATA_TABLES = [
  "AnalysisEvidence",
  "AnalysisOutput",
  "AnalysisRequest",
  "LedgerEntry",
  "BetSettlement",
  "BetLeg",
  "BetEntry",
  "AlertEvent",
  "Alert",
  "WatchlistItem",
  "Watchlist",
  "SavedView",
  "Bankroll",
  "PredictionPosition",
  "AiUsageDay",
  "RgLimitEvent",
  "RgLimit",
  "RgBreak",
  "ConsentEvent",
  "Entitlement",
  "Subscription",
  "UserProfile",
  "User"
] as const;

/** Kept, but detached from the user: the admin audit trail (actorId set to null). */
export const DETACHED_TABLES = ["AuditLog"] as const;

export async function getAccountRecord(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, role: true, clerkUserId: true, createdAt: true, subscription: { select: { plan: true, status: true, stripeSubscriptionId: true, currentPeriodEnd: true } } }
  });
}

/** Every row stored about the user. Notes come back decrypted, exactly as the user sees them. */
export async function exportUserData(userId: string) {
  const where = { userId };
  const ofMyBets = { betEntry: { userId } };
  const [user, profile, subscription, entitlement, consents, bets, betLegs, betSettlements, ledger, positions, alerts, alertEvents, watchlists, savedViews, bankroll, aiUsage, analyses, auditActions, limits, limitEvents, breaks] =
    await Promise.all([
      prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, role: true, createdAt: true, updatedAt: true } }),
      prisma.userProfile.findUnique({ where, select: { oddsFormat: true, favoriteLeagues: true, favoriteBooks: true, timezone: true, displayUnits: true, onboardedAt: true, updatedAt: true } }),
      prisma.subscription.findUnique({ where, select: { plan: true, status: true, currentPeriodEnd: true, createdAt: true, updatedAt: true } }),
      prisma.entitlement.findUnique({ where }),
      prisma.consentEvent.findMany({ where, orderBy: { consentedAt: "asc" }, select: { kind: true, source: true, policyVersion: true, jurisdiction: true, minAgeAttested: true, consentedAt: true, unsubscribedAt: true } }),
      listBets(userId),
      prisma.betLeg.findMany({ where: ofMyBets }),
      prisma.betSettlement.findMany({ where: ofMyBets, orderBy: { settledAt: "asc" } }),
      prisma.ledgerEntry.findMany({ where, orderBy: { effectiveAt: "asc" } }),
      listPredictionPositions(userId),
      listAlerts(userId),
      prisma.alertEvent.findMany({ where, orderBy: { triggeredAt: "asc" } }),
      prisma.watchlist.findMany({ where, include: { items: { select: { outcomeId: true, addedAt: true } } } }),
      prisma.savedView.findMany({ where }),
      prisma.bankroll.findUnique({ where }),
      prisma.aiUsageDay.findMany({ where, orderBy: { day: "asc" } }),
      prisma.analysisRequest.findMany({ where, include: { evidence: true, outputs: true } }),
      prisma.auditLog.findMany({ where: { actorId: userId }, orderBy: { createdAt: "asc" } }),
      prisma.rgLimit.findMany({ where }),
      prisma.rgLimitEvent.findMany({ where, orderBy: { createdAt: "asc" } }),
      prisma.rgBreak.findMany({ where, orderBy: { startsAt: "asc" } })
    ]);
  return {
    user,
    profile,
    subscription,
    entitlement,
    consents,
    trackedBets: bets,
    betLegs,
    betSettlements,
    ledgerEntries: ledger,
    predictionPositions: positions,
    alerts,
    alertHistory: alertEvents,
    watchlists,
    savedViews,
    bankroll,
    aiUsageByDay: aiUsage,
    aiAnalyses: analyses,
    auditLogActions: auditActions,
    limits,
    limitEvents,
    breaks
  };
}

export type DeletionCounts = Partial<Record<(typeof USER_DATA_TABLES)[number] | "AuditLogDetached", number>>;

/**
 * Deletes every row of the user's in one transaction: all of it or none of it.
 * Admin audit-log rows the user is named on as actor are kept with the actor
 * removed. Market and odds data are never touched (they aren't the user's).
 */
export async function deleteUserData(userId: string): Promise<DeletionCounts> {
  return prisma.$transaction(async (tx) => {
    const where = { userId };
    const betIds = (await tx.betEntry.findMany({ where, select: { id: true } })).map((b) => b.id);
    const requestIds = (await tx.analysisRequest.findMany({ where, select: { id: true } })).map((r) => r.id);
    const watchlistIds = (await tx.watchlist.findMany({ where, select: { id: true } })).map((w) => w.id);
    const c: DeletionCounts = {};
    c.AnalysisEvidence = (await tx.analysisEvidence.deleteMany({ where: { analysisRequestId: { in: requestIds } } })).count;
    c.AnalysisOutput = (await tx.analysisOutput.deleteMany({ where: { analysisRequestId: { in: requestIds } } })).count;
    c.AnalysisRequest = (await tx.analysisRequest.deleteMany({ where })).count;
    c.LedgerEntry = (await tx.ledgerEntry.deleteMany({ where: { OR: [where, { betEntryId: { in: betIds } }] } })).count;
    c.BetSettlement = (await tx.betSettlement.deleteMany({ where: { betEntryId: { in: betIds } } })).count;
    c.BetLeg = (await tx.betLeg.deleteMany({ where: { betEntryId: { in: betIds } } })).count;
    c.BetEntry = (await tx.betEntry.deleteMany({ where })).count;
    c.AlertEvent = (await tx.alertEvent.deleteMany({ where })).count;
    c.Alert = (await tx.alert.deleteMany({ where })).count;
    c.WatchlistItem = (await tx.watchlistItem.deleteMany({ where: { watchlistId: { in: watchlistIds } } })).count;
    c.Watchlist = (await tx.watchlist.deleteMany({ where })).count;
    c.SavedView = (await tx.savedView.deleteMany({ where })).count;
    c.Bankroll = (await tx.bankroll.deleteMany({ where })).count;
    c.PredictionPosition = (await tx.predictionPosition.deleteMany({ where })).count;
    c.AiUsageDay = (await tx.aiUsageDay.deleteMany({ where })).count;
    c.RgLimitEvent = (await tx.rgLimitEvent.deleteMany({ where })).count;
    c.RgLimit = (await tx.rgLimit.deleteMany({ where })).count;
    c.RgBreak = (await tx.rgBreak.deleteMany({ where })).count;
    c.ConsentEvent = (await tx.consentEvent.deleteMany({ where })).count;
    c.Entitlement = (await tx.entitlement.deleteMany({ where })).count;
    c.Subscription = (await tx.subscription.deleteMany({ where })).count;
    c.UserProfile = (await tx.userProfile.deleteMany({ where })).count;
    c.AuditLogDetached = (await tx.auditLog.updateMany({ where: { actorId: userId }, data: { actorId: null } })).count;
    c.User = (await tx.user.deleteMany({ where: { id: userId } })).count;
    // The deletion itself is recorded without naming the person: the row ID only.
    await tx.auditLog.create({
      data: { actorType: "user", actorId: null, action: "account.deleted", objectType: "user", objectId: userId, requestId: `acct_del_${Date.now().toString(36)}` }
    });
    return c;
  });
}
