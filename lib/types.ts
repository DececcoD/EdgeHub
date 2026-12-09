/** Shared domain types for the mock data layer, API routes, and UI. */

import type { FreshnessState } from "./calc/freshness";
import type { BetStatus } from "./calc/settlement";

export type LeagueKey = "nfl" | "nba" | "mlb" | "nhl";
export type SportsbookKey = "fanduel" | "draftkings" | "betmgm" | "caesars";
export type MarketType = "moneyline" | "spread" | "total";
export type OddsFormat = "american" | "decimal";
export type Plan = "free" | "pro" | "elite";

export interface TeamRef {
  key: string;
  name: string;
  city: string;
  leagueKey: LeagueKey;
}

export interface EventSummary {
  id: string;
  leagueKey: LeagueKey;
  home: TeamRef;
  away: TeamRef;
  startAt: string; // ISO
  status: "scheduled" | "live" | "final";
  /** Non-null only once status is "final" - the real final score, used by
   * lib/tracker/settlement.ts to auto-settle moneyline bets. */
  homeScore: number | null;
  awayScore: number | null;
  /** Real venue name, or null when no source has reported one - never a made-up placeholder in real mode (audit M02 / §7 #13). */
  venue: string | null;
  isOutdoor: boolean;
  /** In-game / final state from the live-scores feed (lib/live/live-scores.ts).
   * Absent when there's no feed data for this event or SHOW_LIVE_SCORES=false. */
  live?: LiveGameView | null;
}

export interface LiveGameView {
  /** "pre" = scheduled (no score shown); "in" = in progress; "post" = final, postponed, or canceled. */
  state: "pre" | "in" | "post";
  /** Provider's own status text: "Q3 6:42", "Final", "Halftime", "Sat, December 5th at 7:00 PM EST". */
  statusDetail: string | null;
  period: number | null;
  clock: string | null;
  homeScore: number | null;
  awayScore: number | null;
  /** In-game leaders once a game starts; ESPN lists season leaders before it does. */
  leaders: { category: string; displayValue: string | null; athleteName: string | null; side: "home" | "away" | null }[];
  observedAt: string; // ISO
  /** True when an in-progress game's data hasn't refreshed recently - never shown as current. */
  stale: boolean;
  /** "espn" in real mode; "demo" for mock-mode sample data. */
  source: "espn" | "demo";
}

export interface BookQuote {
  sportsbookKey: SportsbookKey;
  sportsbookName: string;
  americanOdds: number;
  decimalOdds: number;
  point: number | null;
  observedAt: string; // ISO
  freshness: FreshnessState;
}

export interface OutcomeView {
  outcomeId: string;
  label: string; // "Ravens", "Ravens -3.5", "Over 47.5"
  side: "home" | "away" | "over" | "under";
  point: number | null;
  quotes: BookQuote[]; // one per book that has this outcome, freshest first
  bestQuote: BookQuote | null; // best displayed price among fresh + eligible quotes only
  consensus: {
    methodVersion: string;
    probability: number; // no-vig, 0-1
    eligibleBooks: number;
    overround: number;
  } | null;
  estimate: {
    source: "consensus"; // MVP: no proprietary model at launch
    pEstimate: number;
  } | null;
  edgePp: number | null; // edge in percentage points, using bestQuote's implied prob
  ev: number | null; // EV per $1 staked at bestQuote
  evPercent: number | null;
  score: number | null;
  scoreVersion: string | null;
  dataQuality: "complete" | "partial" | "stale" | "mapping_review" | "unavailable";
}

export interface MarketView {
  marketId: string;
  event: EventSummary;
  marketType: MarketType;
  /** The market's line (lib/markets/lines.ts): the home team's spread, the
   * total, or null for moneyline. Each spread/total market is exactly one line. */
  line: number | null;
  period: "full_game";
  rulesVersion: string;
  outcomes: OutcomeView[];
}

export interface ProviderHealthRow {
  providerKey: string;
  providerName: string;
  booksCovered: string[];
  status: "healthy" | "degraded" | "down";
  quotaRemaining: number | null;
  latencyMs: number | null;
  lastSuccessAt: string | null;
  circuitBreakerOpen: boolean;
  consecutiveFailures: number;
}

export interface OpportunityRow {
  outcomeId: string;
  marketId: string;
  marketType: MarketType;
  event: EventSummary;
  outcomeLabel: string;
  point: number | null;
  bestQuote: BookQuote;
  edgePp: number;
  evPercent: number;
  score: number;
  scoreVersion: string;
  consensusEligibleBooks: number;
  dataQuality: "complete" | "partial";
  edgeSource: "market" | "model";
}

export interface TrackedBet {
  id: string;
  userId: string;
  eventId: string;
  eventLabel: string;
  leagueKey: LeagueKey;
  marketType: MarketType;
  selectionLabel: string;
  sportsbookKey: SportsbookKey;
  placedAt: string;
  oddsDecimal: number;
  oddsAmerican: number;
  stakeAmount: number;
  currency: "USD";
  status: BetStatus;
  closingDecimalOdds: number | null; // null = unavailable, never assumed
  /** Where the closing price came from (lib/clv/capture.ts): entered by the user, or captured from our snapshots. */
  closingSource: "user" | "captured" | null;
  /** Captured only: when the book showed that closing price. */
  closingObservedAt: string | null;
  /** Checked, but no fair closing price exists; shown instead of a CLV figure. */
  closingUnavailableReason: string | null;
  /** Bettor's side and line (lib/tracker/bet-line.ts); null = not recorded. */
  side: "home" | "away" | "over" | "under" | null;
  line: number | null;
  notes?: string;
  netProfit: number;
  returnedAmount: number;
  createdAt: string;
  updatedAt: string;
  history: { changedAt: string; field: string; from: string; to: string }[];
}

/**
 * The "prediction portfolio" (Section 15.2) - the Tracker equivalent for
 * Kalshi/Polymarket positions. Deliberately narrower than TrackedBet: no
 * cash-out states, since neither provider's early-exit mechanics are
 * modeled here (Section 6's cash-out formulas are sportsbook-specific) -
 * a contract either resolves or doesn't. Stored like TrackedBet/AlertDef/
 * watchlist: Postgres in real mode, memory in mock mode (lib/user-activity.ts).
 */
export type PredictionPositionStatus = "open" | "won" | "lost" | "void";

export interface PredictionPosition {
  id: string;
  userId: string;
  provider: "kalshi" | "polymarket";
  providerMarketId: string;
  marketTitle: string;
  outcomeLabel: string; // "Yes" / "No" / a named outcome
  entryPrice: number; // 0-1, price per share/contract at entry
  stakeAmount: number; // dollars paid
  currency: "USD";
  placedAt: string;
  status: PredictionPositionStatus;
  closingPrice: number | null; // null = unavailable, never assumed
  notes?: string;
  netProfit: number;
  returnedAmount: number;
  createdAt: string;
  updatedAt: string;
  history: { changedAt: string; field: string; from: string; to: string }[];
}

export interface AlertDef {
  id: string;
  userId: string;
  subjectLabel: string;
  subjectType: "outcome" | "market";
  subjectId: string;
  conditionType: "odds_threshold" | "edge_threshold" | "book_spread" | "movement" | "start_reminder";
  threshold: number;
  channel: "in_app" | "email";
  quietHoursStart: string;
  quietHoursEnd: string;
  status: "active" | "paused" | "expired";
  cooldownSeconds: number;
  createdAt: string;
  lastTriggeredAt: string | null;
}

export interface AlertFiredEvent {
  id: string;
  alertId: string;
  subjectLabel: string;
  conditionType: AlertDef["conditionType"];
  message: string;
  triggeredAt: string;
}

export interface UserPreferences {
  oddsFormat: OddsFormat;
  favoriteLeagues: LeagueKey[];
  favoriteBooks: SportsbookKey[];
  timezone: string;
  onboardedAt: string | null;
}

export interface MockSession {
  userId: string;
  email: string;
  plan: Plan;
  role: "user" | "admin";
  preferences: UserPreferences;
}

/**
 * A user-declared reference bankroll for Kelly-based stake sizing (Section
 * 6.4). Purely a sizing input the user maintains themselves - not a ledger
 * balance, and never auto-adjusted from tracked bet results.
 */
export interface BankrollSettings {
  startingAmount: number;
  currency: "USD";
  maxStakeFraction: number; // 0-1, capped at DEFAULT_MAX_BANKROLL_FRACTION regardless
  kellySizingEnabled: boolean; // off by default - PRD requires explicit opt-in
  updatedAt: string;
}
