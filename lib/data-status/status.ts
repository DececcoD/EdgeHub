/**
 * What users are told about the odds data behind every page (audit M09.03):
 * whether the provider is answering, and how old the prices are. Until now
 * an outage or stale prices were visible only on the admin console.
 *
 * Pure, so the wording and thresholds are unit-tested; the database side is
 * lib/db/data-status.ts. "Last fetched" is when we last pulled prices for a
 * league's upcoming games (OddsSnapshot.fetchedAt), not when a book last
 * changed a price (observedAt): a price can be unchanged and still current.
 */
import { HARD_EXPIRY_SECONDS } from "../calc/freshness-config";
import type { LeagueKey } from "../types";

/** Prices older than this aren't live. The same limit after which a quote is "stale" and leaves every ranking. */
export const STALE_AFTER_MS = HARD_EXPIRY_SECONDS * 1000;

export interface LeagueFeed {
  leagueKey: LeagueKey;
  leagueName: string;
  /** Scheduled games that haven't started. Leagues with none aren't mentioned. */
  upcomingGames: number;
  /** When prices for those games were last fetched; null if never. */
  lastFetchedAt: Date | null;
}

export interface DataStatusInput {
  /** The provider's circuit breaker is open (lib/ingest/circuit-breaker.ts). */
  providerDown: boolean;
  lastSuccessAt: Date | null;
  leagues: LeagueFeed[];
}

export interface LeagueAge {
  leagueKey: LeagueKey;
  label: string; // "NFL"
  age: string; // "2 h ago", "no prices yet"
  stale: boolean;
}

export type DataStatus =
  | { level: "ok" }
  | { level: "stale" | "down"; headline: string; detail: string; leagues: LeagueAge[] };

export function formatAge(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.floor(h / 24)} days ago`;
}

export function describeDataStatus(input: DataStatusInput, now: Date): DataStatus {
  const leagues: LeagueAge[] = input.leagues
    .filter((l) => l.upcomingGames > 0)
    .sort((a, b) => a.leagueKey.localeCompare(b.leagueKey))
    .map((l) => {
      const ms = l.lastFetchedAt ? Math.max(0, now.getTime() - l.lastFetchedAt.getTime()) : null;
      return {
        leagueKey: l.leagueKey,
        label: l.leagueKey.toUpperCase(),
        age: ms === null ? "no prices yet" : formatAge(ms),
        stale: ms === null || ms > STALE_AFTER_MS
      };
    });

  if (input.providerDown) {
    const since = input.lastSuccessAt ? ` Last successful update ${formatAge(Math.max(0, now.getTime() - input.lastSuccessAt.getTime()))}.` : "";
    return {
      level: "down",
      headline: "Our odds provider isn't responding.",
      detail: `Prices aren't updating, and results for finished games may be late.${since} Check the price at the sportsbook before you bet.`,
      leagues
    };
  }
  if (leagues.some((l) => l.stale)) {
    return {
      level: "stale",
      headline: "Prices aren't live.",
      detail: "They're updated periodically, so a sportsbook may have moved since. Check the price at the sportsbook before you bet.",
      leagues
    };
  }
  return { level: "ok" };
}
