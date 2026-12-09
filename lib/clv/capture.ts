/**
 * Closing-line value (CLV) capture: the closing price of a tracked bet, from
 * our own odds snapshots. Pure: no I/O (lib/db/clv.ts feeds it).
 *
 * The closing price is the last price the bettor's own sportsbook showed for
 * the same side, before the game started. It is only recorded when it is
 * fair to compare with the price the bet got:
 *  - the bet is linked to the game by its exact event id (as auto-settlement
 *    requires for confidence 1.0; a fuzzy name match is not good enough);
 *  - the bet was placed before the start (a live bet has no closing line);
 *  - the last snapshot is at most CLOSING_WINDOW_MINUTES before the start,
 *    so a price from hours earlier is never passed off as the close;
 *  - for a spread or total, the book closed at the bet's own line. If the
 *    line moved, the prices are for different bets and aren't comparable.
 * Anything else is "unavailable" with a reason, never a guess or a zero.
 */
import type { MarketType, SportsbookKey } from "../types";

/** How close to the start the last snapshot must be to count as the close. */
export const CLOSING_WINDOW_MINUTES = 60;
/** How long after the start a bet is checked, so a last pre-start ingest run has landed. */
export const CHECK_AFTER_START_MINUTES = 15;

export interface ClvBet {
  marketType: MarketType;
  sportsbookKey: SportsbookKey;
  selectionLabel: string;
  side: "home" | "away" | "over" | "under" | null;
  line: number | null;
  placedAt: string;
}

/** A snapshot at the bet's book for the bet's game and market type. */
export interface ClosingCandidate {
  id: string;
  side: string;
  outcomeLabel: string;
  point: number | null;
  decimalOdds: number;
  observedAt: string;
}

export type ClosingResult =
  | { kind: "not_yet" }
  | { kind: "captured"; decimalOdds: number; snapshotId: string; observedAt: string }
  | { kind: "unavailable"; reason: string };

const BOOK_NAME: Record<SportsbookKey, string> = { fanduel: "FanDuel", draftkings: "DraftKings", betmgm: "BetMGM", caesars: "Caesars" };
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const MIN = 60_000;

function describeGap(ms: number): string {
  const minutes = Math.round(ms / MIN);
  if (minutes < 120) return `${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} hours` : `${Math.round(hours / 24)} days`;
}

const formatLine = (marketType: MarketType, line: number) => (marketType === "spread" && line > 0 ? `+${line}` : `${line}`);

/** The bet's side: as recorded, or for a moneyline bet without one, the outcome whose label matches exactly. */
function betSide(bet: ClvBet, candidates: ClosingCandidate[]): string | null {
  if (bet.side) return bet.side;
  if (bet.marketType !== "moneyline") return null;
  const sides = new Set(candidates.filter((c) => norm(c.outcomeLabel) === norm(bet.selectionLabel)).map((c) => c.side));
  return sides.size === 1 ? [...sides][0]! : null;
}

/**
 * The closing price for one bet, or why there isn't one.
 * `eventStart` is null when the bet isn't linked to a game in our odds data.
 */
export function chooseClosingPrice(bet: ClvBet, eventStart: string | null, candidates: ClosingCandidate[], now: Date): ClosingResult {
  if (eventStart === null) return { kind: "unavailable", reason: "Not linked to a game in our odds data, so there's no closing price to compare." };
  const start = new Date(eventStart).getTime();
  if (now.getTime() < start + CHECK_AFTER_START_MINUTES * MIN) return { kind: "not_yet" };
  if (new Date(bet.placedAt).getTime() >= start) return { kind: "unavailable", reason: "Placed after the game started, so there's no closing line to compare." };
  if (bet.marketType !== "moneyline" && (bet.side === null || bet.line === null)) {
    return { kind: "unavailable", reason: `No ${bet.marketType} line was recorded with this bet, so its closing price can't be matched.` };
  }
  const book = BOOK_NAME[bet.sportsbookKey];
  const preStart = candidates.filter((c) => new Date(c.observedAt).getTime() <= start);
  if (preStart.length === 0) return { kind: "unavailable", reason: `We have no ${book} price for this game before the start.` };
  const side = betSide(bet, preStart);
  if (side === null) return { kind: "unavailable", reason: "Couldn't tell which side of the market this bet is on." };
  const before = preStart.filter((c) => c.side === side);
  if (before.length === 0) return { kind: "unavailable", reason: `We have no ${book} price for this side before the start.` };
  const lastAt = Math.max(...before.map((c) => new Date(c.observedAt).getTime()));
  if (start - lastAt > CLOSING_WINDOW_MINUTES * MIN) {
    return { kind: "unavailable", reason: `Our last ${book} price was ${describeGap(start - lastAt)} before the start, too early to count as the closing line.` };
  }
  const last = before.filter((c) => new Date(c.observedAt).getTime() === lastAt);
  const match = bet.marketType === "moneyline" ? last[0]! : last.find((c) => c.point !== null && Math.abs(c.point - bet.line!) < 0.001);
  if (!match) {
    const closedAt = last.find((c) => c.point !== null)?.point ?? undefined;
    return {
      kind: "unavailable",
      reason: `The line moved: ${book} closed at ${closedAt === undefined ? "a different line" : formatLine(bet.marketType, closedAt)}, the bet was at ${formatLine(bet.marketType, bet.line!)}. Prices at different lines aren't comparable.`
    };
  }
  return { kind: "captured", decimalOdds: match.decimalOdds, snapshotId: match.id, observedAt: match.observedAt };
}
