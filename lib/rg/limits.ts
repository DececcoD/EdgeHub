/**
 * Self-set spending and loss limits (responsible-gambling stage C, audit
 * M15.02). Pure: no I/O. They apply to what the user TRACKS in EdgeHub.
 * EdgeHub can't stop a bet at a sportsbook, so a limit warns and is
 * recorded; it never blocks logging (founder decision, 2026-12-07). Refusing
 * to track a bet that was already placed would only hide real losses.
 *
 * Rules:
 * - Periods are rolling: "week" = the last 7 days, "month" = the last 30.
 *   Calendar periods would reset on a fixed day, which is easier to game.
 * - Tightening (a new limit, or a lower one) applies at once. Loosening
 *   (raising or removing) waits LOOSEN_DELAY_MS, the usual cooling-off
 *   rule, so a limit can't be lifted in the moment.
 * - Stake = money put down on tracked bets and prediction positions placed
 *   in the period (voided bets excluded: the stake came back).
 *   Loss = net losses on bets and positions SETTLED in the period.
 * - A limit is "reached" when the amount is at or over it.
 */

export type LimitKind = "stake" | "loss";
export type LimitPeriod = "week" | "month";
export const LIMIT_KINDS: LimitKind[] = ["stake", "loss"];
export const LIMIT_PERIODS: LimitPeriod[] = ["week", "month"];
export const PERIOD_DAYS: Record<LimitPeriod, number> = { week: 7, month: 30 };
export const LOOSEN_DELAY_MS = 24 * 60 * 60 * 1000;
export const MAX_LIMIT = 1_000_000;

export interface LimitSetting {
  kind: LimitKind;
  period: LimitPeriod;
  amount: number | null;
  pendingAmount: number | null;
  pendingRemove: boolean;
  pendingEffectiveAt: string | null;
}

export const emptySetting = (kind: LimitKind, period: LimitPeriod): LimitSetting => ({
  kind,
  period,
  amount: null,
  pendingAmount: null,
  pendingRemove: false,
  pendingEffectiveAt: null
});

const hasPending = (s: LimitSetting) => s.pendingEffectiveAt !== null && (s.pendingRemove || s.pendingAmount !== null);

/** The setting as it stands at `now`: a pending loosening whose time has come is applied. */
export function effectiveSetting(s: LimitSetting, now: Date): LimitSetting {
  if (!hasPending(s) || new Date(s.pendingEffectiveAt!).getTime() > now.getTime()) return s;
  return { ...s, amount: s.pendingRemove ? null : s.pendingAmount, pendingAmount: null, pendingRemove: false, pendingEffectiveAt: null };
}

export type LimitChange = { setting: LimitSetting; applied: "now" | "after_delay" | "unchanged" };

/** Applies a requested limit (null = remove) under the tighten-now / loosen-later rule. */
export function applyLimitChange(current: LimitSetting, requested: number | null, now: Date): LimitChange {
  const s = effectiveSetting(current, now);
  const cleared = { pendingAmount: null, pendingRemove: false, pendingEffectiveAt: null };
  const later = new Date(now.getTime() + LOOSEN_DELAY_MS).toISOString();

  if (requested === null) {
    if (s.amount === null) return { setting: { ...s, ...cleared }, applied: hasPending(s) ? "now" : "unchanged" };
    return { setting: { ...s, pendingAmount: null, pendingRemove: true, pendingEffectiveAt: later }, applied: "after_delay" };
  }
  if (s.amount === null || requested <= s.amount) {
    // tightening (or the same value): at once, and it cancels any pending loosening
    return { setting: { ...s, amount: requested, ...cleared }, applied: s.amount === requested && !hasPending(s) ? "unchanged" : "now" };
  }
  return { setting: { ...s, pendingAmount: requested, pendingRemove: false, pendingEffectiveAt: later }, applied: "after_delay" };
}

/** One tracked bet or prediction position, as the limits see it. */
export interface Activity {
  stake: number;
  placedAt: string;
  status: string;
  netProfit: number;
  /** when it was settled; null while open */
  settledAt: string | null;
}

export interface PeriodUsage {
  staked: number;
  /** net result of what settled in the period (negative = lost money) */
  net: number;
  /** max(0, -net) */
  loss: number;
}

const round = (n: number) => Math.round(n * 100) / 100;

export function usageFor(activity: Activity[], period: LimitPeriod, now: Date): PeriodUsage {
  const from = now.getTime() - PERIOD_DAYS[period] * 24 * 60 * 60 * 1000;
  const inWindow = (iso: string | null) => iso !== null && new Date(iso).getTime() > from && new Date(iso).getTime() <= now.getTime();
  const staked = activity.filter((a) => a.status !== "void" && inWindow(a.placedAt)).reduce((s, a) => s + a.stake, 0);
  const net = activity.filter((a) => a.status !== "open" && inWindow(a.settledAt)).reduce((s, a) => s + a.netProfit, 0);
  return { staked: round(staked), net: round(net), loss: round(Math.max(0, -net)) };
}

export interface LimitBreach {
  kind: LimitKind;
  period: LimitPeriod;
  limit: number;
  observed: number;
}

export function findBreaches(settings: LimitSetting[], activity: Activity[], now: Date): LimitBreach[] {
  const out: LimitBreach[] = [];
  for (const raw of settings) {
    const s = effectiveSetting(raw, now);
    if (s.amount === null) continue;
    const usage = usageFor(activity, s.period, now);
    const observed = s.kind === "stake" ? usage.staked : usage.loss;
    if (observed >= s.amount) out.push({ kind: s.kind, period: s.period, limit: s.amount, observed });
  }
  return out;
}

const money = (n: number) => `$${n.toFixed(2)}`;
const PERIOD_LABEL: Record<LimitPeriod, string> = { week: "weekly", month: "monthly" };
const WINDOW_LABEL: Record<LimitPeriod, string> = { week: "the last 7 days", month: "the last 30 days" };

export function breachMessage(b: LimitBreach): string {
  return b.kind === "stake"
    ? `You've reached your ${PERIOD_LABEL[b.period]} spending limit: ${money(b.observed)} staked in ${WINDOW_LABEL[b.period]} (limit ${money(b.limit)}).`
    : `You've reached your ${PERIOD_LABEL[b.period]} loss limit: ${money(b.observed)} lost in ${WINDOW_LABEL[b.period]} (limit ${money(b.limit)}).`;
}

/** Shown wherever a limit warning is: what the limit can and can't do. */
export const LIMIT_SCOPE_NOTE =
  "EdgeHub can't stop bets at a sportsbook. These limits cover what you track here and warn you; to hard-stop spending, use your sportsbook's own deposit and loss limits.";

/** When a bet or position settled: the last status change away from open, else its last update. */
export function settledAtOf(item: { status: string; updatedAt: string; history: { changedAt: string; field: string; to: string }[] }): string | null {
  if (item.status === "open") return null;
  const last = [...item.history].reverse().find((h) => h.field === "status" && h.to !== "open");
  return last?.changedAt ?? item.updatedAt;
}

/** Totals for the performance page (audit M12.02: amount wagered and losses shown, not just derived). */
export interface ResultTotals {
  wagered: number;
  won: number;
  lost: number;
  net: number;
}

export function resultTotals(activity: Activity[], sinceMs: number | null, now: Date): ResultTotals {
  const inRange = (iso: string | null) => iso !== null && (sinceMs === null || new Date(iso).getTime() > now.getTime() - sinceMs);
  const wagered = activity.filter((a) => a.status !== "void" && inRange(a.placedAt)).reduce((s, a) => s + a.stake, 0);
  const settled = activity.filter((a) => a.status !== "open" && inRange(a.settledAt));
  const won = settled.filter((a) => a.netProfit > 0).reduce((s, a) => s + a.netProfit, 0);
  const lost = settled.filter((a) => a.netProfit < 0).reduce((s, a) => s - a.netProfit, 0);
  return { wagered: round(wagered), won: round(won), lost: round(lost), net: round(won - lost) };
}
