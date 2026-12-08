/**
 * The line a spread or total bet was placed at (audit M12.01 gap, backlog #2
 * leftover). Pure: no I/O.
 *
 * Stored from the bettor's side, exactly as the outcome is offered and as
 * lib/markets/outcome-views.ts computes OutcomeView.point:
 *  - spread: the side ("home" | "away") and that side's own line, so
 *    "Ravens +3.5" on the away team is { side: "away", line: 3.5 };
 *  - total: "over" | "under" and the total, e.g. { side: "over", line: 47.5 };
 *  - moneyline: no line; a side is optional.
 * A bet without a line is still valid; it just can't settle itself.
 */
import type { BetStatus } from "../calc/settlement";
import type { MarketType } from "../types";

export type BetSide = "home" | "away" | "over" | "under";

export interface BetLine {
  side: BetSide | null;
  line: number | null;
}

export type BetLineCheck = { ok: true; value: BetLine } | { ok: false; reason: string };

const SIDES: Record<MarketType, BetSide[]> = { moneyline: ["home", "away"], spread: ["home", "away"], total: ["over", "under"] };

/** Whether a side and line fit the market type. Both absent is fine (settled by hand). */
export function checkBetLine(marketType: MarketType, side: BetSide | null | undefined, line: number | null | undefined): BetLineCheck {
  const s = side ?? null;
  const l = line ?? null;
  if (s !== null && !SIDES[marketType].includes(s)) return { ok: false, reason: `A ${marketType} bet's side must be ${SIDES[marketType].join(" or ")}.` };
  if (marketType === "moneyline") {
    if (l !== null) return { ok: false, reason: "A moneyline bet has no line." };
    return { ok: true, value: { side: s, line: null } };
  }
  if (l === null) {
    if (s !== null) return { ok: false, reason: `A ${marketType} bet with a side also needs its line.` };
    return { ok: true, value: { side: null, line: null } };
  }
  if (!Number.isFinite(l) || Math.abs(l) > 1000) return { ok: false, reason: "The line must be a number." };
  if (Math.round(l * 100) !== l * 100) return { ok: false, reason: "Use at most two decimals for the line." };
  if (marketType === "total" && l <= 0) return { ok: false, reason: "A total must be above 0." };
  if (s === null) return { ok: false, reason: `A ${marketType} bet with a line also needs its side (${SIDES[marketType].join(" or ")}).` };
  return { ok: true, value: { side: s, line: l } };
}

/**
 * Whole and half-point lines settle to one result. Quarter lines (e.g. -0.25)
 * split the stake between two lines, which this tracker doesn't model, so they
 * are never settled automatically.
 */
export const isSettleableLine = (line: number) => Number.isInteger(line * 2);

/**
 * The result of a spread or total bet from a final score, or null when it
 * can't be decided without guessing (no line, a quarter line, no score).
 */
export function resolveLineResult(
  marketType: "spread" | "total",
  bet: BetLine,
  score: { homeScore: number | null; awayScore: number | null }
): BetStatus | null {
  if (bet.side === null || bet.line === null || !isSettleableLine(bet.line)) return null;
  if (score.homeScore === null || score.awayScore === null) return null;
  let margin: number;
  if (marketType === "spread") {
    if (bet.side !== "home" && bet.side !== "away") return null;
    const diff = bet.side === "home" ? score.homeScore - score.awayScore : score.awayScore - score.homeScore;
    margin = diff + bet.line;
  } else {
    if (bet.side !== "over" && bet.side !== "under") return null;
    const total = score.homeScore + score.awayScore;
    margin = bet.side === "over" ? total - bet.line : bet.line - total;
  }
  // scores are whole numbers and lines are halves, so this is exact
  return margin > 0 ? "won" : margin < 0 ? "lost" : "push";
}

/** "+3.5", "-7", "47.5" for display. */
export function formatBetLine(marketType: MarketType, line: number | null): string {
  if (line === null) return "";
  if (marketType === "total") return String(line);
  return line > 0 ? `+${line}` : String(line);
}
