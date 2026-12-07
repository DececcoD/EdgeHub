/**
 * Breaks the user chooses (responsible-gambling stage D, audit M15.04).
 * Pure: no I/O.
 *
 * - Cool-off: 24 hours, 7 days or 30 days.
 * - Self-exclusion: 6 months, 1 year or permanent.
 * - Neither can be ended early. A new break can only make the current one
 *   longer or stronger (a self-exclusion during a cool-off), never shorter.
 * - After a self-exclusion ends, access doesn't come back by itself: the user
 *   asks to return, which starts a 24-hour wait (a "return" row).
 * - While any of these apply, betting-signal pages and APIs are closed and
 *   alerts are held. The tracker history, portfolio, account settings,
 *   learning pages, data export and account deletion stay available.
 */

export type BreakKind = "cool_off" | "self_exclusion" | "return";
export type BreakDuration = "24h" | "7d" | "30d" | "6m" | "1y" | "permanent";

export const COOL_OFF_DURATIONS: BreakDuration[] = ["24h", "7d", "30d"];
export const SELF_EXCLUSION_DURATIONS: BreakDuration[] = ["6m", "1y", "permanent"];
export const RETURN_WAIT_MS = 24 * 60 * 60 * 1000;

export interface BreakRow {
  kind: BreakKind;
  startsAt: string;
  /** null = permanent */
  endsAt: string | null;
}

export type BreakState =
  | { status: "none" }
  | { status: "cool_off" | "self_exclusion" | "return_wait"; endsAt: string | null }
  | { status: "return_required"; endedAt: string };

export const isBlocked = (s: BreakState) => s.status !== "none";

/** When a break of this length that starts at `from` ends; null = permanent. */
export function breakEnd(duration: BreakDuration, from: Date): string | null {
  const d = new Date(from);
  switch (duration) {
    case "24h":
      return new Date(d.getTime() + 24 * 60 * 60 * 1000).toISOString();
    case "7d":
      return new Date(d.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
    case "30d":
      return new Date(d.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
    case "6m":
      d.setUTCMonth(d.getUTCMonth() + 6);
      return d.toISOString();
    case "1y":
      d.setUTCFullYear(d.getUTCFullYear() + 1);
      return d.toISOString();
    case "permanent":
      return null;
  }
}

const t = (iso: string) => new Date(iso).getTime();
const isActive = (r: BreakRow, now: Date) => t(r.startsAt) <= now.getTime() && (r.endsAt === null || t(r.endsAt) > now.getTime());
/** The latest end among rows; null if any is permanent. */
const latestEnd = (rows: BreakRow[]) => (rows.some((r) => r.endsAt === null) ? null : rows.map((r) => r.endsAt!).sort().at(-1)!);

/**
 * The user's state now. `carried` is a self-exclusion carried over from a
 * deleted account with the same email (see lib/rg/break-service.ts).
 */
export function breakState(rows: BreakRow[], now: Date, carried: { endsAt: string | null } | null = null): BreakState {
  const all: BreakRow[] = carried ? [...rows, { kind: "self_exclusion", startsAt: new Date(0).toISOString(), endsAt: carried.endsAt }] : rows;
  const active = all.filter((r) => isActive(r, now));
  for (const [kind, status] of [["self_exclusion", "self_exclusion"], ["cool_off", "cool_off"], ["return", "return_wait"]] as const) {
    const of = active.filter((r) => r.kind === kind);
    if (of.length) return { status, endsAt: latestEnd(of) };
  }
  const ended = all.filter((r) => r.kind === "self_exclusion" && r.endsAt !== null && t(r.endsAt) <= now.getTime());
  if (ended.length) {
    const endedAt = latestEnd(ended)!;
    const returned = all.some((r) => r.kind === "return" && t(r.startsAt) >= t(endedAt));
    if (!returned) return { status: "return_required", endedAt };
  }
  return { status: "none" };
}

export type StartBreakDecision = { ok: true; row: BreakRow } | { ok: false; reason: string };

/** Whether a new break may start now: it must be at least as long and as strong as what applies. */
export function decideNewBreak(rows: BreakRow[], kind: "cool_off" | "self_exclusion", duration: BreakDuration, now: Date, carried: { endsAt: string | null } | null = null): StartBreakDecision {
  const allowed = kind === "cool_off" ? COOL_OFF_DURATIONS : SELF_EXCLUSION_DURATIONS;
  if (!allowed.includes(duration)) return { ok: false, reason: `A ${kind === "cool_off" ? "cool-off" : "self-exclusion"} can't be ${duration}.` };
  const endsAt = breakEnd(duration, now);
  const row: BreakRow = { kind, startsAt: now.toISOString(), endsAt };
  const state = breakState(rows, now, carried);
  if (state.status === "self_exclusion" && kind === "cool_off") return { ok: false, reason: "You're already self-excluded; a cool-off would change nothing." };
  if (state.status === "cool_off" || state.status === "self_exclusion") {
    const current = state.endsAt;
    const longer = current !== null && (endsAt === null || t(endsAt) > t(current));
    const stronger = state.status === "cool_off" && kind === "self_exclusion";
    if (!longer && !stronger) return { ok: false, reason: "You're already on a break that lasts at least that long. A break can be made longer, never shorter." };
  }
  return { ok: true, row };
}

/** After a self-exclusion has ended: the user asks to come back, which is a 24-hour wait. */
export function decideReturn(rows: BreakRow[], now: Date, carried: { endsAt: string | null } | null = null): StartBreakDecision {
  const state = breakState(rows, now, carried);
  if (state.status !== "return_required") return { ok: false, reason: "There is no ended self-exclusion to return from." };
  return { ok: true, row: { kind: "return", startsAt: now.toISOString(), endsAt: new Date(now.getTime() + RETURN_WAIT_MS).toISOString() } };
}

export const DURATION_LABEL: Record<BreakDuration, string> = {
  "24h": "24 hours",
  "7d": "7 days",
  "30d": "30 days",
  "6m": "6 months",
  "1y": "1 year",
  permanent: "Permanently"
};
