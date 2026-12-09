#!/usr/bin/env tsx
/**
 * Scheduled Odds API ingestion, run on this machine (nothing is deployed).
 * Every 5 minutes it works out what's due and fits the credit budget
 * (lib/ingest/schedule.ts), fetches it, and captures closing prices.
 *
 *   npm run ingest:schedule                 keep running (Ctrl+C to stop)
 *   npm run ingest:schedule -- --once       one tick, then exit
 *   npm run ingest:schedule -- --dry-run    show what one tick would do; calls nothing, writes nothing
 *
 * Budget settings (.env, see .env.example): ODDS_API_MONTHLY_CREDITS (500),
 * ODDS_API_CREDIT_RESERVE (25), ODDS_API_QUOTA_RESET_DAY (unset = assume 30 days).
 * Like scripts/ingest.ts, tsx doesn't load .env by itself, so dotenv is first.
 */
import "dotenv/config";
import "../sentry.server.config";
import { prisma } from "../lib/db/prisma";
import { budgetFromEnv, runTick, type TickResult } from "../lib/ingest/scheduler";
import { TICK_MINUTES } from "../lib/ingest/schedule";

const once = process.argv.includes("--once");
const dryRun = process.argv.includes("--dry-run");
let stopping = false;

function report(r: TickResult) {
  const at = new Date().toLocaleTimeString();
  const head = `[${at}] budget today: ${r.plan.cap} credits`;
  if (dryRun) {
    console.log(`${head}. Would run: ${r.plan.actions.length ? r.plan.actions.map((a) => `${a.kind} ${a.league} (${a.cost}, ${a.reason})`).join("; ") : "nothing due"}.`);
  } else {
    console.log(`${head}. Ran: ${r.ran.length ? r.ran.map((x) => `${x.kind} ${x.league} ${x.ok ? "ok" : "FAILED"} (${x.detail})`).join("; ") : "nothing due"}.${r.settlement?.settled ? ` Settled ${r.settlement.settled} bet(s).` : ""}${r.settlement?.pendingReview ? ` ${r.settlement.pendingReview} need the user's review.` : ""}${r.settlement?.skipped ? ` Settlement skipped: ${r.settlement.skipped}.` : ""}${r.clv?.checked ? ` CLV: ${r.clv.captured} captured, ${r.clv.unavailable} unavailable.` : ""}`);
  }
  for (const s of r.plan.skipped) console.log(`  waiting: ${s.kind} ${s.league} (${s.reason}): ${s.why}`);
}

async function main() {
  if (!dryRun && !process.env.ODDS_PROVIDER_API_KEY) {
    console.error("ODDS_PROVIDER_API_KEY is not set - see .env.example.");
    process.exitCode = 1;
    return;
  }
  const cfg = budgetFromEnv();
  console.log(
    `Scheduled ingestion${dryRun ? " (dry run)" : ""}: ${cfg.monthlyCredits} credits a month, ${cfg.reserve} kept in reserve, reset day ${cfg.resetDay ?? "unknown (assuming 30 days)"}.${once || dryRun ? "" : ` Every ${TICK_MINUTES} minutes; Ctrl+C to stop.`}`
  );
  process.on("SIGINT", () => {
    stopping = true;
    console.log("Stopping after this tick.");
  });
  do {
    try {
      report(await runTick(prisma, { dryRun, cfg }));
    } catch (error) {
      console.error(`Tick failed: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    }
    if (once || dryRun) break;
    for (let waited = 0; waited < TICK_MINUTES * 60 && !stopping; waited++) await new Promise((r) => setTimeout(r, 1000));
  } while (!stopping);
  await prisma.$disconnect();
}

main();
