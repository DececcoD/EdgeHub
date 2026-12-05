#!/usr/bin/env tsx
/**
 * Live game-state ingestion from ESPN (internal only - see
 * lib/ingest/live-games-pipeline.ts and DECISIONS.md item 9).
 *
 * Usage:
 *   npm run ingest:live                         # one pass, all leagues
 *   npm run ingest:live -- --league nba,nhl     # one pass, some leagues
 *   npm run ingest:live -- --watch              # keep polling
 *
 * --watch keeps the Python prototype's adaptive cadence per league: 60s
 * while any of that league's games is in progress, 5 min otherwise, and
 * honours a 429's Retry-After (minimum 5 min). Consecutive failures are
 * handled by the shared circuit breaker, not a second backoff scheme.
 *
 * Requires DATABASE_URL (migrated + seeded). No API key - ESPN's endpoint
 * is public. Only attaches to Events `npm run ingest` already created.
 */
import "dotenv/config";
import "../sentry.server.config";
import { prisma } from "../lib/db/prisma";
import { ingestLiveGamesForLeague } from "../lib/ingest/live-games-pipeline";
import { EspnApiError } from "../lib/providers/espn/types";
import { captureException, log } from "../lib/observability";
import type { LeagueKey } from "../lib/types";

const ALL_LEAGUES: LeagueKey[] = ["nfl", "nba", "mlb", "nhl"];
const LIVE_INTERVAL_MS = 60_000;
const IDLE_INTERVAL_MS = 5 * 60_000;

function parseLeagueArg(): LeagueKey[] {
  const arg = process.argv.find((a) => a.startsWith("--league"));
  if (!arg) return ALL_LEAGUES;
  const value = arg.includes("=") ? arg.split("=")[1] : process.argv[process.argv.indexOf(arg) + 1];
  const requested = (value ?? "").split(",").map((s) => s.trim()) as LeagueKey[];
  const invalid = requested.filter((l) => !ALL_LEAGUES.includes(l));
  if (invalid.length > 0) throw new Error(`Unknown league(s): ${invalid.join(", ")}. Valid: ${ALL_LEAGUES.join(", ")}`);
  return requested;
}

/** Runs one league once; returns how long to wait before polling it again. */
async function runLeague(league: LeagueKey): Promise<number> {
  try {
    const summary = await ingestLiveGamesForLeague(prisma, league);
    if (summary.circuitBreakerOpen) {
      log.warn("live_ingest_skipped_circuit_breaker_open", { league });
      process.exitCode = 1;
      return IDLE_INTERVAL_MS;
    }
    log.info("live_ingest_league_completed", { league, ...summary });
    return summary.gamesLive > 0 ? LIVE_INTERVAL_MS : IDLE_INTERVAL_MS;
  } catch (error) {
    captureException(error, { league, stage: "ingestLiveGamesForLeague" });
    process.exitCode = 1;
    if (error instanceof EspnApiError && error.status === 429) {
      return Math.max(IDLE_INTERVAL_MS, (error.retryAfterSeconds ?? 0) * 1000);
    }
    return IDLE_INTERVAL_MS;
  }
}

async function main() {
  const leagues = parseLeagueArg();
  const watch = process.argv.includes("--watch");
  log.info("live_ingest_started", { leagues, watch });

  if (!watch) {
    for (const league of leagues) await runLeague(league);
    await prisma.$disconnect();
    process.exit(process.exitCode ?? 0);
  }

  let stopping = false;
  const stop = () => {
    stopping = true;
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  const due = new Map<LeagueKey, number>(leagues.map((l) => [l, 0]));
  while (!stopping) {
    const now = Date.now();
    for (const league of leagues) {
      if (stopping || now < due.get(league)!) continue;
      const delay = await runLeague(league);
      due.set(league, Date.now() + delay);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }

  log.info("live_ingest_stopped", {});
  await prisma.$disconnect();
  process.exit(0);
}

main();
