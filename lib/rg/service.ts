/**
 * Limits against the user's tracked activity (responsible-gambling stage C,
 * audit M15.02). Storage follows lib/user-activity.ts: Postgres when
 * USE_MOCK_DATA="false", memory otherwise, no fallback between them.
 * Every function takes the ID from activityUserId(session).
 */
import * as db from "../db/rg-limits";
import * as mem from "../mock/rg-limits";
import { listBets, listPredictionPositions, userActivityStore } from "../user-activity";
import {
  LIMIT_KINDS,
  LIMIT_PERIODS,
  applyLimitChange,
  breachMessage,
  effectiveSetting,
  emptySetting,
  findBreaches,
  settledAtOf,
  usageFor,
  type Activity,
  type LimitBreach,
  type LimitChange,
  type LimitKind,
  type LimitPeriod,
  type LimitSetting,
  type PeriodUsage
} from "./limits";
import type { LimitEvent, LimitTrigger } from "./types";

const store = () => (userActivityStore() === "postgres" ? db : mem);

export async function listActivity(userId: string): Promise<Activity[]> {
  const [bets, positions] = await Promise.all([listBets(userId), listPredictionPositions(userId)]);
  return [
    ...bets.map((b) => ({ stake: b.stakeAmount, placedAt: b.placedAt, status: b.status, netProfit: b.netProfit, settledAt: settledAtOf(b) })),
    ...positions.map((p) => ({ stake: p.stakeAmount, placedAt: p.placedAt, status: p.status, netProfit: p.netProfit, settledAt: settledAtOf(p) }))
  ];
}

/** All four settings (missing ones as "no limit"), as they stand now. */
export async function getLimitSettings(userId: string, now = new Date()): Promise<LimitSetting[]> {
  const saved = await store().listLimitSettings(userId);
  return LIMIT_KINDS.flatMap((kind) =>
    LIMIT_PERIODS.map((period) => effectiveSetting(saved.find((s) => s.kind === kind && s.period === period) ?? emptySetting(kind, period), now))
  );
}

export interface LimitStatus {
  settings: LimitSetting[];
  usage: Record<LimitPeriod, PeriodUsage>;
  breaches: (LimitBreach & { message: string })[];
}

export async function getLimitStatus(userId: string, now = new Date()): Promise<LimitStatus> {
  const [settings, activity] = await Promise.all([getLimitSettings(userId, now), listActivity(userId)]);
  return {
    settings,
    usage: { week: usageFor(activity, "week", now), month: usageFor(activity, "month", now) },
    breaches: findBreaches(settings, activity, now).map((b) => ({ ...b, message: breachMessage(b) }))
  };
}

export async function setLimit(userId: string, kind: LimitKind, period: LimitPeriod, amount: number | null, now = new Date()): Promise<LimitChange> {
  const current = (await getLimitSettings(userId, now)).find((s) => s.kind === kind && s.period === period)!;
  const change = applyLimitChange(current, amount, now);
  if (change.applied !== "unchanged") await store().saveLimitSetting(userId, change.setting);
  return change;
}

/**
 * Called after the user logs or settles something. Records one event per
 * limit that is now reached, and returns the warnings to show. Never blocks.
 */
export async function checkLimitsAfter(userId: string, trigger: LimitTrigger, refId: string | null): Promise<string[]> {
  const { breaches } = await getLimitStatus(userId);
  if (!breaches.length) return [];
  await store().recordLimitEvents(
    userId,
    breaches.map((b) => ({ kind: b.kind, period: b.period, limitAmount: b.limit, observedAmount: b.observed, trigger, refId }))
  );
  return breaches.map((b) => b.message);
}

export async function listLimitEvents(userId: string): Promise<LimitEvent[]> {
  return store().listLimitEvents(userId);
}
